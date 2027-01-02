// server/webhooks/stripe/disputes.js · a dispute opened, updated, won, lost, and won back.
//
// SPLIT-7: moved from routes/webhooks.js. FIX-207 rewrote what a message does:
//   · A message only says that a dispute changed. What it is NOW is read back from Stripe, with its charge, inside the gift's
//     lock, and the gift is made to match (server/donors/disputeLoss.js). So one that is late, repeated or out of order changes
//     nothing. If Stripe doesn't answer, nothing is saved and the answer is 500, so Stripe tells it again (index.js).
//   · While a bank decides, the money is only held: the gift is marked, staff get a loud task, and nothing comes off.
//   · Lost: what the bank took is a row under the gift. The gift stays, with its credits, letters and pledge.
//   · Won, or won back: that row goes. Part returned: the row is what the bank kept.
// Before FIX-207 a loss deleted the gift and kept a copy in dispute_reversals. Any message about such a gift puts it back
// (restoreOld) and then settles it the same way.
//
// It registers no route: routes/webhooks.js mounts it for what it hands back.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/webhooks.js") (scripts/lib/readSource.js).
const crypto = require("crypto");
const { quickReads, saidNobody } = require("./reads");
const { LOSS_STATUS } = require("../../../shared/numbers/refunds");
const { settle, isOpen, lineOf } = require("../../donors/disputeLoss");
const { usd } = require("../../donors/refundCore");

// The same words or task for one dispute are one row, however often it is told.
const idFor = (prefix, ...parts) => `${prefix}_${crypto.createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 20)}`;

