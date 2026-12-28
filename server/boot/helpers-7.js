// SPLIT-2: moved VERBATIM from server.js (its functions from lines 9322-10776). server.js requires the boot modules in
// order: every helpers-N first (a function existed from the start, as hoisting made it), then
// steps-1, steps-2 … in the order the statements ran. Each "SPLIT-2 server.js piece N" block is
// server.js's own text; tests read server.js through readSource("server.js"), which puts the
// pieces back in order. The lines outside the blocks are the wiring: this module's copy of each
// server.js name it reads (bind), and __boot.share() after a declaration or a write, which
// refreshes every module's copy.
const __boot = require("./share");
const __share = __boot.share;
let AGENT_TRIAL_PLAN_ALLOWANCE, CANCEL_LINK_DAYS, PLAN_LIMITS, PLEDGE_REMINDER_SCHEDULE_DAYS, PRICING, RECOVERY_SECRET, SOFT_BAND_PLANS, _logOutboundEmail, billingModeStatus, billingStripe, billingStripeMode, crypto, firstChargeSentence, formatChargeDate, isReminderDue, mailPolicy, mailRefusal, newId, orgTime, orgToday, orgTz, orgTzName, publicAppUrl, query, resend, run, sendPledgeReminderEmail, trialReminderEmailHtml;
__boot.register(c => {
  if ("AGENT_TRIAL_PLAN_ALLOWANCE" in c) AGENT_TRIAL_PLAN_ALLOWANCE = c.AGENT_TRIAL_PLAN_ALLOWANCE;
  if ("CANCEL_LINK_DAYS" in c) CANCEL_LINK_DAYS = c.CANCEL_LINK_DAYS;
  if ("PLAN_LIMITS" in c) PLAN_LIMITS = c.PLAN_LIMITS;
  if ("PLEDGE_REMINDER_SCHEDULE_DAYS" in c) PLEDGE_REMINDER_SCHEDULE_DAYS = c.PLEDGE_REMINDER_SCHEDULE_DAYS;
  if ("PRICING" in c) PRICING = c.PRICING;
  if ("RECOVERY_SECRET" in c) RECOVERY_SECRET = c.RECOVERY_SECRET;
  if ("SOFT_BAND_PLANS" in c) SOFT_BAND_PLANS = c.SOFT_BAND_PLANS;
  if ("_logOutboundEmail" in c) _logOutboundEmail = c._logOutboundEmail;
  if ("billingModeStatus" in c) billingModeStatus = c.billingModeStatus;
  if ("billingStripe" in c) billingStripe = c.billingStripe;
  if ("billingStripeMode" in c) billingStripeMode = c.billingStripeMode;
  if ("crypto" in c) crypto = c.crypto;
  if ("firstChargeSentence" in c) firstChargeSentence = c.firstChargeSentence;
  if ("formatChargeDate" in c) formatChargeDate = c.formatChargeDate;
  if ("isReminderDue" in c) isReminderDue = c.isReminderDue;
  if ("mailPolicy" in c) mailPolicy = c.mailPolicy;
  if ("mailRefusal" in c) mailRefusal = c.mailRefusal;
  if ("newId" in c) newId = c.newId;
  if ("orgTime" in c) orgTime = c.orgTime;
  if ("orgToday" in c) orgToday = c.orgToday;
  if ("orgTz" in c) orgTz = c.orgTz;
  if ("orgTzName" in c) orgTzName = c.orgTzName;
  if ("publicAppUrl" in c) publicAppUrl = c.publicAppUrl;
  if ("query" in c) query = c.query;
  if ("resend" in c) resend = c.resend;
  if ("run" in c) run = c.run;
  if ("sendPledgeReminderEmail" in c) sendPledgeReminderEmail = c.sendPledgeReminderEmail;
  if ("trialReminderEmailHtml" in c) trialReminderEmailHtml = c.trialReminderEmailHtml;
});

// SPLIT-2 server.js piece 580

