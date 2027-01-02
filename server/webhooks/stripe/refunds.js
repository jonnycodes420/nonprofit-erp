// server/webhooks/stripe/refunds.js · a refund made in Stripe, whole or part.
//
// SPLIT-7: moved from routes/webhooks.js. FIX-205 rewrote what a message writes.
//
// It registers no route: routes/webhooks.js mounts it for what it hands back.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/webhooks.js") (scripts/lib/readSource.js).
const { newId } = require("../../shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const { queryTx } = require("../../db/query");
const { onFile, asItWas } = require("../../donors/refundOnce");   // FIX-205
const { usd } = require("../../donors/refundCore");

// QBO-2 item 3: the gift row keeps no trace of what came off it, so the refund is kept beside it, in the same transaction
// (gift_refund_facts). QuickBooks is told from that, once, if the gift had gone there.
const noteRefund = (client, orgId, g, ch, day) => require("../../donors/refundFacts").noteStripeRefund(client,
  { orgId, giftId: g.id, pi: ch.payment_intent, totalCents: ch.amount_refunded || 0, day });

function mount(ctx) {
const {
  orgToday, orgTz, query, recalcPledgePayment, run, runTx, SYS_STRIPE, withAdvisoryLock,
  withTransaction,
} = ctx;
// charge.refunded.
async function refundEvents(event, res) {

    // ── Refunds reverse attribution everywhere (attribution FIX) ───────────
    // A refunded online gift must move every surface BACK — campaign raised,
    // roll-up, Home hero, this-week, Reports, Finance. Because every one of
    // those is a live SUM over gift rows (never a stored counter), reversing
    // the gift row reverses them all at once. Idempotent BY CONSTRUCTION: the
    // remaining amount is recomputed from the charge itself (amount −
    // amount_refunded), so a redelivered event converges on the same state,
    // and a fully-reversed gift simply no longer resolves (no-op).
    if (event.type === "charge.refunded") {
      const ch = event.data.object;
      const accountId = event.account;
      const piId = ch.payment_intent;
      if (piId && accountId) {
        const orgRow = await query("SELECT id FROM orgs WHERE stripe_account_id=$1", [accountId]);
        if (orgRow.length) {
          const orgId = orgRow[0].id;
          const giftRows = await query("SELECT * FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2", [orgId, piId]);
          if (giftRows.length) {
            await writeDown({ orgId, giftId: giftRows[0].id, ch });   // FIX-205: one that can't be written down is asked for again (index.js answers 500)
          }
        }
      }
    }
}
// FIX-205 · WHAT STRIPE SAYS HAS GONE BACK IN ALL, HELD AGAINST WHAT IS ON FILE. Read inside the gift's lock, so a refund
// staff are making right now is on file before this looks; and read again on the held row before anything is written, for
// the lock that dropped.
//   on file covers it                       nothing: it is Steward's own refund, or this message again, or an older one
//   nothing back before, or only by Stripe  the gift gets smaller, or goes, and the fact is kept beside it
//   staff refunded part of it               Stripe's part becomes a refund of its own, as staff's is, and the gift stays
const whole = v => Math.round(Number(v || 0));
const writeDown = x => withAdvisoryLock(`gift:${x.giftId}`, () => refundsOnFile(x));
// The caller holds the gift's lock (a dispute's message does, which reads the charge too: disputes.js). Answers whether it wrote.
async function refundsOnFile({ orgId, giftId, ch }) {
  const today = orgToday(await orgTz(orgId)); // ORG_TZ_SEAM_OK (BUILD-75)
  const totalC = whole(ch.amount_refunded);
  for (let go = 1; go <= 5; go++) {
    const k = await onFile(query, orgId, giftId, { hold: true });
    if (k.gone) return false;
    if (totalC <= k.known) { console.log(`[stripe] ${ch.id}: gift ${giftId}'s refunds are already recorded in Steward, nothing to change`); return false; }
    // Never below what Stripe says was kept, less what a bank took (FIX-207: no refund of Stripe's says so). A gift Stripe made
    // smaller before facts were kept has only its amount to say so.
    const keptC = Math.max(0, whole(ch.amount) - totalC - k.disputed), cents = Math.min(totalC - k.known, k.left - keptC);
    let done;
    if (k.rows > 0) done = cents > 0 ? await ownRow({ orgId, k, cents, today }) : true;
    else if (keptC === 0) done = await takeAway({ orgId, k, ch, today });
    else done = cents > 0 ? await makeSmaller({ orgId, k, cents, ch, today }) : true;
    if (done) { console.log(`[stripe] ${ch.id}: gift ${giftId}, ${usd(totalC)} given back in all`); return true; }
  }
  throw new Error(`gift ${giftId} kept changing while its refund was written down`);
}
// The gift's row held, and still as it was read; or nothing is written and the caller reads again. `line` is its timeline line.
// FIX-249: from here on it is the held gift, on the person it is on now: a merge can finish between the two reads.
const onHeldRow = (orgId, k, { day, line }, fn) => withTransaction(async client => {
  const tx = (sql, params) => queryTx(client, sql, params), now = await onFile(tx, orgId, k.row.id, { hold: true });
  if (!asItWas(k, now)) return false;
  k.row = now.row;
  await fn(client, k.row);
  if (k.row.donor_id) await runTx(client, "INSERT INTO interactions (id,org_id,donor_id,type,note,date) VALUES ($1,$2,$3,'note',$4,$5)", [newId("i"), orgId, k.row.donor_id, line, day]);
  if (k.row.donor_id) await require("../../../shared/numbers/donorTotals").recomputeStoredTotals((sql, params) => runTx(client, sql, params), orgId, [k.row.donor_id]);
  return true;
});
async function ownRow({ orgId, k, cents, today }) {
  const [d] = await query(`SELECT ${require("../../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name FROM donors d WHERE d.id=? AND d.org_id=?`, [k.row.donor_id, orgId]);
  const w = await require("../../donors/refundCore").writeRefund(ctx, { orgId, g: { ...k.row, donor_name: d && d.donor_name }, cents, was: k, day: today,
    reason: "Given back in Stripe", who: SYS_STRIPE });
  return !w.moved;
}
// F-5: a pledge this gift was paying down may no longer be covered.
const pledgeAgain = (orgId, g) => (g.pledge_id ? recalcPledgePayment(g.pledge_id, orgId).catch(() => {}) : null);
// All of it went back: the gift goes, exactly once. A refund is a fact about the money, so an active receipt is voided (it
// no longer describes a real gift), never left active; the voided record survives.
async function takeAway({ orgId, k, ch, today }) {
  const line = `Refund: ${usd(whole(ch.amount_refunded))} online gift fully refunded via Stripe, gift reversed`;
  const done = await onHeldRow(orgId, k, { day: today, line }, async (client, g) => {
    await noteRefund(client, orgId, g, ch, today);
    // FIX-61, FIX-309: its thank-you goes with it, first: whether it was thanked is read with its receipt still on it.
    await require("../../donors/giftRemoved").removing(client, orgId, g.id, { who: SYS_STRIPE, why: "the gift was given back" });
    await runTx(client,
      `UPDATE receipts SET voided_at=NOW(), void_reason='Gift refunded via Stripe', gift_id=NULL
       WHERE gift_id=$1 AND org_id=$2 AND type='gift' AND voided_at IS NULL`,
      [g.id, orgId]);
    await runTx(client, "UPDATE receipts SET gift_id=NULL WHERE gift_id=$1 AND org_id=$2", [g.id, orgId]);
    await runTx(client,
      `UPDATE pledges SET fulfilled_gift_id=NULL, updated_at=NOW()
       WHERE fulfilled_gift_id=$1 AND org_id=$2`,
      [g.id, orgId]);
    await runTx(client, "DELETE FROM fin_transactions WHERE gift_id=$1 AND org_id=$2", [g.id, orgId]);
    await runTx(client, "DELETE FROM gifts WHERE id=$1 AND org_id=$2", [g.id, orgId]);
  });
  if (done) await pledgeAgain(orgId, k.row);
  return done;
}
// Part of it went back: the gift shrinks to what the org actually kept, and its single ledger stamp with it. The cover-fee
// portion is capped at the new amount so net attribution never goes negative. An issued receipt is deliberately NOT edited
// (a receipt is a legal record of what was sent): the receipt_mismatch queue surfaces it for a human, as for a manual edit.
async function makeSmaller({ orgId, k, cents, ch, today }) {
  const left = (k.giftC - cents) / 100;
  const line = `Refund: ${usd(whole(ch.amount_refunded))} of an online gift refunded via Stripe, gift adjusted to ${usd(k.giftC - cents)}`;
  const done = await onHeldRow(orgId, k, { day: today, line }, async (client, g) => {
    await noteRefund(client, orgId, g, ch, today);
    await runTx(client,
      "UPDATE gifts SET amount=$1, cover_fee_amount=LEAST(COALESCE(cover_fee_amount,0), $1) WHERE id=$2 AND org_id=$3",
      [left, g.id, orgId]);
    await runTx(client, "UPDATE fin_transactions SET amount=$1 WHERE gift_id=$2 AND org_id=$3", [left, g.id, orgId]);
    // NUMBERS-1: its soft credits shrink with it.
    for (const sql of require("../../donors/donorSummary").SOFT_CREDIT_RESIZE) await runTx(client, sql, [g.id, orgId]);
  });
  if (!done) return false;
  await pledgeAgain(orgId, k.row);
  // MONEY-2 item 3: the unsent thank-you thanks for what the org kept (server/donors/refundDraft.js)
  await require("../../donors/refundDraft").onPartialRefund({ query, run }, { orgId, giftId: k.row.id,
    cents: whole(ch.amount_refunded), giftC: whole(ch.amount), day: today }).catch(e => console.error("[stripe] refund draft:", e.message));
  return true;
}
return { refundEvents, refundsOnFile };
}

module.exports = {
  mount,
};
