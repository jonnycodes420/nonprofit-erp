// server/webhooks/stripe/refunds.js · a refund made in Stripe, whole or part.
//
// SPLIT-7: moved VERBATIM from routes/webhooks.js. Nothing in it changed.
//
// It registers no route: routes/webhooks.js mounts it for what it hands back.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/webhooks.js") (scripts/lib/readSource.js).
const { newId } = require("../../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

// QBO-2 item 3: the gift row keeps no trace of what came off it, so the refund is kept beside it, in the same transaction
// (gift_refund_facts). QuickBooks is told from that, once, if the gift had gone there.
const noteRefund = (client, orgId, g, ch, day) => require("../../qbo/entries").noteStripeRefund(client,
  { orgId, giftId: g.id, pi: ch.payment_intent, totalCents: ch.amount_refunded || 0, day, source: "stripe_refund" });

function mount(ctx) {
const {
  orgToday, orgTz, query, recalcDonorSummary, recalcPledgePayment, run, runTx, withAdvisoryLock,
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
            const g = giftRows[0];
            const remaining = Math.max(0, ((ch.amount || 0) - (ch.amount_refunded || 0)) / 100);
            const refunded = (ch.amount_refunded || 0) / 100;
            const today = orgToday(await orgTz(orgId)); // ORG_TZ_SEAM_OK (BUILD-75)
            // MONEY-4: a refund Steward started (Record a refund) is already on
            // file as a linked negative row; Stripe's echo of it changes nothing.
            const [rec] = await query(require("../../../shared/numbers/refunds").REFUNDED_CENTS_PG, [orgId, g.id]);
            if (Number(rec && rec.c) > 0 && Number(rec.c) >= (ch.amount_refunded || 0)) {
              console.log(`[stripe] charge.refunded ${ch.id}: gift ${g.id}'s refund is already recorded in Steward, nothing to change`);
            } else if (remaining <= 0) {
              // FULL refund — the gift's net effect becomes zero everywhere,
              // exactly once. A refund is a fact about the money, so an active
              // receipt is auto-VOIDED (the acknowledgment no longer describes a
              // real gift), never left active; the voided record survives.
              // BUILD-27 concurrency: serialize this refund's gift/ledger mutation
              // + donor recalc under the SAME per-gift lock PUT/DELETE take, so a
              // refund landing while the same gift is being edited can't tear the
              // donor total apart from the ledger stamp (rare — the webhook is
              // idempotent on the Stripe id — but on the same recalc+stamp path).
              await withAdvisoryLock(`gift:${g.id}`, async () => {
              await withTransaction(async (client) => {
                await noteRefund(client, orgId, g, ch, today);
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
                await require("../../donors/giftRemoved").removing(client, orgId, g.id);   // FIX-61: the day's shared thank-you draft lets go of it
                await runTx(client, "DELETE FROM gifts WHERE id=$1 AND org_id=$2", [g.id, orgId]);
              });
              // F-5: recompute the pledge this gift was paying down (reopens
              // only if the remaining payments no longer cover it).
              if (g.pledge_id) await recalcPledgePayment(g.pledge_id, orgId).catch(() => {});
              if (g.donor_id) {
                await recalcDonorSummary(g.donor_id, orgId);
                await run("INSERT INTO interactions (id,org_id,donor_id,type,note,date) VALUES ($1,$2,$3,'note',$4,$5)",
                  [newId("i"), orgId, g.donor_id, `Refund: $${refunded.toLocaleString()} online gift fully refunded via Stripe, gift reversed`, today]
                ).catch(() => {});
              }
              }); // end withAdvisoryLock(gift:…) — full-refund reversal serialized per gift
              console.log(`[stripe] charge.refunded ${ch.id} — gift ${g.id} fully reversed ($${refunded})`);
            } else if (parseFloat(g.amount) !== remaining) {
              // PARTIAL refund — the gift shrinks to what the org actually kept;
              // its single ledger stamp shrinks with it. The cover-fee portion is
              // capped at the new amount so net attribution never goes negative.
              // An issued receipt is deliberately NOT auto-edited (a receipt is a
              // legal record of what was sent) — the existing receipt_mismatch
              // queue surfaces it for a human, same as a manual gift edit.
              // BUILD-27 concurrency: same per-gift lock as the full-refund branch
              // and PUT/DELETE — serialize the shrink + ledger sync + recalc.
              await withAdvisoryLock(`gift:${g.id}`, async () => {
              await withTransaction(async (client) => {
                await noteRefund(client, orgId, g, ch, today);
                await runTx(client,
                  "UPDATE gifts SET amount=$1, cover_fee_amount=LEAST(COALESCE(cover_fee_amount,0), $1) WHERE id=$2 AND org_id=$3",
                  [remaining, g.id, orgId]);
                await runTx(client, "UPDATE fin_transactions SET amount=$1 WHERE gift_id=$2 AND org_id=$3", [remaining, g.id, orgId]);
                // NUMBERS-1: its soft credits shrink with it.
                for (const sql of require("../../donors/donorSummary").SOFT_CREDIT_RESIZE) await runTx(client, sql, [g.id, orgId]);
              });
              // F-5: a shrunk payment may drop a pledge back below fulfilled.
              if (g.pledge_id) await recalcPledgePayment(g.pledge_id, orgId).catch(() => {});
              if (g.donor_id) {
                await recalcDonorSummary(g.donor_id, orgId);
                await run("INSERT INTO interactions (id,org_id,donor_id,type,note,date) VALUES ($1,$2,$3,'note',$4,$5)",
                  [newId("i"), orgId, g.donor_id, `Refund: $${refunded.toLocaleString()} of an online gift refunded via Stripe, gift adjusted to $${remaining.toLocaleString()}`, today]
                ).catch(() => {});
              }
              // MONEY-2 item 3: the unsent thank-you thanks for what the org kept (server/donors/refundDraft.js)
              await require("../../donors/refundDraft").onPartialRefund({ query, run }, { orgId, giftId: g.id,
                cents: Math.round(refunded * 100), giftC: Math.round((refunded + remaining) * 100), day: today }).catch(e => console.error("[stripe] refund draft:", e.message));
              }); // end withAdvisoryLock(gift:…) — partial-refund adjust serialized per gift
              console.log(`[stripe] charge.refunded ${ch.id} — gift ${g.id} adjusted to $${remaining}`);
            }
          }
        }
      }
    }
}
return { refundEvents };
}

module.exports = {
  mount,
};