async function processPledgeReminders({ orgId = null } = {}) {   // TRUST-1: a request passes its org; only the hourly job runs all orgs
  const picked = [];
  try {
    // Step 1 — the trigger. Recurring dunning's cadence is initialized by a
    // Stripe webhook (invoice.payment_failed); a pledge due date has no
    // equivalent external event, so this scan IS the trigger: any open
    // pledge whose due date has just passed starts its cadence at "day 0"
    // (fires immediately, same as a fresh payment failure does).
    // ORG_TZ_SEAM_OK — "the due date has passed" is a comparison of TWO CIVIL
    // DATES in the org's own calendar. CURRENT_DATE is the Postgres session
    // zone, so a pledge in a western org used to start its dunning cadence
    // hours early — a reminder email about money, sent on the wrong day.
    // SCALE-5: the hourly pass (no orgId) is for live orgs only.
    // SENDS-3 item 1: "overdue" is pledgeSchedule.overdueOf (server/pledges/overdueNow.js),
    // the profile's own rule, never the pledge's single due_date.
    const ON = require("../pledges/overdueNow");
    const _overdueOrgs = await query(`SELECT id, timezone FROM orgs WHERE ${orgId ? "id = ?" : "id = ANY(?::text[])"}`, [orgId || await require("../orgs/liveOrgs").liveOrgIds(query)]);
    const _todayOf = new Map();
    for (const _o of _overdueOrgs) {
      _todayOf.set(_o.id, orgToday(_o));
      const cands = await query(`SELECT id, amount, due_date FROM pledges WHERE org_id=? AND status='open' AND first_overdue_at IS NULL
                                    AND COALESCE(is_match,false) = false`, [_o.id]);
      const od = await ON.overdueByPledge(query, _o.id, cands, _todayOf.get(_o.id));
      const late = cands.filter(p => (od.get(p.id) || {}).overdue).map(p => p.id);
      if (late.length) await run(`UPDATE pledges SET first_overdue_at=NOW(), next_reminder_at=NOW(), updated_at=NOW()
                                   WHERE org_id=? AND id = ANY(?) AND first_overdue_at IS NULL`, [_o.id, late]);
    }

    // Step 2 — send whatever's due, exactly like processDunning().
    // FIX-45: a demo org's pledges and a sample person's are never picked:
    // the mail gate used to refuse them every hour, forever (orgSendsSql).
    const rows = await query(
      `SELECT p.*, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name, d.email AS donor_email
       FROM pledges p
       JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id
       JOIN orgs o ON o.id = p.org_id
       WHERE p.status = 'open' AND p.next_reminder_at <= NOW()
         AND COALESCE(p.is_match,false) = false
         AND p.import_id IS NULL   -- SEND-GATE-1: an imported pledge is never reminded
         AND d.is_sample IS NOT TRUE AND d.deleted_at IS NULL
         AND ${mailPolicy.orgSendsSql("o")}${orgId ? " AND p.org_id = ?" : ""}`, orgId ? [orgId] : []
    );
    // SENDS-3 item 1: a stamp is not a reason. A pledge with nothing past due
    // on its schedule today gets no reminder, whatever its stamp says (the
    // stale stamps are listed by scripts/ops/sends3-pledge-stamps.js).
    const due = [];
    for (const org of [...new Set(rows.map(p => p.org_id))]) {
      const mine = rows.filter(p => p.org_id === org);
      const today = _todayOf.get(org) || orgToday(await orgTz(org));   // ORG_TZ_SEAM_OK
      const od = await ON.overdueByPledge(query, org, mine, today);
      due.push(...mine.filter(p => (od.get(p.id) || {}).overdue));
    }
    picked.push(...due.map(p => ({ orgId: p.org_id, pledgeId: p.id })));
    for (const p of due) {
      try {
        const orgRows = await query(
          "SELECT id, name, org_slug, pledge_reminder_enabled, pledge_reminder_subject, pledge_reminder_body FROM orgs WHERE id=?",
          [p.org_id]
        );
        const org = orgRows[0];
        if (!org) continue;
        // Org turned this off — leave the cadence/step where it is (so it
        // picks back up correctly if re-enabled) but don't send.
        if (org.pledge_reminder_enabled === false) continue;

        // FIX-15 Part 3: no "Pledge reminder sent" line, and no step forward,
        // for a reminder that did not go.
        // FIX-48: and a refusal is not an outage. A reminder Resend refused,
        // or one this person will never get (a hard bounce, unsubscribed,
        // deceased, no address), is marked failed with its reason ONCE, in the
        // send log and on the pledge, and never tried again. Only an outage is
        // retried, and then a day later, not on every hourly tick. The org's
        // own mail being off is neither: the reminder waits for it.
        const r = p.donor_email
          ? await sendPledgeReminderEmail(org, { name: p.donor_name, email: p.donor_email }, p)
          : { sent: false, refused: "no_email", error: null };
        if (!r.sent) {
          const kind = r.refused ? mailRefusal.classifyDecision(r.refused) : mailRefusal.classifyProviderError(r.error);
          if (kind === "wait") continue;
          const why = r.refused || mailRefusal.reasonText(r.error);
          if (kind === "permanent") {
            await run(`UPDATE pledges SET reminder_failed_at=NOW(), reminder_error=?, next_reminder_at=NULL, updated_at=NOW() WHERE id=?`, [why, p.id]);
            // A provider refusal is already in the send log (the client proxy
            // writes it); a refusal decided here never reached the provider.
            if (r.refused) await _logOutboundEmail({ to: p.donor_email || "", _stewardOrgId: p.org_id, _stewardKind: "pledge_reminder", subject: "Pledge reminder" }, null, { message: "refused: " + why }, "failed");
            console.error(`[pledge-reminder] ${p.id} failed for good: ${why}`);
          } else {
            await run(`UPDATE pledges SET reminder_error=?, next_reminder_at=NOW() + INTERVAL '1 day', updated_at=NOW() WHERE id=?`, [why, p.id]);
          }
          continue;
        }
        if (p.reminder_error) await run(`UPDATE pledges SET reminder_error=NULL WHERE id=?`, [p.id]);
        await run(
          "INSERT INTO interactions (id,org_id,donor_id,type,note,date,metadata) VALUES (?,?,?,?,?,?,?)",
          [newId("int"), p.org_id, p.donor_id, "pledge_reminder",
           `Pledge reminder sent · $${Number(p.amount).toLocaleString()} pledge due ${orgTime.civilLocale(p.due_date, { month: "short", day: "numeric", year: "numeric" })}`,
           orgToday(await orgTz(p.org_id)), JSON.stringify({ pledge_id: p.id, step: p.reminder_step })]   // ORG_TZ_SEAM_OK (FIX-14 Part 2b)
        );

        const nextStep = p.reminder_step + 1;
        const nextDelayDays = PLEDGE_REMINDER_SCHEDULE_DAYS[nextStep];
        const nextReminderAt = nextDelayDays != null
          ? new Date(new Date(p.first_overdue_at).getTime() + nextDelayDays * 86400000).toISOString()
          : null; // exhausted the cadence — stop sending; stays 'open' until fulfilled/written off manually
        await run(
          `UPDATE pledges SET reminder_step=?, next_reminder_at=?, updated_at=NOW() WHERE id=?`,
          [nextStep, nextReminderAt, p.id]
        );
      } catch (e) { console.error("[pledge-reminder] pledge", p.id, e.message); }
    }
  } catch (e) { console.error("[pledge-reminder] processPledgeReminders:", e.message); }
  return { picked };
}
// SPLIT-2 end
// SPLIT-2 server.js piece 581

