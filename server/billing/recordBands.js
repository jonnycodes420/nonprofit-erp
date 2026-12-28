// server/billing/recordBands.js · THE BAND AN ORGANIZATION'S RECORDS PUT IT IN, and the trial's reminder before the first charge.
// SPLIT-2: moved VERBATIM from server.js, by way of server/boot/helpers-7.js (FIX-173). Each "SPLIT-2 server.js piece N"
// block is server.js's own text; tests read the whole through readSource("server.js"). New code goes INSIDE a block.
const __boot = require("../boot/share");
const __share = __boot.share;
let PRICING, billingCustomerColumn, billingStripe, firstChargeSentence, formatChargeDate, isReminderDue, orgTzName, publicAppUrl, query, resend, run, signCancelToken, trialReminderEmailHtml;
__boot.register(c => {
  if ("PRICING" in c) PRICING = c.PRICING;
  if ("billingCustomerColumn" in c) billingCustomerColumn = c.billingCustomerColumn;
  if ("billingStripe" in c) billingStripe = c.billingStripe;
  if ("firstChargeSentence" in c) firstChargeSentence = c.firstChargeSentence;
  if ("formatChargeDate" in c) formatChargeDate = c.formatChargeDate;
  if ("isReminderDue" in c) isReminderDue = c.isReminderDue;
  if ("orgTzName" in c) orgTzName = c.orgTzName;
  if ("publicAppUrl" in c) publicAppUrl = c.publicAppUrl;
  if ("query" in c) query = c.query;
  if ("resend" in c) resend = c.resend;
  if ("run" in c) run = c.run;
  if ("signCancelToken" in c) signCancelToken = c.signCancelToken;
  if ("trialReminderEmailHtml" in c) trialReminderEmailHtml = c.trialReminderEmailHtml;
});

// SPLIT-2 server.js piece 595

// ── PRICING-2 · RECORDS, AND THE BAND THEY PUT YOU IN ─────────────────────
// The one count (shared/numbers/records.js): Billing, the band check and /ops
// read it, and every screen shows its sentence beside it.
async function countRecords(orgId) {
  return require("../../shared/numbers/records").countRecords(query, orgId);
}
// SPLIT-2 end
// SPLIT-2 server.js piece 596

