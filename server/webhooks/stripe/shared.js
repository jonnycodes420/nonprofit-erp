// server/webhooks/stripe/shared.js · what two or more of the Stripe event families share: the actor, the
// readings of both invoice shapes, the recovery events' once-only check, and the membership a
// paid charge attaches.
//
// SPLIT-7: moved VERBATIM from routes/webhooks.js. Nothing in it changed.
//
// It registers no route: routes/webhooks.js mounts it for what it hands back.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/webhooks.js") (scripts/lib/readSource.js).
const { afterGifts } = require("../../shared/places");   // FIX-157

function mount(ctx) {
const {
  enrollMembership, MB_READY, mbCents, query, renewMembership, run,
} = ctx;
// server.js loads this ESM module at boot; the code below reads it only after
// awaiting the same promise, so this module keeps its own binding, set from it.
let MB = null;
MB_READY.then(m => { MB = m; });
const SYS_STRIPE = { id: "system:stripe-webhook", name: "Stripe (online)" };

// BUILD-57 §2a — event-shape normalizers. Server-side RETRIEVES ride the
// pinned stripe-node API version (old shapes), but WEBHOOK payloads ride the
// endpoint/CLI API version: on 2025+ versions `invoice.subscription` moved to
// `invoice.parent.subscription_details.subscription` (metadata beside it),
// the line's price.recurring moved under `pricing`, and the PaymentIntent
// lost its `invoice` field entirely. Every handler reads through these so
// both generations of payload work.
const invoiceSubscriptionId = inv =>
  inv?.subscription || inv?.parent?.subscription_details?.subscription || null;
const invoiceSubMetadata = inv =>
  inv?.subscription_details?.metadata || inv?.parent?.subscription_details?.metadata || null;
const invoiceLineInterval = inv => {
  const line = inv?.lines?.data?.[0];
  return line?.price?.recurring?.interval
    || line?.pricing?.price_details?.recurring?.interval
    || (line?.parent?.subscription_item_details ? (line?.plan?.interval || null) : null)
    || line?.plan?.interval || null;
};

// Idempotency for every recovery webhook path: Stripe's event.id is unique
// per logical event (a redelivered attempt reuses the same id), so checking
// whether it's already been logged is enough to make each handler a safe
// no-op on a duplicate delivery — no separate "processed events" table needed
// since payment_recovery_events already logs one row per meaningful thing
// that happened, keyed by that same id.
async function recoveryEventAlreadyProcessed(stripeEventId) {
  if (!stripeEventId) return false;
  const rows = await query("SELECT id FROM payment_recovery_events WHERE stripe_event_id=? LIMIT 1", [stripeEventId]);
  return rows.length > 0;
}

// ── BUILD-101 Part 4 — A MEMBERSHIP BOUGHT ONLINE ─────────────────────────
// The ONE step that turns an online membership payment into a membership. It
// is keyed on the GIFT: the payment event and the checkout event for a new
// auto-renewing membership arrive in either order, and whichever gets here
// second finds the gift already carries its membership and does nothing. A
// person who already holds a membership is RENEWED (from the old expiry);
// anyone else joins.
async function attachOnlineMembership({ orgId, donorId, levelId, giftId, welcome = true }) {   // FIX-161: no welcome for a plan that was only put back
  await MB_READY;
  if (!giftId || !levelId) return null;
  const [level] = await query(`SELECT * FROM membership_levels WHERE id=? AND org_id=?`, [levelId, orgId]);
  if (!level) return null;
  // FIX-157: the person's own membership lock, the one renewMembership takes: held once, it runs straight through there. A
  // lock on the gift around it was two connections kept while asking for a third, and members renewing together lost theirs.
  const out = await require("../../shared/personLock").withPersonLock("membership", orgId, donorId, async () => {
    const [done] = await query(`SELECT id FROM memberships WHERE org_id=? AND gift_id=?`, [orgId, giftId]);
    if (done) return { membershipId: done.id, duplicate: true };
    // The benefits split rides the gift (the webhook set it from the level it
    // re-read; this makes sure of it for a gift written before the level was known).
    const fmv = mbCents(level.fmv) / 100;
    await run(`UPDATE gifts SET quid_pro_quo_value=LEAST(amount, ?), quid_pro_quo_desc=?, deductible_amount=GREATEST(0, amount - ?)
                WHERE id=? AND org_id=? AND quid_pro_quo_value IS NULL`,
      [fmv, MB.quidProQuoDescription({ levelName: level.name, benefits: level.benefits || [] }), fmv, giftId, orgId]);
    const [cur] = await query(`SELECT id FROM memberships WHERE org_id=? AND donor_id=? AND status IN ('active','grace')`, [orgId, donorId]);
    const r = cur
      ? await renewMembership({ orgId, membershipId: cur.id, levelId: level.id, existingGiftId: giftId, paymentMethod: "Card",
                                source: "online", who: SYS_STRIPE })
      : await enrollMembership({ orgId, donorId, level, existingGiftId: giftId, paymentMethod: "Card", source: "online", who: SYS_STRIPE, journeysLater: true });
    return { membershipId: r.membership.id, startJourneys: r.startJourneys };
  });
  // Somebody new: their welcome starts once the lock is let go, in the line the receipts wait in.
  if (out.startJourneys && welcome) afterGifts(out.startJourneys).catch(e => console.error("[membership] journeys:", e.message));
  return { membershipId: out.membershipId, ...(out.duplicate ? { duplicate: true } : {}) };
}
return {
  attachOnlineMembership, invoiceLineInterval, invoiceSubMetadata, invoiceSubscriptionId,
  recoveryEventAlreadyProcessed, SYS_STRIPE,
};
}

module.exports = {
  mount,
};