// ── Billing helpers ────────────────────────────────────────────────────────
function trialCanceled(org) {
  const status = org.subscription_status || "";
  if (status !== "canceled" && status !== "cancelled") return false;
  const end = org.trial_ends_at ? new Date(org.trial_ends_at).getTime() : null;
  return !!end && end > Date.now();
}
// SPLIT-2 end
// SPLIT-2 server.js piece 582
function getOrgAccessState(org) {
  const status = org.subscription_status || "trialing";
  const now = Date.now();
  const graceUntil = org.grace_until ? new Date(org.grace_until).getTime() : null;
  if (status === "active" || status === "trialing") return "full";
  // FIX-32: cancelled inside the free thirty days: nothing was charged and
  // nothing is taken away until the trial's own end date.
  if (trialCanceled(org)) return "full";
  if (status === "past_due" || status === "canceled" || status === "cancelled") {
    if (graceUntil && now < graceUntil) return "warning";
    return "read_only";
  }
  if (status === "trial_expired") return "read_only";
  return "full";
}
// SPLIT-2 end
// SPLIT-2 server.js piece 583

async function checkWriteAccess(req, res, next) {
  try {
    const orgs = await query("SELECT subscription_status, grace_until, trial_ends_at FROM orgs WHERE id=?", [req.user.orgId]);
    if (orgs.length && getOrgAccessState(orgs[0]) === "read_only") {
      return res.status(402).json({ error: "subscription_required", message: "Your account is in read-only mode. Reactivate your subscription to make changes." });
    }
  } catch (e) { console.error("checkWriteAccess error:", e); }
  next();
}
// SPLIT-2 end
// SPLIT-2 server.js piece 584

// ── Billing ────────────────────────────────────────────────────────────────

// The orgs column that holds the platform billing customer for the CURRENT
// Stripe mode. A customer created in test mode doesn't exist under a live key
// (and vice-versa), so each mode gets its own column — stripe_customer_id is the
// LIVE customer (existing prod values are live), stripe_customer_id_test the
// test one. Never overwrite the other mode's column.
function billingCustomerColumn() {
  return billingStripeMode() === "test" ? "stripe_customer_id_test" : "stripe_customer_id";
}
// SPLIT-2 end
// SPLIT-2 server.js piece 586