// The band an org is PAYING for, read off its plan. A legacy plan (core, team,
// founding, and the GTM-1a t-bands) has no band in this catalogue and is never
// told it is over one: inventing a band for them would be inventing a bill.
function bandOfPlan(plan) {
  const on = PRICING.bandOfPlan(plan);
  return on ? PRICING.tierById(on.band.id) : null;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 599

// "2026-10" for an instant, in the org's own zone.
function monthKey(now, tz) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz || "America/New_York", year: "numeric", month: "2-digit" })
      .formatToParts(new Date(now));
    return parts.find(p => p.type === "year").value + "-" + parts.find(p => p.type === "month").value;
  } catch { return new Date(now).toISOString().slice(0, 7); }
}
// SPLIT-2 end
// SPLIT-2 server.js piece 600
function prevMonthKey(key, back = 1) {
  let [y, m] = key.split("-").map(Number);
  m -= back; while (m < 1) { m += 12; y -= 1; }
  return `${y}-${String(m).padStart(2, "0")}`;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 601

// PRICING-2 · WHEN RECORDS CROSS INTO ANOTHER BAND. Count, record this month,
// compare with the band the org's plan is priced at. A different band raises
// ONE open notice, in the app only (Settings → Billing for the admin, /ops for
// Jonathan), dated the org's next renewal. NOTHING IS EMAILED, and nothing
// here touches the subscription: the price moves only in applyBandMovesAtRenewal,
// at that renewal, never mid-cycle. An org with terms set on /ops (a rate, a
// quote, free until a date) or a price agreed before PRICING-2 is never
// measured; nor is an org on an earlier plan, which keeps what it pays until
// Jonathan sets its terms.
async function checkRecordBand(orgId, { now = Date.now() } = {}) {
  const [org] = await query(
    `SELECT id, plan, COALESCE(current_period_end, trial_ends_at) AS renews_at, tier_notice_band, tier_notice_effective_at, custom_price_cents
       FROM orgs WHERE id=?`, [orgId]);
  if (!org) return { checked: false, reason: "org_not_found" };
  const count = await countRecords(orgId);
  const terms = await require("../admin/priceTerms").openTermsFor(query, orgId);
  if (org.custom_price_cents != null || terms.some(t => t.kind !== "setup_waived"))
    return { checked: false, reason: "terms", count, plan: org.plan };
  const band = bandOfPlan(org.plan);
  if (!band) return { checked: false, reason: "no_band_on_this_plan", count, plan: org.plan };
  const fits = PRICING.bandForRecords(count);   // QUOTE above the top band
  const tz = await orgTzName(orgId);
  const month = monthKey(now, tz);
  await run(
    `INSERT INTO org_record_months (org_id, month, record_count, band_id, over, measured_at)
     VALUES (?, ?, ?, ?, ?, NOW())
     ON CONFLICT (org_id, month) DO UPDATE SET record_count=EXCLUDED.record_count, band_id=EXCLUDED.band_id,
       over=EXCLUDED.over, measured_at=NOW()`,
    [orgId, month, count, band.id, fits.id !== band.id]);

  if (fits.id === band.id) {
    // Back inside the band it pays for: the open notice is withdrawn.
    if (org.tier_notice_band) {
      await run(`UPDATE orgs SET tier_notice_band=NULL, tier_notice_at=NULL, tier_notice_effective_at=NULL,
                   tier_notice_count=NULL, tier_notice_dismissed_at=NULL, tier_notice_agreed_at=NULL, tier_notice_agreed_by=NULL
                 WHERE id=?`, [orgId]);
    }
    return { checked: true, moved: false, count, band: band.id, month };
  }
  // The next renewal: the end of the period paid for, or the trial's first charge.
  const effectiveAt = org.renews_at ? new Date(org.renews_at).toISOString() : null;
  if (org.tier_notice_band === fits.id) {
    await run(`UPDATE orgs SET tier_notice_count=?, tier_notice_effective_at=? WHERE id=?`, [count, effectiveAt, orgId]);
    return { checked: true, count, band: band.id, nextBand: fits.id, noted: true, alreadyNoticed: true, effectiveAt, month };
  }
  await run(
    `UPDATE orgs SET tier_notice_band=?, tier_notice_at=NOW(), tier_notice_effective_at=?,
       tier_notice_count=?, tier_notice_dismissed_at=NULL, tier_notice_agreed_at=NULL, tier_notice_agreed_by=NULL WHERE id=?`,
    [fits.id, effectiveAt, count, orgId]);
  console.log(`[band] ${orgId} has ${count} records: ${band.id} → ${fits.id} at its next renewal (${effectiveAt || "no renewal date"}). In-app notice only.`);
  return { checked: true, count, band: band.id, nextBand: fits.id, noted: true, effectiveAt, month };
}
// SPLIT-2 end
// SPLIT-2 server.js piece 602

// Every org on a band plan, once a day: one COUNT each.
async function checkAllRecordBands({ now = Date.now() } = {}) {
  const orgs = await query(
    `SELECT id FROM orgs WHERE plan ~ '_(monthly|yearly)$' AND custom_price_cents IS NULL
        AND COALESCE(org_kind, '') NOT IN ('demo', 'internal_test', 'fixture')`, []);
  const out = { checked: 0, noted: 0, orgs: [] };
  for (const o of orgs) {
    const r = await checkRecordBand(o.id, { now }).catch(e => ({ error: e.message }));
    if (r && r.checked) out.checked++;
    if (r && r.noted && !r.alreadyNoticed) { out.noted++; out.orgs.push(o.id); }
  }
  return out;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 603

// The daily job: measure every banded org, then apply the changes whose
// renewal has come.
async function processRecordBands({ now = Date.now() } = {}) {
  const checked = await checkAllRecordBands({ now });
  const moved = await applyAgreedBandMoves({ now });
  const orgs = [...new Set([...checked.orgs, ...moved.moved.map(m => m.id)])];
  return { orgs, detail: `${checked.checked} measured, ${checked.noted} noted, ${moved.moved.length} moved at renewal, ${moved.skipped.length} skipped` };
}
// SPLIT-2 end
// SPLIT-2 server.js piece 604

// THE ONLY PLACE A BAND PRICE MOVES (PRICING-2): at the org's renewal. On
// the day before current_period_end (or after it, if the job missed that
// day), swap the subscription's one recurring price with NO proration, so the
// renewal invoice is the first one at the new price and nothing is charged
// mid-cycle. A quote is never applied here: Jonathan sets it on /ops.
const RENEWAL_LEAD_MS = 24 * 60 * 60 * 1000;
async function applyAgreedBandMoves({ now = Date.now(), orgId = null } = {}) {
  const out = { moved: [], skipped: [], up: [], down: [] };
  const rows = await query(
    `SELECT id, plan, stripe_subscription_id, tier_notice_band, tier_notice_effective_at, current_period_end
       FROM orgs
      WHERE custom_price_cents IS NULL AND stripe_subscription_id IS NOT NULL AND (?::text IS NULL OR id = ?)
        AND tier_notice_band IS NOT NULL AND tier_notice_effective_at IS NOT NULL
        AND tier_notice_effective_at <= to_timestamp(? / 1000.0)`,
    [orgId, orgId, now + RENEWAL_LEAD_MS]);
  const termsByOrg = await require("../admin/priceTerms").openTermsByOrg(query, rows.map(r => r.id));
  for (const o of rows) {
    if ((termsByOrg[o.id] || []).some(t => t.kind !== "setup_waived")) { out.skipped.push({ id: o.id, reason: "terms" }); continue; }
    const from = bandOfPlan(o.plan);
    const tier = PRICING.tierById(o.tier_notice_band);
    if (!from) { out.skipped.push({ id: o.id, reason: "no_band_on_this_plan" }); continue; }
    if (!tier) { out.skipped.push({ id: o.id, reason: "quote" }); continue; }
    const interval = String(o.plan || "").endsWith("_yearly") ? "yearly" : "monthly";
    const priceId = PRICING.priceIdFor(tier.id, interval, process.env);
    if (!priceId) { out.skipped.push({ id: o.id, reason: "price_not_configured" }); continue; }
    try {
      const sub = await billingStripe.subscriptions.retrieve(o.stripe_subscription_id);
      const item = sub.items && sub.items.data && sub.items.data.find(i => i.price && i.price.recurring);
      if (!item) { out.skipped.push({ id: o.id, reason: "no_recurring_item" }); continue; }
      await billingStripe.subscriptions.update(o.stripe_subscription_id, {
        items: [{ id: item.id, price: priceId }], proration_behavior: "none",
        metadata: { plan: `${tier.id}_${interval}` },
      });
    } catch (e) { out.skipped.push({ id: o.id, reason: "stripe: " + e.message }); continue; }
    await run(
      `UPDATE orgs SET plan=?, tier_notice_band=NULL, tier_notice_at=NULL, tier_notice_effective_at=NULL, tier_notice_count=NULL,
         tier_notice_dismissed_at=NULL, tier_notice_agreed_at=NULL, tier_notice_agreed_by=NULL,
         band_down_to=NULL, band_down_requested_at=NULL WHERE id=?`,
      [`${tier.id}_${interval}`, o.id]);
    const m = { id: o.id, from: o.plan, to: `${tier.id}_${interval}` };
    out.moved.push(m);
    (tier.maxRecords > from.maxRecords ? out.up : out.down).push(m);
    console.log(`[band] ${o.id} moved ${o.plan} → ${m.to} at renewal, no proration`);
  }
  return out;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 605

// PRICING-2: the band notice is never emailed (sendTierNoticeEmail is gone).
// The admin reads it in Settings → Billing; Jonathan reads it on /ops.
// SPLIT-2 end
// SPLIT-2 server.js piece 606

async function processTrialReminders({ now = Date.now(), send = true } = {}) {
  const out = { considered: 0, sent: [], skipped: [] };
  const orgs = await query(
    `SELECT id, name, plan, trial_ends_at, billing_card_brand, billing_card_last4, stripe_subscription_id, custom_price_cents
       FROM orgs
      WHERE subscription_status = 'trialing'
        AND trial_ends_at IS NOT NULL
        AND trial_reminder_sent_at IS NULL
        -- NO SUBSCRIPTION, NO CHARGE, NO WARNING. This email names an amount,
        -- a date and a card's last four digits. An org with no Stripe
        -- subscription behind it, a manual super-admin grant, a demo org, a
        -- legacy trial that never went through Checkout, has nothing coming,
        -- and telling it otherwise would be a lie about money.
        AND stripe_subscription_id IS NOT NULL
        -- ADMIN-CLEAN: nobody at a demo, internal test or fixture org is charged.
        AND COALESCE(org_kind, '') NOT IN ('demo', 'internal_test', 'fixture')`, []);
  for (const org of orgs) {
    if (!isReminderDue(org.trial_ends_at, now)) continue;
    out.considered++;
    // PRICING-2: the amount is the one price (terms, band, or what Stripe bills an earlier plan).
    // BILL-1: both from nextCharges.js, so this email names the amount Stripe takes: the price signed for, not the band
    // today's record count is in.
    const side = await require("./nextCharges").stewardNext(query, org.id);
    const price = side && side.price, chargeUsd = price ? price.chargeUsd : null;
    if (chargeUsd == null || price.source === "free_until") { out.skipped.push({ id: org.id, reason: "no_priced_plan" }); continue; }
    // ORDER-5: the billing contact named on her signed order, else the first admin (billingContact.js).
    const to = await require("../onboard/billingContact").billingRecipient(query, org.id);
    if (!to) { out.skipped.push({ id: org.id, reason: "no_admin" }); continue; }
    const tz = await orgTzName(org.id);
    // ONBOARD-1: an org on a custom price is told the custom price (its start link charges it).
    const amountUsd = side.recurringCents != null && side.state !== "none" ? side.recurringCents / 100 : chargeUsd;
    // ORDER-2: a yearly signed order is named as its pair, "$1,788 a year ($149/mo), billed once on …".
    const pair = price.source === "order" && price.interval === "yearly" ? price.priceWords : null;
    const sentence = firstChargeSentence({ monthlyUsd: amountUsd, firstChargeAt: org.trial_ends_at, tz, priceWords: pair, setupUsd: price.source === "order" ? price.setupUsd : null });   // BILL-1: the whole first charge
    // Canonical domain via the vercel.json /billing/cancel proxy rewrite — a
    // cancel link is exactly where an unfamiliar host would read as a phish.
    const cancelUrl = `${publicAppUrl()}/billing/cancel/${signCancelToken(org.id)}`;
    const from = process.env.FOUNDER_EMAIL || process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev";
    let delivered = false;
    if (!send) {
      delivered = true;
    } else if (process.env.RESEND_API_KEY) {
      try {
        const { error } = await resend.emails.send({
          from, to, replyTo: from,
          _stewardOrgId: org.id, _stewardKind: "trial_ending",   // MAIL-1: billing, sent before onboarding
          subject: `Your first Steward ${side.payBy === "check" ? "invoice" : "charge"} is ${formatChargeDate(org.trial_ends_at, tz)}`,
          html: trialReminderEmailHtml({
            orgName: org.name, sentence,
            cardBrand: org.billing_card_brand, cardLast4: org.billing_card_last4, cancelUrl, payBy: side.payBy,
          }),
        });
        if (error) throw new Error(error.message);
        delivered = true;
      } catch (e) { console.error("[trial-reminder] send failed for", org.id, e.message); }
    } else {
      console.warn("[trial-reminder] RESEND_API_KEY not set — no email sent for", org.id);
    }
    if (!delivered) { out.skipped.push({ id: org.id, reason: "delivery_failed" }); continue; }
    // Stamped only after a delivered send, so a Resend outage retries next tick
    // instead of silently eating the one warning she gets.
    if (send) await run("UPDATE orgs SET trial_reminder_sent_at=NOW() WHERE id=?", [org.id]);
    // PAYCHECK-1: before her first invoice exists, her Stripe customer carries the check line in its footer.
    if (send && billingStripe) await require("../../shared/billing/invoiceFooter").ensure(billingStripe, (await query(`SELECT ${billingCustomerColumn()} AS c FROM orgs WHERE id=?`, [org.id]))[0].c);
    out.sent.push({ id: org.id, to, trialEndsAt: org.trial_ends_at, amount: amountUsd, sentence });
  }
  return out;
}
// SPLIT-2 end

__share({ countRecords, bandOfPlan, monthKey, prevMonthKey, checkRecordBand, checkAllRecordBands, processRecordBands, applyAgreedBandMoves, processTrialReminders });