function mount(ctx) {
const {
  putGiftBack, orgToday, orgTz, query, recalcDonorSummary, recalcPledgePayment, refundsOnFile, run,
  stripe, SYS_STRIPE, withAdvisoryLock,
} = ctx;
const reads = quickReads(stripe);
// charge.dispute.created, .updated, .closed and .funds_reinstated.
async function disputeEvents(event, res) {
  if (!(event.type === "charge.dispute.created" || event.type === "charge.dispute.updated" || event.type === "charge.dispute.closed"
    || event.type === "charge.dispute.funds_reinstated")) return;
  const told = event.data.object, accountId = event.account, piId = told.payment_intent || null;
  if (!piId || !accountId) return;
  const [org] = await query("SELECT id FROM orgs WHERE stripe_account_id=$1", [accountId]);
  if (!org) return;
  const orgId = org.id, found = await onPayment(orgId, piId);
  if (!found.giftId) return console.log(`[stripe] dispute ${told.id}: no gift here on ${piId}, nothing to change`);
  await withAdvisoryLock(`gift:${found.giftId}`, async () => {
    const asked = await readBack(told.id, accountId);
    if (!asked) return console.error(`[stripe] dispute ${told.id}: Stripe knows of no such dispute, nothing was changed`);
    const now = await onPayment(orgId, piId), day = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK (BUILD-75)
    if (!now.giftId) return;
    // A gift an older build deleted: back first, with the loss it was deleted for, whichever dispute this message is about.
    const first = now.old && now.old.dispute_id && now.old.dispute_id !== told.id ? await readBack(now.old.dispute_id, accountId) : null;
    if (now.old) await restoreOld(orgId, piId, now.old);
    for (const dispute of [first, asked]) if (dispute) await oneDispute({ orgId, giftId: now.giftId, piId, dispute, day, opened: event.type === "charge.dispute.created" && dispute === asked });
  });
}
// The gift on a payment: { giftId, old }. `old` is what an older build kept of one it deleted, until that is all put back.
async function onPayment(orgId, piId) {
  const [g] = await query("SELECT id FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2", [orgId, piId]);
  const [old] = await query("SELECT * FROM dispute_reversals WHERE org_id=$1 AND stripe_payment_id=$2", [orgId, piId]);
  const snap = old && (typeof old.gift_snapshot === "string" ? JSON.parse(old.gift_snapshot) : old.gift_snapshot);
  return { giftId: (g && g.id) || (snap && snap.id) || null, old: snap && snap.id ? { ...old, snap } : null };
}
// The dispute as Stripe has it now, its charge with it. null when Stripe says there is none; it throws when Stripe didn't answer.
const readBack = (id, accountId) => reads.disputes.retrieve(id, { expand: ["charge"] }, { stripeAccount: accountId })
  .catch(e => { if (saidNobody(e)) return null; throw e; });

async function oneDispute({ orgId, giftId, piId, dispute, day, opened }) {
  // Refunds first: one Stripe made that Steward hasn't heard of yet is not the bank's. And once more after, for one that had no
  // room while an older answer stood.
  const ch = dispute.charge && typeof dispute.charge === "object" ? { ...dispute.charge, payment_intent: piId } : null;
  const refunds = async () => ch && Number(ch.amount_refunded) > 0 && refundsOnFile({ orgId, giftId, ch });
  await refunds();
  let s = await settle(ctx, { orgId, giftId, dispute, day, who: SYS_STRIPE });
  if (!s.gone && await refunds()) s = { ...await settle(ctx, { orgId, giftId, dispute, day, who: SYS_STRIPE }), tookBack: s.tookBack, thanks: s.thanks, receipt: s.receipt };
  if (s.gone) return console.log(`[stripe] dispute ${dispute.id}: gift ${giftId} is no longer on file, nothing to change`);
  const [g] = await query("SELECT id, donor_id, disputed_at FROM gifts WHERE id=$1 AND org_id=$2", [giftId, orgId]);
  if (!g) return;
  const say = (key, note) => g.donor_id && run("INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name) VALUES ($1,$2,$3,'note',$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING",
    [idFor("i", orgId, dispute.id, key), orgId, g.donor_id, note, day, SYS_STRIPE.id, SYS_STRIPE.name]);
  if (isOpen(dispute)) {
    if (opened || !g.disputed_at) await askStaff({ orgId, g, dispute, s, say });
  } else await say(s.lost > 0 ? `lost:${s.lost}` : "won", lineOf(s));
  // Last, so a message that failed on the way is still one to answer when it is told again. A loss that stands keeps its word.
  const word = !isOpen(dispute) ? "won" : dispute.status === "under_review" ? "under_review" : "needs_response";
  await run(`UPDATE gifts SET disputed_at=COALESCE(disputed_at, NOW()), dispute_status=COALESCE(${LOSS_STATUS("gifts")}, $1) WHERE id=$2 AND org_id=$3`, [word, giftId, orgId]);
  console.log(`[stripe] dispute ${dispute.id} is ${dispute.status}: gift ${giftId}, ${usd(s.lost)} held by the bank for good`);
}
// LOUD: a high-priority staff task and a donor timeline note. A dispute has a Stripe response deadline; silence loses it by
// default. (The day-view + Finance surface disputed gifts too.)
async function askStaff({ orgId, g, dispute, s, say }) {
  const due = orgToday(await orgTz(orgId), dispute.evidence_details?.due_by ? new Date(dispute.evidence_details.due_by * 1000) : new Date(Date.now() + 7 * 86400000));   // ORG_TZ_SEAM_OK (FIX-14 Part 2b)
  const asked = Math.round(Number(dispute.amount) || 0), amt = usd(asked > 0 ? Math.min(asked, s.giftC) : s.giftC), why = dispute.reason ? ` (${String(dispute.reason).replace(/_/g, " ")})` : "";
  await run("INSERT INTO tasks (id,org_id,title,priority,done,due,donor_id,created_by,created_by_name) VALUES ($1,$2,$3,'high',0,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING",
    [idFor("t", orgId, dispute.id), orgId, `Payment disputed, ${amt} charged back${why}. Respond in Stripe before ${due} or the funds are lost.`, due, g.donor_id || null, SYS_STRIPE.id, SYS_STRIPE.name]);
  await say("opened", `Dispute opened: ${amt} online gift was disputed via the donor's bank${why}: respond in Stripe`);
}

// Puts back a gift an older build deleted on a loss, as its copy froze it, on the person it belongs to now. Each step may have been
// done by a try before this one; the copy goes last, so one that stopped on the way is finished the next time it is told.
async function restoreOld(orgId, piId, { snap, receipt_id: receiptId }) {
  const donorId = snap.donor_id ? (await require("../../donors/manyGifts").keptPeople(query, orgId, [snap.donor_id])).get(snap.donor_id) || snap.donor_id : null;   // FIX-249: merged since
  await putGiftBack(orgId, { ...snap, donor_id: donorId }, SYS_STRIPE);   // every column the copy froze, and its ledger line with it (FIX-97)
  await require("../../donors/refundFacts").disputeReversed(orgId, snap.id);   // QBO-2: what the bank holds is said by its row now
  // FIX-170: its fund may have been merged since. It joins that merge, and its Undo, as if it had never left.
  await require("../../core/splitFunds").cameBack(orgId, snap.id)
    .catch(e => { console.error("[stripe] reinstated gift's fund:", e.message); return require("../../core/keptFund").settle(orgId, snap.id, [snap.fund_id]); });
  if (receiptId) await run("UPDATE receipts SET voided_at=NULL, void_reason=NULL, gift_id=$1 WHERE id=$2 AND org_id=$3 AND gift_id IS NULL", [snap.id, receiptId, orgId]);
  if (snap.pledge_id) {
    await run("UPDATE pledges SET fulfilled_gift_id=$1, updated_at=NOW() WHERE id=$2 AND org_id=$3", [snap.id, snap.pledge_id, orgId]);
    await recalcPledgePayment(snap.pledge_id, orgId).catch(() => {});
  }
  if (donorId) await recalcDonorSummary(donorId, orgId);
  await run("DELETE FROM dispute_reversals WHERE org_id=$1 AND stripe_payment_id=$2", [orgId, piId]);
  console.log(`[stripe] gift ${snap.id} is back on file: an older build had deleted it for a lost dispute`);
}
return { disputeEvents };
}

module.exports = {
  mount,
};