async function checkBillingPriceModes() {
  // ORDER-3 item 1: every band's three prices, their amounts, the product and the key
  // (server/billing/readiness.js), not only the variables that happen to be set.
  const r = await require("../billing/readiness").check({ stripe: billingStripe });
  const status = { mode: r.mode, checked: r.checked, ok: r.ok, prices: r.problems, problems: r.problems, missing: r.missing,
    sentence: r.sentence, ordersBlocked: r.ordersBlocked, unreachable: r.unreachable, checkedAt: r.checkedAt };
  billingModeStatus = status; __share({ billingModeStatus });
  return status;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 587

// Run the check once shortly after boot (non-blocking) and log loudly on a mismatch.
function scheduleBillingModeCheck() {
  // ORDER-3: at boot and every hour after (readiness.schedule; never in a test run). A miss is loud.
  const runOnce = () => checkBillingPriceModes().then(s => {
    if (s.ok === true) console.log(`[billing] ready: ${s.sentence}`);
    else if (s.ok === false) console.error(`[billing] ============================================================\n[billing] NOT READY: ${s.sentence}\n[billing] ============================================================`);
    else console.warn(`[billing] ${s.sentence}`);
  }).catch(e => console.error("[billing] readiness check failed:", e && e.message));
  require("../billing/readiness").schedule(runOnce);
}
// SPLIT-2 end
// SPLIT-2 server.js piece 592
function signCancelToken(orgId, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ cancelOrgId: orgId, exp: now + CANCEL_LINK_DAYS * 86400000 })).toString("base64url");
  const sig = crypto.createHmac("sha256", RECOVERY_SECRET).update("cancel:" + payload).digest("base64url");
  return `${payload}.${sig}`;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 594

async function agentTrialAllowance(orgId) {
  const [org] = await query("SELECT subscription_status FROM orgs WHERE id=?", [orgId]);
  const status = (org && org.subscription_status) || "trialing";
  // Anything that is not still trialing is a paying (or formerly paying) org:
  // active, past_due, canceled. Only the free window is capped.
  if (status !== "trialing") return { capped: false, status };
  const [row] = await query("SELECT COUNT(*)::int AS c FROM agent_instructions WHERE org_id=?", [orgId]);
  const used = Number(row && row.c) || 0;
  return {
    capped: true, status, used, allowance: AGENT_TRIAL_PLAN_ALLOWANCE,
    left: Math.max(0, AGENT_TRIAL_PLAN_ALLOWANCE - used),
    exhausted: used >= AGENT_TRIAL_PLAN_ALLOWANCE,
  };
}
// SPLIT-2 end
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
    const side = await require("../billing/nextCharges").stewardNext(query, org.id);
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
// SPLIT-2 server.js piece 614

// Returns the limits actually in effect for an org, accounting for trial state
function effectivePlanLimits(org) {
  const status = org.subscription_status || "trialing";
  if (status === "trialing") return PLAN_LIMITS.trial; // Team limits during trial
  return PLAN_LIMITS[org.plan] || PLAN_LIMITS.core;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 615

async function checkPlanLimit(org, dimension) {
  const limits = effectivePlanLimits(org);
  const limit = limits[dimension];
  let current = 0;
  if (dimension === "seats") {
    const rows = await query("SELECT COUNT(*) AS c FROM users WHERE org_id=? AND deactivated_at IS NULL", [org.id]); // removed users free their seat (BUILD-75 C.3)
    current = Number(rows[0]?.c) || 0;
  } else if (dimension === "records") {
    const rows = await query("SELECT COUNT(*) AS c FROM donors WHERE org_id=? AND deleted_at IS NULL", [org.id]);
    current = Number(rows[0]?.c) || 0;
  }
  const isTrial = (org.subscription_status || "trialing") === "trialing";
  // Soft bands: a paid Core/Team org is never hard-blocked at the band for
  // launch (brief BUILD-24 §5). Still returns current/limit for display.
  if (!isTrial && SOFT_BAND_PLANS.has(org.plan)) return { allowed: true, current, limit, isTrial: false, soft: true };
  return { allowed: current < limit, current, limit, isTrial };
}
// SPLIT-2 end

__share({ processPledgeReminders, trialCanceled, getOrgAccessState, checkWriteAccess, billingCustomerColumn, checkBillingPriceModes, scheduleBillingModeCheck, signCancelToken, agentTrialAllowance, countRecords, bandOfPlan, monthKey, prevMonthKey, checkRecordBand, checkAllRecordBands, processRecordBands, applyAgreedBandMoves, processTrialReminders, effectivePlanLimits, checkPlanLimit });
