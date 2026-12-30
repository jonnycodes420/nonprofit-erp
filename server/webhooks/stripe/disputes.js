// server/webhooks/stripe/disputes.js · a dispute opened, updated, won, lost, and won back.
//
// SPLIT-7: moved VERBATIM from routes/webhooks.js. Nothing in it changed.
//
// It registers no route: routes/webhooks.js mounts it for what it hands back.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/webhooks.js") (scripts/lib/readSource.js).
const { newId } = require("../../shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const { sql } = require("../../db/sql");   // REDTEAM-2: SQL text only from the code
const { queryTx } = require("../../db/query");

function mount(ctx) {
const {
  ensureOrgLedger, orgToday, orgTz, query, recalcDonorSummary, recalcPledgePayment, run, runTx,
  SYS_STRIPE, withAdvisoryLock, withTransaction,
} = ctx;
// charge.dispute.created, .updated, .closed and .funds_reinstated.
async function disputeEvents(event, res) {

    // ── BUILD-58 Part 3 — DISPUTES / chargebacks (the boundary drill found
    // this unhandled everywhere) ───────────────────────────────────────────
    // A dispute is not a refund: the money is HELD pending resolution and the
    // org may win. So on creation the gift is FLAGGED and staff are alerted
    // LOUDLY (never a silent hit to the ledger a treasurer discovers at
    // year-end) — but nothing is reversed. Only a LOST dispute reverses the
    // gift the same way a full refund does; a WON dispute just clears the flag.
    // Idempotent: created is a no-op once flagged; closed converges on status.
    if (event.type === "charge.dispute.created" || event.type === "charge.dispute.updated" || event.type === "charge.dispute.closed") {
      const dispute = event.data.object;
      const accountId = event.account;
      const piId = dispute.payment_intent || null;
      if (piId && accountId) {
        const orgRow = await query("SELECT id FROM orgs WHERE stripe_account_id=$1", [accountId]);
        if (orgRow.length) {
          const orgId = orgRow[0].id;
          const giftRows = await query("SELECT * FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2", [orgId, piId]);
          if (giftRows.length) {
            const g = giftRows[0];
            const today = orgToday(await orgTz(orgId)); // ORG_TZ_SEAM_OK (BUILD-75)
            const amt = parseFloat(g.amount) || (dispute.amount || 0) / 100;
            const closed = event.type === "charge.dispute.closed";
            const lost = closed && dispute.status === "lost";
            const won = closed && (dispute.status === "won" || dispute.status === "warning_closed");
            const uiStatus = lost ? "lost" : won ? "won" : (dispute.status === "under_review" ? "under_review" : "needs_response");

            await withAdvisoryLock(`gift:${g.id}`, async () => {
              if (lost) {
                // Lost — the money is gone. Reverse exactly like a full refund:
                // void the receipt, drop the ledger stamp + gift, recalc.
                // FIX-309: all of it on the gift as it is once it is held, and in one transaction. Told twice at once, the
                // second finds it gone; refunded in part, or its person merged, since the read above, it is that gift.
                const seen = giftRows[0];
                let g = null;
                await withTransaction(async (client) => {
                  const tx = (s, a) => queryTx(client, s, a);
                  g = (await require("../../donors/manyGifts").holdWithPeople(tx, orgId, [seen.id])).gifts[0] || null;   // the person, then the gift, as a refund does
                  if (!g) return;
                  // BUILD-65 Part 7: a lost dispute can be WON BACK on appeal
                  // (charge.dispute.funds_reinstated). Snapshot what we're about
                  // to reverse — keyed on the payment_intent — so it can be
                  // restored byte-for-byte instead of staying reversed forever.
                  const [rcptToVoid] = await tx(
                    "SELECT id FROM receipts WHERE gift_id=$1 AND org_id=$2 AND type='gift' AND voided_at IS NULL", [g.id, orgId]);
                  await runTx(client,
                    `INSERT INTO dispute_reversals (id,org_id,stripe_payment_id,dispute_id,gift_snapshot,receipt_id)
                     VALUES ($1,$2,$3,$4,$5,$6)
                     ON CONFLICT (org_id, stripe_payment_id) DO UPDATE
                       SET gift_snapshot=EXCLUDED.gift_snapshot, receipt_id=EXCLUDED.receipt_id, dispute_id=EXCLUDED.dispute_id, created_at=NOW()`,
                    [newId("drev"), orgId, piId, dispute.id, JSON.stringify(g), rcptToVoid?.id || null]);
                  // QBO-2 item 3: the money went back, so QuickBooks hears of it as a refund (server/qbo/entries.js).
                  await require("../../donors/refundFacts").noteDisputeLost(client, { orgId, g, pi: piId, day: today });
                  // FIX-61, FIX-309: its thank-you goes with it, first: whether it was thanked is read with its receipt still on it.
                  await require("../../donors/giftRemoved").removing(client, orgId, g.id, { who: SYS_STRIPE, why: "the bank took the gift back" });
                  await runTx(client,
                    `UPDATE receipts SET voided_at=NOW(), void_reason='Gift lost to a Stripe dispute/chargeback', gift_id=NULL
                     WHERE gift_id=$1 AND org_id=$2 AND type='gift' AND voided_at IS NULL`, [g.id, orgId]);
                  await runTx(client, "UPDATE receipts SET gift_id=NULL WHERE gift_id=$1 AND org_id=$2", [g.id, orgId]);
                  await runTx(client, "UPDATE pledges SET fulfilled_gift_id=NULL, updated_at=NOW() WHERE fulfilled_gift_id=$1 AND org_id=$2", [g.id, orgId]);
                  await runTx(client, "DELETE FROM fin_transactions WHERE gift_id=$1 AND org_id=$2", [g.id, orgId]);
                  await runTx(client, "DELETE FROM gifts WHERE id=$1 AND org_id=$2", [g.id, orgId]);
                  if (g.donor_id) await require("../../../shared/numbers/donorTotals").recomputeStoredTotals((s, a) => runTx(client, s, a), orgId, [g.donor_id]);
                });
                if (!g) return console.log(`[stripe] dispute LOST ${dispute.id}: gift ${seen.id} is already gone, nothing to change`);
                const lostAmt = (require("../../money/cents").storedCents(g.amount) || dispute.amount || 0) / 100;
                if (g.pledge_id) await recalcPledgePayment(g.pledge_id, orgId).catch(() => {});
                if (g.donor_id) await run("INSERT INTO interactions (id,org_id,donor_id,type,note,date) VALUES ($1,$2,$3,'note',$4,$5)",
                  [newId("i"), orgId, g.donor_id, `Dispute LOST: $${lostAmt.toLocaleString()} online gift charged back via Stripe, gift reversed`, today]).catch(() => {});
                console.log(`[stripe] dispute LOST ${dispute.id} — gift ${g.id} reversed ($${lostAmt})`);
              } else {
                // Created / updated / won — keep the gift, just track state.
                const firstFlag = !g.disputed_at;
                await run("UPDATE gifts SET disputed_at=COALESCE(disputed_at, NOW()), dispute_status=$1 WHERE id=$2 AND org_id=$3", [uiStatus, g.id, orgId]);
                if (won && g.donor_id) {
                  await run("INSERT INTO interactions (id,org_id,donor_id,type,note,date) VALUES ($1,$2,$3,'note',$4,$5)",
                    [newId("i"), orgId, g.donor_id, `Dispute WON: $${amt.toLocaleString()} online gift dispute resolved in your favor, funds reinstated`, today]).catch(() => {});
                } else if (firstFlag && event.type === "charge.dispute.created") {
                  // LOUD: a high-priority staff task + a donor timeline note. A
                  // dispute has a Stripe response deadline; silence loses it by
                  // default. (The day-view + Finance surface disputed gifts too.)
                  const due = orgToday(await orgTz(orgId), dispute.evidence_details?.due_by ? new Date(dispute.evidence_details.due_by * 1000) : new Date(Date.now() + 7 * 86400000));   // ORG_TZ_SEAM_OK (FIX-14 Part 2b)
                  await run("INSERT INTO tasks (id,org_id,title,priority,done,due,donor_id,created_by,created_by_name) VALUES ($1,$2,$3,'high',0,$4,$5,$6,$7)",
                    [newId("t"), orgId, `Payment disputed, $${amt.toLocaleString()} charged back${dispute.reason ? " (" + String(dispute.reason).replace(/_/g, " ") + ")" : ""}. Respond in Stripe before ${due} or the funds are lost.`, due, g.donor_id || null, SYS_STRIPE.id, SYS_STRIPE.name]).catch(() => {});
                  if (g.donor_id) {
                    await run("INSERT INTO interactions (id,org_id,donor_id,type,note,date) VALUES ($1,$2,$3,'note',$4,$5)",
                      [newId("i"), orgId, g.donor_id, `Dispute opened: $${amt.toLocaleString()} online gift was disputed via the donor's bank${dispute.reason ? " (" + String(dispute.reason).replace(/_/g, " ") + ")" : ""}: respond in Stripe`, today]).catch(() => {});
                  }
                  console.log(`[stripe] dispute CREATED ${dispute.id} — gift ${g.id} flagged + staff task ($${amt})`);
                }
              }
            });
          }
        }
      }
    }

    // ── BUILD-65 Part 7 — a dispute WON BACK on appeal (funds reinstated) ────
    // The full lifecycle, not just the loss: charge.dispute.funds_reinstated
    // means Stripe returned the money. If the gift is still live (a clean win),
    // just mark it won. If it was REVERSED by an earlier lost close, RESTORE it
    // byte-for-byte from the reversal snapshot — gift row, ledger stamp, receipt
    // — so the ledger isn't short and the donor's history isn't wrong forever.
    // Idempotent: a redelivery finds the gift already present and no-ops.
    if (event.type === "charge.dispute.funds_reinstated") {
      const dispute = event.data.object;
      const accountId = event.account;
      const piId = dispute.payment_intent || null;
      if (piId && accountId) {
        const orgRow = await query("SELECT id FROM orgs WHERE stripe_account_id=$1", [accountId]);
        if (orgRow.length) {
          const orgId = orgRow[0].id;
          const today = orgToday(await orgTz(orgId)); // ORG_TZ_SEAM_OK (BUILD-75)
          const live = await query("SELECT id, donor_id, dispute_status, amount FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2", [orgId, piId]);
          if (live.length) {
            // Never reversed — a clean win. Just record the outcome.
            const g = live[0];
            await withAdvisoryLock(`gift:${g.id}`, async () => {
              if (g.dispute_status !== "won") {
                await run("UPDATE gifts SET dispute_status='won', disputed_at=COALESCE(disputed_at,NOW()) WHERE id=$1 AND org_id=$2", [g.id, orgId]);
                if (g.donor_id) await run("INSERT INTO interactions (id,org_id,donor_id,type,note,date) VALUES ($1,$2,$3,'note',$4,$5)",
                  [newId("i"), orgId, g.donor_id, `Dispute WON: $${(parseFloat(g.amount) || 0).toLocaleString()} online gift dispute resolved in your favor, funds reinstated`, today]).catch(() => {});
              }
            });
            console.log(`[stripe] dispute funds_reinstated ${dispute.id} — gift ${g.id} kept, marked won`);
          } else {
            // Reversed by an earlier loss — restore from the snapshot.
            const [rev] = await query("SELECT * FROM dispute_reversals WHERE org_id=$1 AND stripe_payment_id=$2", [orgId, piId]);
            if (rev) {
              const snap = typeof rev.gift_snapshot === "string" ? JSON.parse(rev.gift_snapshot) : rev.gift_snapshot;
              await withAdvisoryLock(`gift:${snap.id}`, async () => {
                if ((await query("SELECT id FROM gifts WHERE id=$1", [snap.id])).length) return; // already restored
                snap.dispute_status = "won";
                // Re-insert the gift verbatim (every column the reversal froze).
                // REDTEAM-2: each column a quoted name, each value bound (server/db/sql.js).
                const cols = Object.keys(snap).filter(k => snap[k] !== undefined);
                await run(sql`INSERT INTO gifts (${sql.join(cols.map(k => sql.ident(k)))}) VALUES (${sql.join(cols.map(k => sql`${snap[k]}`))}) ON CONFLICT (id) DO NOTHING`);
                // QBO-2: the money came back, so it is not a refund any more.
                await require("../../donors/refundFacts").disputeReversed(orgId, snap.id);
                // Re-stamp the ledger through the ONE ledger helper (same as the
                // online-gift path); idempotent on gift_id.
                try {
                  const ledgerG = await ensureOrgLedger(orgId, { heal: true });
                  const [dn] = await query("SELECT name FROM donors WHERE id=$1", [snap.donor_id]);
                  await run(
                    "INSERT INTO fin_transactions (id,org_id,date,description,vendor_donor,amount,type,account_id,fund_id,donor_id,source,gift_id,created_by,created_by_name) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (gift_id) WHERE gift_id IS NOT NULL DO NOTHING",
                    [newId("ft"), orgId, snap.date, `Gift from ${dn?.name || "Donor"}`, dn?.name || "",
                     snap.amount, "income", ledgerG.contribAcctId, snap.fund_id || ledgerG.genFundId, snap.donor_id, "online", snap.id, SYS_STRIPE.id, SYS_STRIPE.name]);
                } catch (e) { console.error("[stripe] reinstate ledger stamp failed:", e.message); }
                // FIX-170: its fund may have been merged since. It joins that merge, and its Undo, as if it had never left.
                await require("../../core/splitFunds").cameBack(orgId, snap.id)
                  .catch(e => { console.error("[stripe] reinstated gift's fund:", e.message); return require("../../core/keptFund").settle(orgId, snap.id, [snap.fund_id]); });
                // Un-void + re-link the receipt that was voided on the loss.
                if (rev.receipt_id) await run("UPDATE receipts SET voided_at=NULL, void_reason=NULL, gift_id=$1 WHERE id=$2 AND org_id=$3", [snap.id, rev.receipt_id, orgId]).catch(() => {});
                // Reopen the pledge link if this gift fulfilled one.
                if (snap.pledge_id) {
                  await run("UPDATE pledges SET fulfilled_gift_id=$1, updated_at=NOW() WHERE id=$2 AND org_id=$3", [snap.id, snap.pledge_id, orgId]).catch(() => {});
                  await recalcPledgePayment(snap.pledge_id, orgId).catch(() => {});
                }
                if (snap.donor_id) {
                  await recalcDonorSummary(snap.donor_id, orgId);
                  await run("INSERT INTO interactions (id,org_id,donor_id,type,note,date) VALUES ($1,$2,$3,'note',$4,$5)",
                    [newId("i"), orgId, snap.donor_id, `Dispute WON on appeal: $${(parseFloat(snap.amount) || 0).toLocaleString()} online gift reinstated: the reversed gift, ledger entry and receipt were restored`, today]).catch(() => {});
                }
                await run("DELETE FROM dispute_reversals WHERE org_id=$1 AND stripe_payment_id=$2", [orgId, piId]);
                console.log(`[stripe] dispute funds_reinstated ${dispute.id} — gift ${snap.id} RESTORED ($${snap.amount})`);
              });
            } else {
              console.error(`[stripe] dispute funds_reinstated for ${piId} but no gift and no reversal snapshot — manual review needed`);
            }
          }
        }
      }
    }
}
// FIX-309: a lost one that couldn't be written down, from its first read on, is asked for again (index.js answers 500), as a
// refund is. Told again after it was saved, it finds the gift gone and writes nothing.
const lostAskedAgain = (event, res) => disputeEvents(event, res).catch(e => {
  if (event.data.object.status === "lost") e.tellAgain = true;
  throw e;
});
return { disputeEvents: lostAskedAgain };
}

module.exports = {
  mount,
};
