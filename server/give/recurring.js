// server/give/recurring.js — recurring gifts, staff side: cards, the sustainer program, unlinked sustainers, pause, resume, cancel, proposals, recovery, payment methods and matching employers.
//
// SPLIT-3: moved VERBATIM from routes/give.js. Nothing in it changed.
//
// routes/give.js mounts it: each router below sits inside give.js's r0 or r1 at the
// place its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") (scripts/lib/readSource.js).
const express = require("express");
const { storedCentsOr0 } = require("../money/cents");   // IMPORT-11: a stored amount, read exactly; none is 0
const NUMBERS = require("../../shared/numbers");   // NUMBERS-3: one core, many faces (the portal's numbers are the profile's)
const { newId, randomHex } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const SEND_PLAN = require("../mail/sendPlan"); const DECLINED = require("./declinedGift");   // SENDS-2: more than one person needs the list she saw   // MONEY-3 item 1: DECLINED, a plan whose first card payment was declined
const PLANS = require("./planChanges");   // FIX-199: every change to a running plan, one at a time
const SR = require("./stripeRefusal");   // FIX-247: Stripe not answering is a sentence
const CARD = require("./cardChange");   // FIX-235: what the donor is told after a card change

// FIX-247: Stripe never opened the page, so she was sent nowhere. A refusal is thrown on, as before.
const unreached = e => { if (!SR.noWord(e)) throw e; console.error("[recurring] Stripe gave no answer about a page:", e.message); return { unreached: true }; };
const CARD_UNREACHED = "We couldn't reach our payment company, so your card hasn't been changed. Please open the link again in a minute.";

const routers = {
  r1: express.Router(),
};

function mount(ctx) {
const {
  actor, brandEmailHeaderHtml, CARD_CHECK_BUDGET, checkWriteAccess, computeRecoveryRate, crypto,
  displayNameCase, donateLimiter, donorFacingOrgName, donorFromAddress, donorMailDecision, donorSendOpts,
  employerMatchMod, ensureRecurringGiftProduct, escapeHtml, escHtmlWf, express, footingMod, logRecoveryEvent,
  logRecurringChange, notifyExpiringCards, orgTime, orgToday, orgTz, processDunning, publicAppUrl, query,
  ratesMod, RECOVERY_SECRET, refreshCardsOnFile, requireAdmin, requireAuth, resend, run,
  sendDonorLifecycleEmail, sendDunningEmail, signReconnectToken, stripe, sustainerFileFacts, toCents,
  wrap,
} = ctx;

function verifyRecoveryToken(token) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = crypto.createHmac("sha256", RECOVERY_SECRET).update(payload).digest("base64url");
  const sigBuf = Buffer.from(sig), expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (!decoded.subscriptionId || !decoded.orgId) return null;
    return decoded;
  } catch { return null; }
}

// BUILD-77 Part 6's reconnect-token pair MOVED to server.js in GIVE-2, beside
// `signRecoveryToken` — the same token family, the same HMAC, the same secret,
// and now two route files need it: the donate path here and the giving-page
// public payload in crm.js, which is where a donor's personal link decides
// which amounts their form offers. It is handed back through ctx
// (`signReconnectToken` / `verifyReconnectToken`) so there is still one copy.

// UNSUPPRESSIBLE (except `ask`, a new gift or a larger one: FIX-159) donor notification for STAFF-side subscription changes.
// The standing rule (BUILD-57): every staff action on a donor's recurring
// gift notifies the donor, and NO role, setting, or flag can turn that off —
// not recurring_dunning_enabled, not the suppression list, not notification
// prefs. It is a transactional service message about the donor's own money,
// not marketing (hence no unsubscribe footer, same rule as receipts). Tested
// by tests/fix125-no-ask.test.js §9.
async function sendRecurringDonorEmail(org, donor, subject, bodyText, { actionUrl = null, actionLabel = null, told = {}, ask = false, press = null } = {}) {   // FIX-90 item 2: `told` carries why it did not go. FIX-159: `ask`, a proposal for more money, which every mark stops
  if (!process.env.RESEND_API_KEY) return true;
  if (!donor?.email) return false;   // FIX-161: nobody was emailed, so nobody is told they were
  // W-4: TRANSACTIONAL via the one policy — the suppression list, prefs, and
  // do_not_contact never block it (the unsuppressible rule, unchanged); only
  // the policy's hard block (deceased) refuses.
  const decision = await donorMailDecision(ask ? "recurring_proposal" : "recurring_change", donor.email, org.id, { donorId: donor.id, asks: ask });
  if (!decision.send) { console.log(`[recurring] donor notification refused (${decision.reason})`); told.reason = decision.reason; return false; }
  const orgName = await donorFacingOrgName(org.id, org.name);
  const psRows = await query("SELECT enabled FROM portal_settings WHERE org_id=?", [org.id]).catch(() => []);
  const ps = psRows[0];
  const html = await brandEmailHeaderHtml(org.id) + `
    <div style="font-family:Georgia,'Times New Roman',serif;max-width:520px;margin:0 auto;padding:24px;color:#0f1a12;">
      <p>${escHtmlWf(bodyText)}</p>
      ${actionUrl ? `<p style="margin:22px 0;"><a href="${actionUrl}" style="background:#c9a84c;color:#0f1a12;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold;display:inline-block;">${escHtmlWf(actionLabel || "Review")}</a></p>` : ""}
      ${ps?.enabled && org.org_slug ? `<p style="font-size:13px;color:#555;">You can review your giving anytime: <a href="${publicAppUrl()}/portal/${org.org_slug}">${escHtmlWf(orgName)} donor portal</a>.</p>` : ""}
      <p style="font-size:13px;color:#555;">If you didn't expect this change, reply to this email and ${escHtmlWf(orgName)} will make it right.</p>
    </div>`;
  try {
    const { error: sendErr } = await resend.emails.send({
      ...(await donorSendOpts(org.id, donor.email, "campaign")), // BUILD-88c C.1
      to: donor.email, subject: `${subject} · ${orgName}`, html,
      _stewardKind: ask ? "recurring_proposal" : "recurring_change", _stewardWhat: ask ? "Recurring gift proposal" : "Recurring gift notice", _stewardDonorId: donor.id || null,   // SEND-GATE-2: its own switch
      ...(press ? { _stewardPress: press } : {}),
    });
    if (sendErr) { console.error("[recurring] donor notification error:", sendErr.message); told.error = sendErr; return false; }
    return true;
  } catch (e) { console.error("[recurring] donor notification failed:", e.message); told.error = e; return false; }
}

// Proposal tokens: 256-bit CSPRNG, stored SHA-256 (hash-at-rest — a DB leak
// must never leak a live completion link), 14-day expiry, resendable once
// (a resend supersedes the old token). Same discipline as portal_magic_links.
const PROPOSAL_EXPIRY_DAYS = 14;
const hashProposalToken = t => crypto.createHash("sha256").update(String(t)).digest("hex");
function mintProposalToken() {
  const token = crypto.randomBytes(32).toString("base64url");
  return { token, hash: hashProposalToken(token) };
}
// Lazy expiry — flipped at every read/confirm; no new scheduler.
async function expireStaleProposals(orgId) {
  const args = orgId ? [orgId] : [];
  await run(
    `UPDATE recurring_proposals SET status='expired', updated_at=NOW()
      WHERE status='pending' AND expires_at < NOW()${orgId ? " AND org_id=?" : ""}`, args
  ).catch(() => {});
}
const { askRefusal, proposalAsks } = require("../shared/askRule");   // FIX-159: when a proposal asks, and who it can't go to
const planOf = s => s && { cents: storedCentsOr0(s.amount), interval: s.interval, status: s.status };
const PROPOSAL_KIND_LABELS = {
  create: "start a recurring gift",
  amount: "change your recurring gift amount",
  frequency: "change how often your recurring gift repeats",
  card_update: "update the card on your recurring gift",
};
let app = routers.r1;
PLANS.mount({ stripe, ensureRecurringGiftProduct, donorFacingOrgName });

// Ops/test hook — same bar as /recurring/process-dunning. {dryRun} composes
// without sending or stamping; {today} pins the month so the window is
// testable without waiting for a calendar.
app.post("/recurring/check-cards", requireAuth, requireAdmin, wrap(async (req, res) => {
  const [org] = await query("SELECT id, name, recurring_dunning_enabled FROM orgs WHERE id=?", [req.user.orgId]);
  if (!org) return res.status(404).json({ error: "Org not found" });
  const refreshed = req.body && req.body.skipRefresh ? null
    : await refreshCardsOnFile({ orgId: req.user.orgId, limit: Math.min(Math.max(parseInt(req.body?.limit, 10) || CARD_CHECK_BUDGET, 1), 2000) });
  const today = req.body && req.body.today ? new Date(req.body.today + "T12:00:00Z") : new Date();
  const out = await notifyExpiringCards(org, { send: !(req.body && req.body.dryRun), today });
  res.json({ refreshed, ...out });
}));

app.post("/recurring/process-dunning", requireAuth, requireAdmin, wrap(async (req, res) => {
  const out = await processDunning({ orgId: req.user.orgId });   // TRUST-1: this org only
  // FIX-45: how many of THIS org's cards the sweep picked (never another org's ids).
  res.json({ success: true, picked: ((out && out.picked) || []).filter(r => r.orgId === req.user.orgId).length });
}));

// Public — a donor clicking the "Update my card" button in a dunning email.
// No login: verified via the signed recovery token. Checkout "setup" mode
// chosen over the Stripe Billing Customer Portal because the Portal requires
// its own per-connected-account configuration (branding, enabled features)
// across every one of Steward's connected orgs, which isn't something
// Steward can provision centrally at signup time; a setup-mode Checkout
// Session is fully self-contained per request, so it's the simpler and safer
// choice here even though the Portal is Stripe's more "official" tool for
// letting a customer manage a payment method on file.
app.get("/recurring/update-card", wrap(async (req, res) => {
  if (!stripe) return res.status(503).send("Payments are not configured.");
  const decoded = verifyRecoveryToken(req.query.token);
  if (!decoded) return res.status(400).send("This link is invalid or has expired.");

  const orgRows = await query("SELECT id, name, org_slug, stripe_account_id FROM orgs WHERE id=?", [decoded.orgId]);
  const org = orgRows[0];
  if (!org || !org.stripe_account_id) return res.status(404).send("This organization could not be found.");

  const rsRows = await query(
    "SELECT * FROM recurring_subscriptions WHERE stripe_subscription_id=? AND org_id=?",
    [decoded.subscriptionId, org.id]
  );
  const rs = rsRows[0];
  if (!rs) return res.status(404).send("This subscription could not be found.");
  if (rs.status === "canceled" || await CARD.endedThere(stripe, rs, org.stripe_account_id)) return res.status(409).send(PLANS.STOPPED_CARD);

  const frontendUrl = publicAppUrl();

  const session = await stripe.checkout.sessions.create({
    mode: "setup",
    payment_method_types: ["card"],
    ...(rs.stripe_customer_id ? { customer: rs.stripe_customer_id } : {}),
    setup_intent_data: { metadata: { subscription_id: rs.stripe_subscription_id, org_id: org.id } },
    success_url: `${frontendUrl}/give/${org.org_slug}?${CARD.SAVED}`,
    cancel_url: `${frontendUrl}/give/${org.org_slug}`,
  }, { stripeAccount: org.stripe_account_id }).catch(unreached);
  if (session.unreached) return res.status(503).send(CARD_UNREACHED);

  res.redirect(303, session.url);
}));

// ══ BUILD-57 Part 1 — THE STAFF RECURRING-GIVING SURFACE ═══════════════════
// The page a development office manages the sustainer program from. The
// pre-answered rule: anything that can MOVE MONEY (create / amount /
// frequency / card) is an INVITATION the donor completes; pause / resume /
// cancel / fund-designation are staff-direct. Staff never touch card data —
// no exceptions. Every staff-side change fires an UNSUPPRESSIBLE donor
// notification (sendRecurringDonorEmail above). New org-side donor-identity
// routes here are in the org-blindness battery (tests/org-blindness.test.js).

const monthlyEq = (amount, interval) => {
  const a = parseFloat(amount) || 0;
  return interval === "year" ? a / 12 : a;
};

// Loads an org-owned subscription + its donor, or responds 404 (foreign /
// unknown ids are indistinguishable — standard org-scoping discipline).
const STAFF_SUB =
    `SELECT rs.*, d.name AS donor_name, d.email AS donor_email,
            (d.deleted_at IS NOT NULL) AS in_trash, (d.erased_at IS NOT NULL) AS erased, d.auto_email_never, d.deceased, d.email_unreachable, d.is_sample
       FROM recurring_subscriptions rs
       JOIN donors d ON d.id = rs.donor_id AND d.org_id = rs.org_id
      WHERE rs.id = ? AND rs.org_id = ?`;
async function staffOwnedSub(req, res) {
  const rows = await query(STAFF_SUB, [req.params.subId, req.user.orgId]);
  if (!rows.length) { res.status(404).json({ error: "not_found" }); return null; } if (DECLINED.planNeverStarted(rows[0])) { res.status(409).json({ error: "never_started", message: DECLINED.NEVER_STARTED }); return null; }   // MONEY-3 item 1: a declined plan never started
  return rows[0];
}

async function staffActorName(req) {
  const rows = await query("SELECT name FROM users WHERE id = ? AND org_id = ?", [req.user.userId, req.user.orgId]).catch(() => []);
  return rows[0]?.name || req.user.email || "Staff";
}

async function staffRecurringOrg(orgId) {
  const rows = await query("SELECT id, name, org_slug, stripe_account_id FROM orgs WHERE id = ?", [orgId]);
  return rows[0] || null;
}

async function noteRecurringAction(orgId, donorId, text, actorName) {
  const today = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK (FIX-14 Part 2b)
  await run(
    "INSERT INTO interactions (id,org_id,donor_id,type,note,date,logged_by_name) VALUES (?,?,?,'note',?,?,?)",
    [newId("i"), orgId, donorId, text, today, actorName]).catch(() => {});
}

// The roster — every subscription, plus pending create-invitations. Sorting/
// filtering is client-side; the at-risk-first default order is server-side so
// the failure queue is the first thing every consumer of this payload sees.
app.get("/recurring/roster", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId, RP = require("../../shared/numbers/recurringPlans");
  await expireStaleProposals(orgId);
  const [subs, proposals] = await Promise.all([
    query(
      `SELECT rs.id, ${require("../../shared/numbers/giftPerson").PERSON_ID("d")} AS donor_id, rs.amount, rs.interval, rs.status, rs.fund_id,
              rs.failure_count, rs.first_failed_at, rs.last_failed_at, rs.dunning_step,
              rs.paused_at, rs.resume_at, rs.canceled_at, rs.recovered_at,
              rs.created_at, rs.current_period_end, rs.stripe_subscription_id, rs.card_brand, rs.card_last4,
              ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name, ${require("../../shared/numbers/giftPerson").PERSON_FIELD("d", "d.email")} AS donor_email, (d.deleted_at IS NOT NULL) AS in_trash, (d.erased_at IS NOT NULL) AS erased, d.auto_email_never, d.deceased, d.email_unreachable, d.is_sample,
              f.name AS fund_name,
              COALESCE(g.total, 0) AS total_given, COALESCE(g.cnt, 0)::int AS linked_gift_count
         FROM recurring_subscriptions rs
         JOIN donors d ON d.id = rs.donor_id AND d.org_id = rs.org_id AND ${RP.LISTED("rs", "d", { cardTable: true })}   -- HONEST-8 (5), FIX-151: the one rule
         LEFT JOIN fin_funds f ON f.id = rs.fund_id AND f.org_id = rs.org_id
         LEFT JOIN LATERAL (
           SELECT ${NUMBERS.money.MONEY_SUM("rg")} AS total, COUNT(*) FILTER (WHERE ${NUMBERS.money.GIFT("rg")}) AS cnt FROM gifts rg
            WHERE rg.org_id = rs.org_id AND rg.recurring_subscription_id = rs.id
         ) g ON true
        WHERE rs.org_id = ?
        ORDER BY (rs.status IN ('past_due','recovering')) DESC, rs.last_failed_at DESC NULLS LAST, rs.created_at DESC`,
      [orgId]),
    query(
      `SELECT p.id, p.donor_id, p.subscription_id, p.kind, p.proposed_amount, p.proposed_interval,
              p.proposed_fund_id, p.status, p.resend_count, p.expires_at, p.created_at, p.created_by_name,
              d.name AS donor_name, f.name AS fund_name
         FROM recurring_proposals p
         JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id
         LEFT JOIN fin_funds f ON f.id = p.proposed_fund_id AND f.org_id = p.org_id
        WHERE d.erased_at IS NULL AND p.org_id = ? AND p.status = 'pending'
        ORDER BY p.created_at DESC`,
      [orgId]),
  ]);
  const pendingBySub = {};
  for (const p of proposals) if (p.subscription_id) pendingBySub[p.subscription_id] = p;
  const CL = require("./cardLine");   // HONEST-4 item 4: the card, and who last updated it
  const cardUpd = await CL.latestUpdates(query, orgId, orgTime.orgTzSql("payment_recovery_events.org_id"));
  // FIX-151: what Cancel says beforehand for somebody in the Trash or erased: their own marks, then the two gates the send itself asks.
  const OR = require("../donors/offlineRoster"), TOLD = require("../core/planTold"), told = await TOLD.whoIsTold(orgId, subs.filter(s => s.status !== "canceled" && TOLD.offFile(s)), donorMailDecision);
  const stands = await require("./planWords").stands(orgId, subs.filter(s => ["paused", "canceled"].includes(s.status)).map(s => s.id));   // FIX-199: skipping, paused until, stopped by the donor
  const rows = subs.map(s => {
    const pending = pendingBySub[s.id] || null;
    // Display precedence: canceled > past due > paused > pending donor
    // action > active. A failing card outranks a pending proposal — the
    // at-risk queue is the point of the page.
    const displayStatus =
      s.status === "canceled" ? "canceled" : ["incomplete", "incomplete_expired"].includes(s.status) ? "declined"   // MONEY-3: the first card payment was declined
        : ["past_due", "recovering"].includes(s.status) ? "past_due"
        : s.status === "paused" ? "paused"
        : pending ? "pending"
        : "active";
    return {
      id: s.id, donorId: s.donor_id, donorName: s.donor_name, donorEmail: s.donor_email,
      amount: s.amount != null ? parseFloat(s.amount) : null, interval: s.interval || "month",
      status: s.status, displayStatus,
      fundId: s.fund_id || null, fundName: s.fund_name || null,
      nextChargeAt: s.current_period_end || null, startedAt: s.created_at,
      totalGiven: parseFloat(s.total_given) || 0, linkedGiftCount: s.linked_gift_count,
      failureCount: s.failure_count, lastFailedAt: s.last_failed_at, dunningStep: s.dunning_step,
      pausedAt: s.paused_at, resumeAt: s.resume_at, canceledAt: s.canceled_at, stands: (stands.get(s.id) || {}).words || null,
      pendingProposal: pending ? { id: pending.id, kind: pending.kind, expiresAt: pending.expires_at, resendCount: pending.resend_count } : null,
      cardLine: CL.cardLineOf(s, s.stripe_subscription_id ? cardUpd[s.stripe_subscription_id] : null), ...OR.trashNote(s.in_trash, s.donor_name, { canCharge: !["canceled", "cancelled"].includes(s.status), paused: s.status === "paused", erased: s.erased }),
      ...(TOLD.offFile(s) ? { canTell: told.has(s.id), deceased: s.deceased === true } : {}),
    };
  });
  const invitations = proposals.filter(p => !p.subscription_id).map(p => ({
    id: p.id, donorId: p.donor_id, donorName: p.donor_name, kind: p.kind,
    proposedAmount: p.proposed_amount != null ? parseFloat(p.proposed_amount) : null,
    proposedInterval: p.proposed_interval, fundName: p.fund_name || null,
    expiresAt: p.expires_at, resendCount: p.resend_count, createdAt: p.created_at,
    createdByName: p.created_by_name || null,
  }));
  // MONEY-4: every active plan, card and offline, with its Source.
  const today = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK
  const all = await require("../donors/offlineRoster").withOffline(query, orgId, today, rows);
  // HONEST-13 item 1: which of these rows the headline counts, from the headline's own source.
  const running = await RP.runningPlanIds(query, orgId, today);
  for (const r of all) r.counted = running.has(r.id);
  res.json({ subs: all, listSentence: RP.listSentence(all), listParts: RP.listParts(all), invitations });
}));

// The movement summary — current MRR plus the month-to-date waterfall over
// the append-only recurring_change_log. Involuntary (card failure) and
// voluntary (stopped on purpose, by the donor, by staff or in Stripe) churn are SEPARATE rows by design: one is a
// technical problem you can fix, the other a relationship problem you can't.
// HONEST-10 item 3: what "Change this month" counts, in one sentence (the card's "?").
const MON_W = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function waterfallSentence(monthStart) {
  const [, m, d] = String(monthStart || "").slice(0, 10).split("-").map(Number);
  const since = m ? `${MON_W[m - 1]} ${d}` : "the first of the month";
  return `Plans started (New), changed or stopped since ${since}, card and offline, each at its monthly amount. A plan started and stopped in the same month is in both New and Canceled. Canceled is every plan stopped on purpose, by the donor, by your staff or in Stripe. Plans of people since deleted are left out, as in the monthly total.`;
}
app.get("/recurring/movement", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  // ARCH-1: "this month" is the org's month and its first midnight, not the
  // database's date_trunc nor this process's local calendar.
  const tz = await orgTz(orgId);   // ORG_TZ_SEAM_OK
  const mo = orgTime.orgPeriodBounds(tz, "month", 0);
  const [changeRows, cohortRows] = await Promise.all([
    query(
      // HONEST-10 item 3 (fleet: "Recurring 'Change this month' shows New 4 +$70 and Canceled 4 -$70 while the four Dec 6
      // to 7 plans sum to $62 ... the page states no definition"). Card changes now read the person rule the MRR and the
      // offline half already read (households.PERSON), so a plan whose person was deleted moves neither, and the
      // waterfall carries its sentence.
      `SELECT l.kind, l.old_amount, l.new_amount, l.sub_interval, l.subscription_id, (d.deleted_at IS NOT NULL) AS in_trash FROM recurring_change_log l
         JOIN donors d ON d.id = l.donor_id AND d.org_id = l.org_id
        WHERE l.org_id = ? AND (${require("../../shared/numbers/households").PERSON("d")} OR (d.deleted_at IS NOT NULL AND l.kind IN ('canceled_voluntary','canceled_involuntary'))) AND ${orgTime.orgDayWindowSql("l.created_at", "?", "?", null)}`,
      [orgId, mo.start, tz.timezone]),
    // 12-month sustainer retention: every subscription whose 12-month mark
    // has passed — retained means it was still alive at that mark.
    query(
      `SELECT COUNT(*)::int AS cohort,
              COUNT(*) FILTER (WHERE canceled_at IS NULL OR canceled_at >= created_at + INTERVAL '12 months')::int AS retained
         FROM recurring_subscriptions
        WHERE org_id = ? AND created_at <= NOW() - INTERVAL '12 months' AND status NOT IN ('incomplete','incomplete_expired')`,
      [orgId]),
  ]);
  const buckets = {
    new: { count: 0, amount: 0 }, upgraded: { count: 0, amount: 0 }, downgraded: { count: 0, amount: 0 },
    paused: { count: 0, amount: 0 }, resumed: { count: 0, amount: 0 },
    involuntaryChurn: { count: 0, amount: 0 }, voluntaryChurn: { count: 0, amount: 0 },
  };
  // FIX-89 item 6: a plan canceled this month whose person is in the Trash is in no bucket (the monthly total never had it
  // either, HONEST-10). The card says how many that is, instead of a bare 0 over a list that has them.
  const trashed = new Set();
  for (const c of changeRows) {
    if (c.in_trash) { trashed.add(c.subscription_id); continue; }
    const oldEq = monthlyEq(c.old_amount, c.sub_interval);
    const newEq = monthlyEq(c.new_amount, c.sub_interval);
    if (c.kind === "created") { buckets.new.count++; buckets.new.amount += newEq; }
    else if (c.kind === "amount_up") { buckets.upgraded.count++; buckets.upgraded.amount += newEq - oldEq; }
    else if (c.kind === "amount_down") { buckets.downgraded.count++; buckets.downgraded.amount += oldEq - newEq; }
    else if (c.kind === "paused") { buckets.paused.count++; buckets.paused.amount += oldEq; }
    else if (c.kind === "resumed") { buckets.resumed.count++; buckets.resumed.amount += newEq; }
    else if (c.kind === "canceled_involuntary") { buckets.involuntaryChurn.count++; buckets.involuntaryChurn.amount += oldEq; }
    else if (c.kind === "canceled_voluntary") { buckets.voluntaryChurn.count++; buckets.voluntaryChurn.amount += oldEq; }
  }
  const offline = await require("./offlineMovement").addOffline(buckets, query, orgId, mo.start, tz.timezone);   // ATLAS-16 item 5: offline plans move it too
  const nTrash = trashed.size + offline.trash;
  const inTrash = { count: nTrash, sentence: nTrash ? `${nTrash} more ${nTrash === 1 ? "plan" : "plans"} canceled this month ${nTrash === 1 ? "belongs to somebody" : "belong to people"} in the Trash, so ${nTrash === 1 ? "it isn't" : "they aren't"} in this change.` : null };
  const round2 = n => Math.round(n * 100) / 100;
  for (const k of Object.keys(buckets)) buckets[k].amount = round2(buckets[k].amount);
  const net = round2(
    buckets.new.amount + buckets.upgraded.amount + buckets.resumed.amount
    - buckets.downgraded.amount - buckets.paused.amount
    - buckets.involuntaryChurn.amount - buckets.voluntaryChurn.amount);
  const cohort = cohortRows[0]?.cohort || 0;
  const retained = cohortRows[0]?.retained || 0;
  // (2026-09-11) The card that has not failed YET. Counted apart from at-risk
  // on purpose: at-risk is money already broken, expiring is money still
  // savable with one email, and merging them would bury the actionable half.
  const expSoon = await query(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(rs.amount), 0) AS mrr
       FROM recurring_subscriptions rs
      WHERE rs.org_id = ? AND ${require("../../shared/numbers/recurringPlans").FOR_SOMEBODY_ON_FILE("rs")} AND rs.status IN ('active','past_due','recovering')   -- FIX-151: the monthly total's own people
        AND card_exp_year IS NOT NULL AND card_exp_month IS NOT NULL
        AND make_date(card_exp_year, card_exp_month, 1)
            BETWEEN date_trunc('month', (now() AT TIME ZONE 'UTC')::date)::date
                AND (date_trunc('month', (now() AT TIME ZONE 'UTC')::date) + interval '1 month')::date`, [orgId]);

  // NUMBERS-13 item 2: the count and the month are the one headline (shared/numbers/recurringPlans.js), which
  // the tile, the Recurring dashboard and the Monthly givers report read too. MONEY-4's offline plans are in it.
  const head = await require("../../shared/numbers/recurringPlans").recurringHeadline(query, orgId, orgToday(tz));   // ORG_TZ_SEAM_OK
  res.json({
    mrr: head.monthlyCents / 100, mrrCard: head.cardMonthlyCents / 100, mrrOffline: head.offlineMonthlyCents / 100,
    offlineCount: head.offline, mrrWords: head.sentence, headline: head,
    healthyCount: head.charging,
    atRiskCount: head.pastDue,
    expiringCount: expSoon[0]?.n || 0,
    mrrExpiring: round2(parseFloat(expSoon[0]?.mrr) || 0),
    waterfall: { monthStart: mo.start, ...buckets, net, definition: waterfallSentence(mo.start), inTrash },
    // No cohort → null, never a fake 0% (the empty-state honesty rule).
    retention12: { rate: cohort ? round2((retained / cohort) * 100) : null, cohortSize: cohort, retained },
    // If the sector benchmark is cited anywhere, it is THIS, sourced:
    benchmark: { value: 71, source: "M+R Benchmarks 2026", label: "sustainer retention at 12 months" },
  });
}));

// The dashboard's exceptions payload — "who needs you today," counts + short
// lists only. Deliberately NOT the roster (the design rule: if the same
// table renders twice, the design is wrong).
app.get("/recurring/exceptions", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  await expireStaleProposals(orgId);
  const [failed, exhausted, proposals, activeSubs] = await Promise.all([
    query(
      `SELECT rs.id, rs.amount, rs.interval, rs.status, rs.last_failed_at, rs.first_failed_at,
              rs.dunning_step, rs.failure_count,
              ${require("../../shared/numbers/giftPerson").PERSON_ID("d", "rs.donor_id")} AS donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name
         FROM recurring_subscriptions rs
         JOIN donors d ON d.id = rs.donor_id AND d.org_id = rs.org_id AND d.deleted_at IS NULL
        WHERE rs.org_id = ? AND rs.status IN ('past_due','recovering')
        ORDER BY rs.last_failed_at DESC NULLS LAST`,
      [orgId]),
    // Dunning cadence exhausted and still unresolved — Stripe's own retries
    // are all that's left before customer.subscription.deleted (churn).
    query(
      `SELECT rs.id, rs.amount, rs.interval, rs.last_failed_at, ${require("../../shared/numbers/giftPerson").PERSON_ID("d", "rs.donor_id")} AS donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name
         FROM recurring_subscriptions rs
         JOIN donors d ON d.id = rs.donor_id AND d.org_id = rs.org_id AND d.deleted_at IS NULL
        WHERE rs.org_id = ? AND rs.status = 'recovering' AND rs.next_dunning_at IS NULL
        ORDER BY rs.last_failed_at ASC NULLS LAST`,
      [orgId]),
    query(
      `SELECT p.id, p.kind, p.expires_at, p.resend_count, p.donor_id, p.subscription_id, d.name AS donor_name
         FROM recurring_proposals p
         JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id
        WHERE p.org_id = ? AND p.status = 'pending'
        ORDER BY p.expires_at ASC`,
      [orgId]),
    query(
      `SELECT rs.id, rs.amount, rs.interval, rs.created_at, ${require("../../shared/numbers/giftPerson").PERSON_ID("d", "rs.donor_id")} AS donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name
         FROM recurring_subscriptions rs
         JOIN donors d ON d.id = rs.donor_id AND d.org_id = rs.org_id AND d.deleted_at IS NULL
        WHERE rs.org_id = ? AND rs.status IN ('active','recovered')`,
      [orgId]),
  ]);
  // Sustainer anniversaries worth a note: an active subscription whose start
  // date's month/day lands inside the next 14 days, at least a year in.
  // HARDEN-1: read in the org's civil days. It built local-midnight Dates in
  // the server's zone and printed them with toISOString(), the day before
  // anywhere east of UTC. A Feb 29 start falls on Mar 1 in a common year, as before.
  const tzAnniv = await orgTz(orgId);   // ORG_TZ_SEAM_OK
  const today = orgToday(tzAnniv);
  const annivIn = (y, mmdd) => orgTime.parseCivil(`${y}-${mmdd}`) && (mmdd !== "02-29" || (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0))) ? `${y}-${mmdd}` : `${y}-03-01`;
  const anniversaries = [];
  for (const s of activeSubs) {
    const start = s.created_at ? new Date(s.created_at) : null;
    if (!start || Number.isNaN(start.getTime())) continue;
    const startDay = orgToday(tzAnniv, start);
    const ty = Number(today.slice(0, 4));
    let anniv = annivIn(ty, startDay.slice(5, 10));
    if (anniv < today) anniv = annivIn(ty + 1, startDay.slice(5, 10));
    const years = Number(anniv.slice(0, 4)) - Number(startDay.slice(0, 4));
    const daysOut = orgTime.daysBetween(today, anniv);
    if (years >= 1 && daysOut <= 14) {
      anniversaries.push({
        subId: s.id, donorId: s.donor_id, donorName: s.donor_name,
        amount: s.amount != null ? parseFloat(s.amount) : null, interval: s.interval || "month",
        years, date: anniv, daysOut,
      });
    }
  }
  anniversaries.sort((a, b) => a.daysOut - b.daysOut);
  const mapSub = s => ({
    subId: s.id, donorId: s.donor_id, donorName: s.donor_name,
    amount: s.amount != null ? parseFloat(s.amount) : null, interval: s.interval || "month",
    lastFailedAt: s.last_failed_at || null,
    // HOME-CALM — a subscription that has failed ONCE has a first_failed_at
    // and no last_failed_at, and Home's stopped-card row needs a date it can
    // stand behind. Without this it had none, and "Today" is not a safe guess
    // for a card that stopped in July.
    firstFailedAt: s.first_failed_at || null,
    dunningStep: s.dunning_step, failureCount: s.failure_count,
  });
  // BUILD-83 Part 5.2 — the file's own stopped monthly donors are an exception
  // too. Without them the tab could say "nothing needs you" while 160 people
  // Steward had already detected had stopped giving.
  const stoppedCutoff = orgTime.addDays(orgToday(await orgTz(orgId)), -60);   // ORG_TZ_SEAM_OK — same window as sustainerFileFacts
  const stoppedFile = await query(
    `SELECT id, name, imported_sustainer_amount AS amount, imported_sustainer_last_gift AS last_gift, email
       FROM donors
      WHERE org_id=? AND deleted_at IS NULL AND erased_at IS NULL AND imported_sustainer IS TRUE
        AND (COALESCE(tags::text,'') LIKE '%card-failed%' OR COALESCE(tags::text,'') LIKE '%stale-frequency%'
             OR (imported_sustainer_last_gift IS NOT NULL AND imported_sustainer_last_gift < ?))
      ORDER BY imported_sustainer_amount DESC NULLS LAST LIMIT 500`, [orgId, stoppedCutoff]);
  const offlineLate = await require("../donors/offlineRoster").offlinePastDue(query, orgId, today);   // HONEST-8 item 3
  res.json({
    counts: {
      failedCards: failed.length, aboutToLapse: exhausted.length,
      pendingProposals: proposals.length, anniversaries: anniversaries.length,
      stoppedFromFile: stoppedFile.length, offlinePastDue: offlineLate.length,
    }, offlinePastDue: offlineLate.slice(0, 8),
    stoppedFromFileList: stoppedFile.slice(0, 8).map(r => ({
      id: r.id, donorId: r.id, donorName: r.name,
      detail: `${r.amount ? "$" + Number(r.amount).toLocaleString() + "/mo" : "monthly giving"}${r.last_gift ? " · nothing since " + r.last_gift : ""}${r.email ? "" : " · no email on file"}`,
    })),
    failedCards: failed.slice(0, 8).map(mapSub),
    aboutToLapse: exhausted.slice(0, 8).map(mapSub),
    pendingProposals: proposals.slice(0, 8).map(p => ({
      id: p.id, kind: p.kind, donorId: p.donor_id, donorName: p.donor_name,
      subscriptionId: p.subscription_id, expiresAt: p.expires_at, resendCount: p.resend_count,
    })),
    anniversaries: anniversaries.slice(0, 8),
  });
}));

// ── BUILD-77 Part 5 — the unlinked sustainer list + the reconnect send ─────
// Imported sustainers: history here, no payment authorization (nobody can
// import a live card). The list tells the true sentence and routes the
// stopped ones out of "lapsed" into their own recovery language; the
// recovery stats come from real reconnect_sends rows.
app.get("/recurring/unlinked", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const today = orgToday(await orgTz(orgId));                 // ORG_TZ_SEAM_OK
  const stopCutoff = orgTime.addDays(today, -60);
  const rows = await query(
    `SELECT d.id, d.name, d.email,
            d.imported_sustainer_amount::float AS amount,
            d.imported_sustainer_last_gift AS last_gift,
            (SELECT MIN(g.date) FROM gifts g WHERE g.donor_id=d.id AND g.org_id=d.org_id AND ${require("../../shared/numbers/money").GIFT("g")}) AS first_gift,
            (SELECT COUNT(*)::int FROM gifts g WHERE g.donor_id=d.id AND g.org_id=d.org_id AND ${require("../../shared/numbers/money").GIFT("g")}) AS gift_count,
            rc.sent_at, rc.reconnected_at
       FROM donors d
       LEFT JOIN reconnect_sends rc ON rc.org_id=d.org_id AND rc.donor_id=d.id
      WHERE d.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.imported_sustainer IS TRUE
      ORDER BY (d.imported_sustainer_last_gift < ?) DESC, d.imported_sustainer_amount DESC NULLS LAST`,
    [orgId, stopCutoff]);
  const monthsBetween = (a, b) => {
    const ca = orgTime.parseCivil(String(a).slice(0, 10)), cb = orgTime.parseCivil(String(b).slice(0, 10));
    if (!ca || !cb) return null;
    return Math.max(1, (cb.y - ca.y) * 12 + (cb.m - ca.m));
  };
  const monthName = d => { const c = orgTime.parseCivil(String(d).slice(0, 10)); return c ? orgTime.formatCivil(`${c.y}-${String(c.m).padStart(2, "0")}-01`).replace(/ \d+,?/, "").split(" ")[0] : ""; };
  const list = rows.map(r => {
    const lastGift = r.last_gift ? String(r.last_gift).slice(0, 10) : null;
    const stopped = lastGift ? lastGift < stopCutoff : false;
    const months = r.first_gift && lastGift ? monthsBetween(r.first_gift, lastGift) : null;
    const amtStr = r.amount != null ? "$" + Number(r.amount).toLocaleString("en-US", { maximumFractionDigits: 0 }) : "their monthly gift";
    // Their own story — never "lapsed" (they didn't choose to leave; their
    // card expired). "Gave $25 a month for 26 months. Nothing since June."
    const reason = stopped
      ? `Gave ${amtStr} a month${months ? ` for ${months} months` : ""}. Nothing since ${lastGift ? monthName(lastGift) : "their last gift"}.`
      : `Giving ${amtStr} a month${months ? ` for ${months} months` : ""}, reconnect before their card would renew.`;
    return {
      donorId: r.id, donorName: r.name, email: r.email || null,
      amount: r.amount != null ? Math.round(r.amount * 100) / 100 : null,
      lastGift, stopped, reason,
      sentAt: r.sent_at || null, reconnectedAt: r.reconnected_at || null,
    };
  });
  const [active] = await query(
    `SELECT COUNT(*)::int n FROM recurring_subscriptions WHERE org_id=? AND status IN ('active','recovered')`, [orgId]);
  const [stats] = await query(
    `SELECT COUNT(*)::int sent,
            COUNT(*) FILTER (WHERE reconnected_at IS NOT NULL)::int reconnected,
            COALESCE(SUM(reconnected_amount) FILTER (WHERE reconnected_at IS NOT NULL),0)::float monthly_back
       FROM reconnect_sends WHERE org_id=?`, [orgId]);
  const facts = await sustainerFileFacts(orgId);
  res.json({
    counts: {
      activeLinked: active.n,
      stopped: facts.stopped,          // BUILD-83 Part 5.1 — the ONE definition
      unlinked: list.filter(u => !u.reconnectedAt).length,
      fromFile: facts.fromFile,
      givingFromFile: facts.giving,
      stoppedFromFile: facts.stopped,
      connectedFromFile: facts.connected,
    },
    stats: { sent: stats.sent, reconnected: stats.reconnected, monthlyBack: Math.round(stats.monthly_back * 100) / 100 },
    // BUILD-96 Part 4 — WHO RETRIES THE CARD. An org taking its monthly gifts
    // through a provider that runs its own dunning must not ALSO be offered
    // Steward's reconnect link: two emails four days apart about the same
    // card, from two systems, is worse than either alone. The screen turns the
    // engine off and says whose job it is.
    dunning: await dunningOwner(orgId),
    list,
  });
}));

// The one place that answers "does Steward retry this org's cards, or does
// somebody else?" Read by the Recurring screen and by the send route, so the
// sentence on screen and the refusal behind the button cannot disagree.
async function dunningOwner(orgId) {
  const { PROVIDERS } = await import("../../shared/givingSources.js");
  const rows = await query(
    "SELECT provider FROM giving_sources WHERE org_id=? AND status <> 'disconnected'", [orgId]);
  for (const r of rows) {
    const p = PROVIDERS[r.provider];
    if (p && p.dunning === "provider") {
      return { engine: "provider", provider: p.key, providerLabel: p.label, sentence: p.dunningSentence };
    }
  }
  return { engine: "steward", provider: null, providerLabel: null, sentence: null };
}

// SENDS-2 · one reconnect note and its send plan kind: server/give/reconnectNote.js.
const RECON = require("./reconnectNote").mount({ query, run, actor, newId, escapeHtml, publicAppUrl, signReconnectToken,
  brandEmailHeaderHtml, donorFromAddress, sendDonorLifecycleEmail, donorFacingOrgName, dunningOwner });

app.post("/recurring/unlinked/send-reconnect", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const ids = Array.isArray(req.body.donorIds) ? [...new Set(req.body.donorIds.map(String))] : [];
  if (!ids.length) return res.status(400).json({ error: "donorIds required" });
  // SENDS-2: one person, one press. More than one goes through a send plan
  // (POST /send-plans, kind "reconnect"), which shows every name first.
  if (ids.length > 1) return res.status(409).json(SEND_PLAN.PLAN_REQUIRED);

  // THE ENGINE IS OFF, NOT JUST HIDDEN. A button removed from a screen is a
  // button somebody reaches with a saved link, an old tab or a script. For an
  // org whose provider runs its own dunning, this refuses — which is what
  // makes "zero reconnect emails" a property of the product rather than of the
  // current markup.
  const own = await dunningOwner(orgId);
  if (own.engine === "provider") {
    return res.status(409).json({
      error: "dunning_belongs_to_provider",
      provider: own.provider,
      message: own.sentence,
    });
  }
  const [d] = (await query(RECON.WHO, [orgId, ids])).filter(x => x.email);
  const { org, dfName } = await RECON.orgOf(orgId);
  const r = d ? await RECON.sendOne(req, org, dfName, d) : { ok: false };
  if (r.refused) return res.status(409).json({ error: "mail_refused", reason: r.refused.reason, message: r.refused.sentence });   // FIX-159
  res.json({ sent: r.ok ? 1 : 0, requested: d ? 1 : 0 });
}));

// ── Staff-direct actions: pause · resume · cancel · fund designation ───────
// Pause/resume/fund are ordinary gated writes. CANCEL is deliberately NOT
// checkWriteAccess-gated (same reasoning as the DELETE convention): a donor
// asking to stop must never be blocked by the org's own billing state, and
// cancel can never take more money.

// FIX-199: each asks planChanges.js, which holds the one lock, reads the plan again, asks Stripe and saves. `seen` is the
// plan as her page showed it: when somebody changed it meanwhile, nothing she pressed is done and she is told who and what.
const staffSays = {
  pause: (org, amt, t) => ["Your recurring gift is paused", `${org} has paused your ${amt} recurring gift${t.data.resumeOn ? `; it will resume automatically on ${t.data.resumeOn}` : ""}. No charges will occur while it's paused.`],
  resume: (org, amt) => ["Your recurring gift has resumed", `${org} has resumed your ${amt} recurring gift. Your next charge will occur on the normal schedule.`],
  stop: (org, amt) => ["Your recurring gift is canceled", `${org} has canceled your ${amt} recurring gift. You won't be charged again. Thank you for everything you've given.`],
};
const planAmount = s => `$${Number(s.amount).toLocaleString()}/${s.interval || "month"}`;
PLANS.door("staff", async t => {
  const org = await staffRecurringOrg(t.orgId), [sub] = await query(STAFF_SUB, [t.plan.id, t.orgId]);
  const TOLD = require("../core/planTold");
  if (!sub || (t.action === "stop" && TOLD.offFile(sub) && !TOLD.mayTell(sub))) return false;   // FIX-151: as the confirm said
  return sendRecurringDonorEmail(org, { id: sub.donor_id, email: sub.donor_email, name: sub.donor_name }, ...staffSays[t.action](displayNameCase(org.name), planAmount(t.plan), t));
});
async function staffChange(req, res, sub, want) {
  const r = await PLANS.change({ id: sub.id, orgId: req.user.orgId }, { door: "staff", seen: PLANS.seenIn(req.body, sub), ...want }, { kind: "staff", id: req.user.userId, name: await staffActorName(req) });
  if (!r.ok) return res.status(r.status).json({ error: r.error, message: r.message });
  res.json({ ok: true, status: r.plan.status, ...(want.action === "pause" ? { resumeAt: want.resumeAt ? want.resumeAt.toISOString() : null } : {}), ...(r.already ? { already: true } : { donorNotified: r.told }) });
}

app.post("/recurring/subs/:subId/pause", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const sub = await staffOwnedSub(req, res);
  if (!sub) return;
  let resumeAt = null;
  if (req.body?.resumeAt) {
    resumeAt = orgTime.chosenDayInstant(req.body.resumeAt, await orgTz(req.user.orgId));   // ORG_TZ_SEAM_OK
    if (!resumeAt || Number.isNaN(resumeAt.getTime()) || resumeAt <= new Date()) {
      return res.status(400).json({ error: "bad_resume_date", message: "Resume date must be in the future." });
    }
  }
  // FIX-184: said to people (the email, the timeline), so in words from here on.
  const resumeOn = resumeAt ? (await import("../../shared/displayDate.js")).displayDate(orgTime.orgDayOf(resumeAt, await orgTz(req.user.orgId))) : null;   // ORG_TZ_SEAM_OK
  await staffChange(req, res, sub, { action: "pause", resumeAt, from: PLANS.RUNNING, cannot: { error: "not_pausable", message: "Only an active subscription can be paused." },
    data: { resumeOn }, note: r => `Paused their ${planAmount(r)} recurring gift${resumeOn ? ` until ${resumeOn}` : ""}` });
}));

app.post("/recurring/subs/:subId/resume", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const sub = await staffOwnedSub(req, res);
  if (sub) await staffChange(req, res, sub, { action: "resume", from: ["paused"], cannot: { error: "not_paused", message: "Only a paused subscription can be resumed." }, note: r => `Resumed their ${planAmount(r)} recurring gift` });
}));

app.post("/recurring/subs/:subId/cancel", requireAuth, wrap(async (req, res) => {
  const sub = await staffOwnedSub(req, res);
  if (sub) await staffChange(req, res, sub, { action: "stop", from: [...PLANS.RUNNING, ...PLANS.LATE, "paused"], cannot: { error: "not_cancelable", message: "This gift can't be canceled in its current state." },
    note: r => `Canceled their ${planAmount(r)} recurring gift${sub.erased ? " after they were erased" : sub.in_trash ? " while they were in the Trash" : sub.deceased ? " after they died" : ""}` });   // FIX-271: nobody recorded that the donor asked
}));

app.put("/recurring/subs/:subId/fund", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const sub = await staffOwnedSub(req, res);
  if (!sub) return;
  if (sub.status === "canceled") return res.status(409).json({ error: "canceled" });
  const orgId = req.user.orgId;
  let fundId = await require("../core/keptFund").keptFund(query, orgId, req.body?.fundId || null);   // FIX-170
  let fundName = null, fundPublic = null;
  if (fundId) {
    const f = await query("SELECT id, name, public_name FROM fin_funds WHERE id=? AND org_id=?", [fundId, orgId]);
    if (!f.length) return res.status(404).json({ error: "fund_not_found" });
    fundName = f[0].name;
    fundPublic = require("./checkoutName").fundLabel(f[0]);
  }
  const org = await staffRecurringOrg(orgId);
  const orgPublic = await donorFacingOrgName(orgId, org.name);   // POLISH-9: the donor's words
  const actorName = await staffActorName(req);
  await run("UPDATE recurring_subscriptions SET fund_id=?, updated_at=NOW() WHERE id=?", [fundId, sub.id]);
  await logRecurringChange(orgId, sub.id, sub.donor_id, "fund_changed",
    { oldAmount: parseFloat(sub.amount) || null, newAmount: parseFloat(sub.amount) || null, interval: sub.interval, actor: "staff", actorName });
  await noteRecurringAction(orgId, sub.donor_id,
    fundId ? `Changed their recurring gift's designation to ${fundName}` : "Cleared their recurring gift's fund designation", actorName);
  const donorNotified = await sendRecurringDonorEmail(org, { id: sub.donor_id, email: sub.donor_email, name: sub.donor_name },
    "Your recurring gift's designation changed",
    require("./fundChanged").fundChangedWords({ amount: sub.amount, interval: sub.interval, org: orgPublic, fundId, fundPublic }));
  res.json({ ok: true, fundId, fundName, donorNotified });
}));

// ── Proposals: the invitation path for anything that can move money ────────
// FIX-290: may this person be asked? Read when they are picked, before anybody types an amount.
app.get("/recurring/proposals/check", requireAuth, wrap(async (req, res) => {
  if (!PROPOSAL_KIND_LABELS[req.query.kind]) return res.status(400).json({ error: "bad_kind" });
  const refused = await require("./proposalAsk").whenPicked(query, req.user.orgId, req.query);
  return refused === undefined ? res.status(404).json({ error: "donor_not_found" }) : res.json({ refused });
}));

app.post("/recurring/proposals", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const { donorId, kind } = req.body || {};
  if (!PROPOSAL_KIND_LABELS[kind]) return res.status(400).json({ error: "bad_kind" });
  const donorRows = await query(
    "SELECT id, name, email FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL", [donorId, orgId]);
  if (!donorRows.length) return res.status(404).json({ error: "donor_not_found" });
  const donor = donorRows[0];
  if (!donor.email) return res.status(400).json({ error: "donor_has_no_email", message: "This donor has no email on file, a proposal is completed by the donor from an email." });

  let sub = null;
  if (kind !== "create") {
    const subRows = await query(
      "SELECT * FROM recurring_subscriptions WHERE id=? AND org_id=? AND donor_id=?",
      [req.body?.subId, orgId, donorId]);
    if (!subRows.length) return res.status(404).json({ error: "subscription_not_found" });
    sub = subRows[0];
    if (sub.status === "canceled") return res.status(409).json({ error: "canceled" });
    if (["amount", "frequency"].includes(kind) && (sub.membership_level_id || await require("../donors/planLines").term().named(orgId, sub.id)))   // FIX-199
      return res.status(409).json({ error: "membership_plan", message: PLANS.MEMBERSHIP_PRICE });
  }

  const psRows = await query("SELECT min_recurring_cents FROM portal_settings WHERE org_id=?", [orgId]).catch(() => []);
  const minCents = Number(psRows[0]?.min_recurring_cents) || 500;
  let proposedAmount = null, proposedInterval = null, proposedFundId = null;
  if (kind === "create" || kind === "amount") {
    const cents = Number(req.body?.amountCents);
    if (!Number.isInteger(cents) || cents < minCents || cents > 10000000) {
      return res.status(400).json({ error: "bad_amount", message: `Amount must be at least $${(minCents / 100).toFixed(2)}.` });
    }
    proposedAmount = cents / 100;
  }
  if (kind === "create" || kind === "frequency") {
    proposedInterval = req.body?.interval;
    if (!["month", "year"].includes(proposedInterval)) return res.status(400).json({ error: "bad_interval" });
  }
  if (kind === "create" && req.body?.fundId) {
    const asked = await require("../core/keptFund").keptFund(query, orgId, req.body.fundId);   // FIX-170
    const f = await query("SELECT id FROM fin_funds WHERE id=? AND org_id=?", [asked, orgId]);
    if (!f.length) return res.status(404).json({ error: "fund_not_found" });
    proposedFundId = asked;
  }

  // FIX-159: a new gift, or one that takes more in a year, is an ask. Refused before anything is saved.
  const ask = proposalAsks({ kind, cents: proposedAmount == null ? null : toCents(proposedAmount), interval: proposedInterval, plan: planOf(sub) });
  const refused = ask && await askRefusal(query, orgId, "recurring_proposal", donor);
  if (refused) return res.status(409).json({ error: "mail_refused", reason: refused.reason, message: refused.sentence });

  // FIX-308: before the last offer is taken back, because its link is in the email that is going, or just went.
  const ONCE = require("../core/oneSend");
  const press = await ONCE.recordPress({ orgId, to: donor.email, what: "Recurring gift proposal", by: actor(req),
    about: ["offer", donorId, kind, sub?.id || "", proposedAmount ?? "", proposedInterval || "", proposedFundId || ""].join(":") });
  try {
  // One pending proposal per (donor, kind, subscription) at a time — a second
  // identical ask supersedes the first (its token dies with it).
  await run(
    `UPDATE recurring_proposals SET status='canceled', updated_at=NOW()
      WHERE org_id=? AND donor_id=? AND kind=? AND COALESCE(subscription_id,'')=COALESCE(?,'') AND status='pending'`,
    [orgId, donorId, kind, sub?.id || null]).catch(() => {});

  const { token, hash } = mintProposalToken();
  const id = newId("rprop");
  const actorName = await staffActorName(req);
  const expiresAt = new Date(Date.now() + PROPOSAL_EXPIRY_DAYS * 86400000);
  await run(
    `INSERT INTO recurring_proposals (id, org_id, donor_id, subscription_id, kind, proposed_amount, proposed_interval, proposed_fund_id, token_hash, created_by, created_by_name, expires_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [id, orgId, donorId, sub?.id || null, kind, proposedAmount, proposedInterval, proposedFundId, hash, req.user.userId, actorName, expiresAt.toISOString()]);

  const org = await staffRecurringOrg(orgId);
  const orgName = displayNameCase(org.name);
  const url = `${publicAppUrl()}/recurring/proposal?token=${token}`;
  const detail =
    kind === "create" ? `a ${proposedInterval === "year" ? "yearly" : "monthly"} gift of $${proposedAmount.toLocaleString()}`
      : kind === "amount" ? `changing your recurring gift to $${proposedAmount.toLocaleString()}/${sub.interval || "month"}`
      : kind === "frequency" ? `changing your recurring gift to repeat ${proposedInterval === "year" ? "yearly" : "monthly"}`
      : "updating the card on your recurring gift";
  // W-5: sendRecurringDonorEmail appends "— <org>" to every subject; naming
  // the org here too doubled it ("A request from X — X").
  const proposalDelivered = await sendRecurringDonorEmail(org, donor, "A request about your recurring gift",
    `${actorName} at ${orgName} has proposed ${detail}. Nothing changes unless you complete it, the link below expires in ${PROPOSAL_EXPIRY_DAYS} days.`,
    { actionUrl: url, actionLabel: "Review and complete", ask, press });
  // W-4 log honesty: the timeline note claims a send only when one happened.
  await noteRecurringAction(orgId, donorId,
    proposalDelivered
      ? `Sent a recurring-gift proposal (${PROPOSAL_KIND_LABELS[kind]})`
      : `Created a recurring-gift proposal (${PROPOSAL_KIND_LABELS[kind]}): email delivery FAILED; resend it from the roster`,
    actorName);
  res.status(201).json({
    id, donorId, kind, subscriptionId: sub?.id || null,
    proposedAmount, proposedInterval, proposedFundId,
    status: "pending", expiresAt: expiresAt.toISOString(), resendCount: 0,
    // FIX-15 Part 3: the screen says "sent" only when it was.
    delivered: !!proposalDelivered,
  });
  } finally { await ONCE.letGo(press); }
}));

app.post("/recurring/proposals/:id/resend", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  await expireStaleProposals(orgId);
  const rows = await query(
    `SELECT p.*, d.name AS donor_name, d.email AS donor_email, d.deleted_at AS donor_deleted_at,
            rs.amount AS sub_amount, rs.interval AS sub_interval, rs.status AS sub_status
       FROM recurring_proposals p JOIN donors d ON d.id=p.donor_id AND d.org_id=p.org_id
       LEFT JOIN recurring_subscriptions rs ON rs.id=p.subscription_id AND rs.org_id=p.org_id
      WHERE p.id=? AND p.org_id=? AND d.erased_at IS NULL`, [req.params.id, orgId]);
  if (!rows.length) return res.status(404).json({ error: "not_found" });
  const p = rows[0];
  if (p.status !== "pending") return res.status(409).json({ error: "not_pending" });
  const ALREADY = { error: "already_resent", message: "A proposal can be resent once. Create a fresh proposal instead." };
  if (p.resend_count >= 1) return res.status(409).json(ALREADY);
  // FIX-159: asked again now, because the mark can arrive after the first one went. Nobody's marks are read in the Trash.
  if (p.donor_deleted_at) return res.status(409).json({ error: "in_trash", message: `${p.donor_name || "This person"} is in the Trash, so Steward didn't send this.` });
  const ask = proposalAsks({ kind: p.kind, cents: p.proposed_amount == null ? null : toCents(p.proposed_amount), interval: p.proposed_interval,
    plan: p.sub_status ? planOf({ amount: p.sub_amount, interval: p.sub_interval, status: p.sub_status }) : null });
  const refused = ask && await askRefusal(query, orgId, "recurring_proposal", { id: p.donor_id, name: p.donor_name, email: p.donor_email });
  if (refused) return res.status(409).json({ error: "mail_refused", reason: refused.reason, message: refused.sentence });
  const { token, hash } = mintProposalToken();
  const expiresAt = new Date(Date.now() + PROPOSAL_EXPIRY_DAYS * 86400000);
  // FIX-308: the one resend is taken and its link saved in one write, so a press that comes second changes nothing, and the link in
  // the email that goes is the one that works.
  const took = await run(
    `UPDATE recurring_proposals SET token_hash=?, resend_count=1, resent_at=NOW(), expires_at=?, updated_at=NOW()
      WHERE id=? AND org_id=? AND resend_count=0 AND status='pending'`,
    [hash, expiresAt.toISOString(), p.id, orgId]);
  if (!took.changes) {
    const [now] = await query(`SELECT status FROM recurring_proposals WHERE id=? AND org_id=?`, [p.id, orgId]);
    return res.status(409).json(now && now.status === "pending" ? ALREADY : { error: "not_pending" });
  }
  const org = await staffRecurringOrg(orgId);
  const url = `${publicAppUrl()}/recurring/proposal?token=${token}`;
  const told = {};
  const delivered = await sendRecurringDonorEmail(org, { id: p.donor_id, email: p.donor_email, name: p.donor_name },
    `A reminder from ${displayNameCase(org.name)}`,
    `A reminder about the proposed change to your recurring giving (${PROPOSAL_KIND_LABELS[p.kind]}). Nothing changes unless you complete it, the link below expires in ${PROPOSAL_EXPIRY_DAYS} days.`,
    { actionUrl: url, actionLabel: "Review and complete", told, ask });
  // FIX-15 Part 3: a resend the provider refused does not spend the one
  // allowed resend, and the screen is told it did not go.
  if (!delivered) {
    // FIX-308: it didn't go, so the link in the first email works again. If it may have gone, the new link stays.
    const gone = told.error && require("../core/whyNotSent").mayHaveGone(told.error);
    if (gone) await run(`UPDATE recurring_proposals SET resend_count=0, updated_at=NOW() WHERE id=? AND token_hash=?`, [p.id, hash]);
    else await run(`UPDATE recurring_proposals SET resend_count=0, token_hash=?, expires_at=?, resent_at=?, updated_at=NOW() WHERE id=? AND token_hash=?`,
      [p.token_hash, p.expires_at, p.resent_at, p.id, hash]);
    return res.status(502).json({ error: "not_delivered", message: require("../core/whyNotSent").notSentSentence("The reminder", told) });
  }
  res.json({ ok: true, resendCount: 1, expiresAt: expiresAt.toISOString() });
}));

// ── The donor-facing completion pages (public, tokenized, org-branded) ─────
function proposalPageHtml({ orgName, title, bodyHtml, button = null, formAction = null, token = null }) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escHtmlWf(title)}, ${escHtmlWf(orgName)}</title></head>
<body style="margin:0;background:#f0ede6;font-family:Georgia,'Times New Roman',serif;color:#0f1a12;">
  <div style="max-width:520px;margin:48px auto;padding:0 20px;">
    <div style="background:#ffffff;border:1px solid #ddd7cb;border-radius:14px;padding:36px 32px;">
      <p style="margin:0 0 4px;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:#6b6560;">${escHtmlWf(orgName)}</p>
      <h1 style="margin:0 0 18px;font-size:26px;font-weight:400;">${escHtmlWf(title)}</h1>
      ${bodyHtml}
      ${button && formAction ? `
      <form method="POST" action="${formAction}" style="margin:26px 0 0;">
        <input type="hidden" name="token" value="${escHtmlWf(token)}">
        <button type="submit" style="background:#c9a84c;color:#0f1a12;border:none;border-radius:10px;padding:13px 26px;font-size:15px;font-weight:bold;cursor:pointer;font-family:inherit;">${escHtmlWf(button)}</button>
      </form>` : ""}
      <p style="margin:26px 0 0;font-size:13px;color:#555;">Questions? Reply to the email that brought you here and ${escHtmlWf(orgName)} will help.</p>
    </div>
  </div>
</body></html>`;
}

async function loadLiveProposal(token) {
  if (!token || typeof token !== "string" || token.length > 200) return null;
  await expireStaleProposals(null);
  const rows = await query(
    `SELECT p.*, d.name AS donor_name, d.email AS donor_email,
            o.name AS org_name, o.org_slug, o.org_kind, o.stripe_account_id,
            ${require("../shared/publicFacts").DONOR_FUND_NAME("f")} AS fund_name   -- FIX-236: the donor reads this page
       FROM recurring_proposals p
       JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id
       JOIN orgs o ON o.id = p.org_id
       LEFT JOIN fin_funds f ON f.id = p.proposed_fund_id AND f.org_id = p.org_id
      WHERE p.token_hash = ? AND p.status = 'pending'`,
    [hashProposalToken(token)]);
  return rows[0] || null;
}

app.get("/recurring/proposal", donateLimiter, wrap(async (req, res) => {
  res.set("Content-Type", "text/html");
  const p = await loadLiveProposal(req.query.token);
  if (!p) {
    return res.status(400).send(proposalPageHtml({
      orgName: "Recurring giving", title: "This link is no longer active",
      bodyHtml: `<p>The proposal it pointed to has expired or was already completed. If you still want to make the change, ask the organization to send a fresh one.</p>`,
    }));
  }
  const orgName = await donorFacingOrgName(p.org_id, p.org_name).catch(() => displayNameCase(p.org_name));   // POLISH-9
  const firstName = require("../../shared/spokenName.cjs").spokenFirst(p.donor_name) || "there";
  let sub = null;
  if (p.subscription_id) {
    const subRows = await query("SELECT amount, interval FROM recurring_subscriptions WHERE id=?", [p.subscription_id]);
    sub = subRows[0] || null;
  }
  const cur = sub ? `$${Number(sub.amount).toLocaleString()}/${sub.interval || "month"}` : null;
  let bodyHtml, button;
  if (p.kind === "create") {
    bodyHtml = `<p>Hi ${escHtmlWf(firstName)} · ${escHtmlWf(orgName)} has invited you to start a recurring gift of
      <strong>$${Number(p.proposed_amount).toLocaleString()}/${p.proposed_interval === "year" ? "year" : "month"}</strong>${p.fund_name ? `, supporting <strong>${escHtmlWf(p.fund_name)}</strong>` : ""}.</p>
      <p style="font-size:14px;color:#555;">You'll enter payment details securely on Stripe, ${escHtmlWf(orgName)} never sees your card.</p>`;
    button = "Continue to Stripe";
  } else if (p.kind === "amount") {
    bodyHtml = `<p>Hi ${escHtmlWf(firstName)}, ${escHtmlWf(orgName)} has proposed changing your recurring gift
      from <strong>${escHtmlWf(cur || "its current amount")}</strong> to <strong>$${Number(p.proposed_amount).toLocaleString()}/${sub?.interval || "month"}</strong>.</p>
      <p style="font-size:14px;color:#555;">Nothing changes unless you confirm. The new amount takes effect on your next scheduled charge.</p>`;
    button = "Confirm the new amount";
  } else if (p.kind === "frequency") {
    bodyHtml = `<p>Hi ${escHtmlWf(firstName)} · ${escHtmlWf(orgName)} has proposed changing your recurring gift
      from <strong>${escHtmlWf(cur || "its current schedule")}</strong> to repeat <strong>${p.proposed_interval === "year" ? "yearly" : "monthly"}</strong>.</p>
      <p style="font-size:14px;color:#555;">Nothing changes unless you confirm.</p>`;
    button = "Confirm the new schedule";
  } else {
    bodyHtml = `<p>Hi ${escHtmlWf(firstName)} · ${escHtmlWf(orgName)} has asked you to update the card on your
      <strong>${escHtmlWf(cur || "recurring")}</strong> gift.</p>
      <p style="font-size:14px;color:#555;">You'll update it securely on Stripe, ${escHtmlWf(orgName)} never sees your card.</p>`;
    button = "Update my card on Stripe";
  }
  res.send(proposalPageHtml({
    orgName, title: PROPOSAL_KIND_LABELS[p.kind].replace(/^./, c => c.toUpperCase()),
    bodyHtml, button, formAction: "/recurring/proposal/confirm", token: req.query.token,
  }));
}));

app.post("/recurring/proposal/confirm", donateLimiter, express.urlencoded({ extended: false }), wrap(async (req, res) => {
  res.set("Content-Type", "text/html");
  const token = req.body?.token || req.query.token;
  const p = await loadLiveProposal(token);
  if (!p) {
    return res.status(400).send(proposalPageHtml({
      orgName: "Recurring giving", title: "This link is no longer active",
      bodyHtml: `<p>The proposal it pointed to has expired or was already completed. If you still want to make the change, ask the organization to send a fresh one.</p>`,
    }));
  }
  const orgName = await donorFacingOrgName(p.org_id, p.org_name).catch(() => displayNameCase(p.org_name));   // POLISH-9
  if (!stripe || !p.stripe_account_id) {
    return res.status(503).send(proposalPageHtml({ orgName, title: "Payments unavailable", bodyHtml: "<p>Payments aren't configured for this organization yet. Please try again later.</p>" }));
  }

  if (p.kind === "create") {
    if (require("../orgs/orgKind").isDemoOrg(p)) return res.status(400).send(proposalPageHtml({ orgName, title: "Nothing to pay here", bodyHtml: `<p>${require("./examplePage").EXAMPLE}</p>` }));   // FIX-254: a gift already running is not touched
    // The donor completes on Stripe Checkout; our own metadata carries the
    // proposal id so checkout.session.completed marks it completed and the
    // fund designation stamps the subscription row (BUILD-56 chain).
    const cents = toCents(p.proposed_amount);              // BUILD-73: the money seam
    const metadata = {
      donor_email: p.donor_email, org_id: p.org_id, proposal_id: p.id,
      frequency: p.proposed_interval === "year" ? "annual" : "monthly",
      ...(p.proposed_fund_id ? { fund_id: p.proposed_fund_id } : {}),
    };
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ["card"],
      mode: "subscription",
      customer_email: p.donor_email,
      line_items: [{
        price_data: {
          currency: "usd",
          product_data: { name: `${orgName} recurring gift` },
          unit_amount: cents,
          recurring: { interval: p.proposed_interval === "year" ? "year" : "month" },
        },
        quantity: 1,
      }],
      metadata,
      subscription_data: { metadata },
      success_url: `${publicAppUrl()}/give/${p.org_slug}?donated=true&r=1${require("./returnFacts").returnFacts(cents, metadata.frequency)}`,   // FIX-86 item 2
      cancel_url: `${publicAppUrl()}/give/${p.org_slug}`,
    }, { stripeAccount: p.stripe_account_id }).catch(unreached);
    if (session.unreached) return res.status(503).send(proposalPageHtml({ orgName, title: "Please try again in a minute", bodyHtml: `<p>${SR.UNREACHED}</p>` }));
    return res.redirect(303, session.url);
  }

  if (p.kind === "card_update") {
    const subRows = await query("SELECT * FROM recurring_subscriptions WHERE id=? AND org_id=?", [p.subscription_id, p.org_id]);
    const rs = subRows[0];
    if (!rs) return res.status(404).send(proposalPageHtml({ orgName, title: "Subscription not found", bodyHtml: "<p>This subscription no longer exists.</p>" }));
    if (rs.status === "canceled" || await CARD.endedThere(stripe, rs, p.stripe_account_id)) return res.status(409).send(proposalPageHtml({ orgName, title: "This gift has stopped", bodyHtml: `<p>${PLANS.STOPPED_CARD}</p>` }));
    const session = await stripe.checkout.sessions.create({
      mode: "setup",
      payment_method_types: ["card"],
      ...(rs.stripe_customer_id ? { customer: rs.stripe_customer_id } : {}),
      setup_intent_data: { metadata: { subscription_id: rs.stripe_subscription_id, org_id: p.org_id, proposal_id: p.id } },
      success_url: `${publicAppUrl()}/give/${p.org_slug}?${CARD.SAVED}`,
      cancel_url: `${publicAppUrl()}/give/${p.org_slug}`,
    }, { stripeAccount: p.stripe_account_id }).catch(unreached);
    if (session.unreached) return res.status(503).send(proposalPageHtml({ orgName, title: "Please try again in a minute", bodyHtml: `<p>${CARD_UNREACHED}</p>` }));
    return res.redirect(303, session.url);
  }

  // amount / frequency: planChanges.js asks Stripe first and saves only what Stripe did (FIX-199).
  const subRows = await query("SELECT * FROM recurring_subscriptions WHERE id=? AND org_id=?", [p.subscription_id, p.org_id]);
  const rs = subRows[0];
  if (!rs || !["active", "recovered", "paused", "past_due", "recovering"].includes(rs.status)) {
    return res.status(409).send(proposalPageHtml({ orgName, title: "This gift can't be changed right now", bodyHtml: "<p>The subscription is no longer in a state that can be changed. Ask the organization for help.</p>" }));
  }
  const newInterval = p.kind === "frequency" ? p.proposed_interval : (rs.interval === "year" ? "year" : "month");
  const newCents = p.kind === "amount" ? toCents(p.proposed_amount) : (storedCentsOr0(rs.amount));   // BUILD-73: the money seam
  const from = [...PLANS.RUNNING, ...PLANS.LATE, "paused"], CANT = "The subscription is no longer in a state that can be changed. Ask the organization for help.";
  const r = await PLANS.change({ id: rs.id, orgId: p.org_id }, {
    action: "amount", door: "proposal", cents: newCents, interval: p.kind === "frequency" ? newInterval : null, seen: rs, from, cannot: { error: "not_editable", message: CANT },
    note: was => p.kind === "amount"
      ? `Completed the proposed change: recurring gift is now $${(newCents / 100).toLocaleString()}/${newInterval} (was $${(parseFloat(was.amount) || 0).toLocaleString()})`
      : `Completed the proposed change: recurring gift now repeats ${newInterval === "year" ? "yearly" : "monthly"}`,
    lineBy: { id: "system:recurring-proposal", name: p.donor_name || "Donor" }, proposalId: p.id, data: { email: p.donor_email, name: p.donor_name, kind: p.kind },
  }, { kind: "donor", id: rs.donor_id, name: p.donor_name || "Donor" });
  if (!r.ok) return res.status(r.status).send(proposalPageHtml({ orgName, title: r.why === "wait" ? "We can't tell yet if that was saved" : "This gift can't be changed right now", bodyHtml: `<p>${escHtmlWf(r.message)}</p>` }));
  const newAmt = newCents / 100;
  res.send(proposalPageHtml({
    orgName, title: "Done: thank you",
    bodyHtml: p.kind === "amount"
      ? `<p>Your recurring gift is now <strong>$${newAmt.toLocaleString()}/${newInterval}</strong>. The new amount takes effect on your next scheduled charge.</p>`
      : `<p>Your recurring gift now repeats <strong>${newInterval === "year" ? "yearly" : "monthly"}</strong>.</p>`,
  }));
}));
PLANS.door("proposal", async t => {
  const org = await staffRecurringOrg(t.orgId), orgName = await donorFacingOrgName(t.orgId, org.name), { interval } = t.plan;
  return sendRecurringDonorEmail(org, { id: t.donorId, email: t.data.email, name: t.data.name }, "Your recurring gift changed",
    t.data.kind === "amount"
      ? `Your recurring gift to ${orgName} is now ${planAmount(t.plan)} (was $${(t.was.cents / 100).toLocaleString()}). The new amount takes effect on your next scheduled charge.`
      : `Your recurring gift to ${orgName} now repeats ${interval === "year" ? "yearly" : "monthly"}.`);
});

app.get("/recurring/health", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  // BUILD-54 §1 — four independent reads, one parallel batch.
  const [summaryRows, recoveryRateOut, recMonthRows, lostMonthRows] = await Promise.all([
    query(
      `SELECT
         COUNT(*) FILTER (WHERE status IN ('active','recovering'))::int AS active_count,
         COUNT(*) FILTER (WHERE status IN ('past_due','recovering'))::int AS at_risk_count,
         COALESCE(SUM(amount) FILTER (WHERE status IN ('past_due','recovering')), 0) AS mrr_at_risk
       FROM recurring_subscriptions WHERE org_id=?`,
      [orgId]),
    computeRecoveryRate(orgId),
    query(
      "SELECT COUNT(DISTINCT subscription_id)::int AS c FROM payment_recovery_events WHERE org_id=? AND type='payment_recovered' AND created_at >= ?",
      [orgId, monthStart.toISOString()]),
    query(
      "SELECT COUNT(DISTINCT subscription_id)::int AS c FROM payment_recovery_events WHERE org_id=? AND type='subscription_canceled' AND created_at >= ?",
      [orgId, monthStart.toISOString()]),
  ]);
  const s = summaryRows[0] || {};
  const recoveryRate = recoveryRateOut.rate;
  const recoveredThisMonth = recMonthRows[0]?.c || 0;
  const lostThisMonth = lostMonthRows[0]?.c || 0;

  // ── BUILD-83 Part 5.1 — THREE FACTS, NOT THREE BUCKETS. The tab read
  // "0 giving · 160 whose giving stopped · 600 not yet connected" for a file
  // whose own Recurring sheet says 440 are giving and Steward detected every
  // one of them. Giving and connected-to-a-payment-method-here are SEPARATE
  // axes: `fromFile` is what the org's own records say; `connected` is what
  // Stripe knows. Neither may stand in for the other.
  const facts = await sustainerFileFacts(orgId);

  // NAV-1 (found by the battery, not by this build) — THE SCREEN AND THE EMAIL
  // NOW READ THE SAME CLOCK. The sweep that sends the "your card expires soon"
  // notice picks its candidates in UTC (`notifyExpiringCards`, server.js:
  // today.getUTCFullYear()/getUTCMonth()); these two counts used Postgres's
  // CURRENT_DATE, which is the DATABASE SESSION's timezone. Wherever that is
  // not UTC — the scratch Postgres is America/New_York — the two disagree for
  // the last hours of every month: Steward emails donors about cards the staff
  // screen counts as zero. Prod's Postgres is UTC so nothing has gone wrong
  // there, which is exactly why only a non-UTC database could find it.
  // Whether the right basis is UTC or the ORG's own timezone (orgTime.js) is a
  // real question and a separate build's; agreeing with the email is not.
  // (2026-09-11) MONEY THAT HAS NOT FAILED YET IS STILL AT RISK, and it is the
  // half a staff member can still do something cheap about. `atRisk` counts
  // cards that already broke; `expiring` counts cards that are going to, this
  // month or next. They are deliberately separate numbers: collapsing them
  // would hide the one that is still preventable.
  const expRows = await query(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(amount), 0) AS mrr
       FROM recurring_subscriptions
      WHERE org_id = ? AND status IN ('active','past_due','recovering')
        AND card_exp_year IS NOT NULL AND card_exp_month IS NOT NULL
        AND make_date(card_exp_year, card_exp_month, 1)
            BETWEEN date_trunc('month', (now() AT TIME ZONE 'UTC')::date)::date
                AND (date_trunc('month', (now() AT TIME ZONE 'UTC')::date) + interval '1 month')::date`, [orgId]);

  res.json({
    activeCount: s.active_count || 0,
    atRiskCount: s.at_risk_count || 0,
    mrrAtRisk: parseFloat(s.mrr_at_risk) || 0,
    // cards expiring this month or next — preventable, not yet lost
    expiringCount: expRows[0]?.n || 0,
    mrrExpiring: parseFloat(expRows[0]?.mrr) || 0,
    recoveredThisMonth,
    lostThisMonth,
    recoveryRate,
    // the org's OWN file — three facts on one line, ONE definition
    fromFile: facts.fromFile,
    givingFromFile: facts.giving,
    stoppedFromFile: facts.stopped,
    connectedFromFile: facts.connected,
    // Part 5.4 — rows with no email are excluded from a reconnect send and said
    // so on screen, never silently dropped from the count.
    stoppedWithoutEmail: facts.stoppedWithoutEmail,
    // ── BUILD-86 — NAMES, not just a count ───────────────────────────────
    // Home's rule is that no row is a number without a name attached, and
    // "3 monthly gifts are failing" was exactly that. These are the same
    // subscriptions atRiskCount already counts, with the donor on them and a
    // cap, so Home can render a person to call instead of a figure to worry
    // about. Not a new metric: a count that finally says who.
    atRisk: await query(
      `SELECT rs.id, ${require("../../shared/numbers/giftPerson").PERSON_ID("d", "rs.donor_id")} AS donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name, d.kind, rs.amount, rs.interval,
              rs.status, rs.first_failed_at
         FROM recurring_subscriptions rs
         JOIN donors d ON d.id = rs.donor_id AND d.org_id = rs.org_id
        WHERE rs.org_id = ? AND d.deleted_at IS NULL
          AND rs.status IN ('past_due','recovering')
        ORDER BY rs.first_failed_at ASC NULLS LAST, rs.amount DESC
        LIMIT 6`, [orgId]),
  });
}));


// ═══════════════════════════════════════════════════════════════════════════
//  GIVE-2 §7 · FAILED-CARD RECOVERY, SHOWN
// ═══════════════════════════════════════════════════════════════════════════
//
// The engine has been running since BUILD-63 and the only place its work was
// visible was a recovery RATE — a percentage, with nothing behind it. A
// percentage is the one shape of number a fundraiser cannot act on and cannot
// check. So: three figures for the year, each one opening the rows it counted,
// each footing to the cent.
//
//   FAILED        monthly gifts whose card failed this year. One row per
//                 subscription, with the donor, the amount and the day it broke.
//   RECOVERED     how many of those came back. A subscription counts here on
//                 the strength of a `payment_recovered` event, which is written
//                 only when Stripe said the money moved.
//   DOLLARS       what those recoveries actually collected: every gift on a
//                 recovered subscription DATED ON OR AFTER the day it was
//                 recovered, this year. That is the money that would have
//                 stopped and did not, and the sentence on screen says exactly
//                 that — it is deliberately not "the monthly amount times the
//                 months left", which would be a forecast dressed as a figure.
app.get("/recurring/recovery", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  // The calendar year in the ORG'S own timezone, because "this year" on a
  // fundraising screen is the org's year and not the database session's.
  const yearStart = `${String(await orgToday(orgId)).slice(0, 4)}-01-01`;

  const [failedRows, recoveredRows] = await Promise.all([
    query(
      `SELECT DISTINCT ON (rs.id)
              rs.id, ${require("../../shared/numbers/giftPerson").PERSON_ID("d", "rs.donor_id")} AS donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name, rs.amount, rs.interval, rs.status,
              rs.first_failed_at, rs.last_failed_at, rs.failure_count
         FROM payment_recovery_events pre
         JOIN recurring_subscriptions rs
           ON rs.stripe_subscription_id = pre.subscription_id AND rs.org_id = pre.org_id
         JOIN donors d ON d.id = rs.donor_id AND d.org_id = rs.org_id AND d.deleted_at IS NULL
        WHERE pre.org_id = ? AND pre.type = 'payment_failed'
          AND ${orgTime.orgDayWindowSql("pre.created_at", orgTime.orgTzSql("pre.org_id"), "?", null)}
        ORDER BY rs.id, pre.created_at DESC`,
      [orgId, yearStart]),
    query(
      `SELECT DISTINCT ON (rs.id)
              rs.id, ${require("../../shared/numbers/giftPerson").PERSON_ID("d", "rs.donor_id")} AS donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name, rs.amount, rs.interval, rs.status,
              rs.recovered_at, pre.created_at AS recovered_event_at
         FROM payment_recovery_events pre
         JOIN recurring_subscriptions rs
           ON rs.stripe_subscription_id = pre.subscription_id AND rs.org_id = pre.org_id
         JOIN donors d ON d.id = rs.donor_id AND d.org_id = rs.org_id AND d.deleted_at IS NULL
        WHERE pre.org_id = ? AND pre.type = 'payment_recovered'
          AND ${orgTime.orgDayWindowSql("pre.created_at", orgTime.orgTzSql("pre.org_id"), "?", null)}
        ORDER BY rs.id, pre.created_at DESC`,
      [orgId, yearStart]),
  ]);

  // THE DOLLARS OPEN THEIR OWN ROWS, and the rows are GIFTS — the same rows
  // every other giving total in this product counts, so the figure foots
  // against Reports rather than standing beside it.
  const recoveredIds = recoveredRows.map(r => r.id);
  const giftRows = recoveredIds.length
    ? await query(
        `SELECT g.id, g.date, g.amount, g.cover_fee_amount, g.processor_fee_amount,
                g.processor_fee_source, ${require("../../shared/numbers/giftPerson").PERSON_ID("d", "g.donor_id")} AS donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name,
                g.recurring_subscription_id
           FROM gifts g
           JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
           JOIN recurring_subscriptions rs ON rs.id = g.recurring_subscription_id AND rs.org_id = g.org_id
          WHERE g.org_id = ? AND g.recurring_subscription_id = ANY(?)
            AND g.date >= ?
            AND g.date >= COALESCE(to_char(rs.recovered_at, 'YYYY-MM-DD'), ?)
          ORDER BY g.date DESC NULLS LAST, g.created_at DESC NULLS LAST, g.id DESC`,
        [orgId, recoveredIds, yearStart, yearStart])
    : [];

  const F = await footingMod();
  const gifts = giftRows.map(g => {
    const f = F.giftFooting({
      grossCents: storedCentsOr0(g.amount),
      feeCents: storedCentsOr0(g.processor_fee_amount),
      coveredCents: storedCentsOr0(g.cover_fee_amount),
      feeSource: g.processor_fee_source,
    });
    return { id: g.id, date: g.date, donorId: g.donor_id, donorName: g.donor_name,
             subscriptionId: g.recurring_subscription_id, ...f };
  });
  const dollarsCents = gifts.reduce((a, g) => a + g.grossCents, 0);

  // PARITY-4 Part 1 · cards the bank updated by itself this year: one source
  // (figureSources cards-auto-updated) for the count and the money a month.
  const FSrc = require("../figures");
  const auSince = { since: yearStart };
  const [auCount, auMonthly] = await Promise.all([
    FSrc.figureValue(orgId, { key: "cards-auto-updated", params: { ...auSince, measure: "count" } }),
    FSrc.figureValue(orgId, { key: "cards-auto-updated", params: auSince }),
  ]);

  // HONEST-4 follow-up: the bank line shows for any org with a card gift on Stripe, at nought too.
  const [cardPlans] = await query(`SELECT COUNT(*)::int AS n FROM recurring_subscriptions WHERE org_id=? AND status IN ('active','past_due','recovering','recovered')`, [orgId]);
  res.json({
    year: yearStart.slice(0, 4), cardPlans: (cardPlans && cardPlans.n) || 0,
    autoUpdated: {
      count: auCount.value || 0, monthly: auMonthly.value || 0, since: yearStart,
      definition: "Monthly gifts still giving whose card the bank replaced by itself this year, so it never failed. The money is what those gifts bring in each month.",
    },
    failed: {
      count: failedRows.length,
      definition: "Monthly gifts whose card failed at least once this year. One row per gift, however many times it retried.",
      rows: failedRows.map(r => ({
        subscriptionId: r.id, donorId: r.donor_id, donorName: r.donor_name,
        amount: parseFloat(r.amount) || 0, interval: r.interval, status: r.status,
        firstFailedAt: r.first_failed_at, lastFailedAt: r.last_failed_at,
        failureCount: r.failure_count || 0,
      })),
    },
    recovered: {
      count: recoveredRows.length,
      definition: "How many of those came back. A gift counts here only once Stripe confirmed the money moved, which is what the card-update emails are for.",
      rows: recoveredRows.map(r => ({
        subscriptionId: r.id, donorId: r.donor_id, donorName: r.donor_name,
        amount: parseFloat(r.amount) || 0, interval: r.interval, status: r.status,
        recoveredAt: r.recovered_at || r.recovered_event_at,
      })),
    },
    dollars: {
      cents: dollarsCents,
      definition: "Every gift on a recovered monthly donor's record from the day their card was fixed, this year. Money that would have stopped and did not. Not a forecast.",
      rows: gifts,
    },
  });
}));

// ═══════════════════════════════════════════════════════════════════════════
//  GIVE-2 §2 · WHAT WILL APPEAR ON THE FORM
// ═══════════════════════════════════════════════════════════════════════════
//
// A REPORT, NEVER A GATE. Checkout decides what to show from the connected
// account itself, which is the only way to be certain nothing is offered that
// the account cannot take. This route exists so an organisation can SEE that
// answer without opening its Stripe dashboard, and so the settings screen can
// say which wallet is missing and why.
//
// An unreachable Stripe fails HONEST rather than safe: it says it could not
// ask, and shows nothing, because an invented list is worse than no list.
app.get("/give-settings/payment-methods", requireAuth, wrap(async (req, res) => {
  const [org] = await query(
    `SELECT id, name, stripe_account_id, stripe_connected, cover_fees_enabled,
            fee_rate_card_pct, fee_rate_card_flat_cents,
            fee_rate_ach_pct, fee_rate_ach_flat_cents, fee_rate_ach_cap_cents
       FROM orgs WHERE id = ?`, [req.user.orgId]);
  const R = await ratesMod();
  const rates = R.orgRates(org || {});
  const base = {
    connected: !!(org && org.stripe_connected && org.stripe_account_id),
    coverFeesEnabled: !(org && org.cover_fees_enabled === false),
    rates: {
      card: { ...rates.card, sentence: R.rateSentence(rates.card) },
      ach: { ...rates.ach, sentence: R.rateSentence(rates.ach, { kind: "ach" }) },
    },
    // The one sentence a settings screen needs about the fee the donor is asked
    // to cover, and the one thing about it that is not obvious.
    coverFeeDefinition: `The box on the form adds the card rate (${R.rateSentence(rates.card)}), because a donor chooses how to pay on Stripe's own page after the amount is set. A donor who then pays by bank transfer has covered more than the processor took, never less.`,
    howToChange: "Apple Pay, Google Pay, Link, bank transfers and PayPal are switched on in your own Stripe dashboard, under Settings, Payment methods. Steward shows whatever your account accepts and never anything it does not.",
  };
  if (!base.connected || !stripe) {
    return res.json({ ...base, asked: false, methods: [],
      message: "Connect Stripe to see which payment methods your donors will be offered." });
  }
  try {
    const acct = await stripe.accounts.retrieve(org.stripe_account_id);
    const cap = acct?.capabilities || {};
    // Stripe's own capability names, turned into the words a donor sees. Only
    // what the ACCOUNT says is active is reported active: `pending` and
    // `inactive` both mean a donor will not see it yet, and saying otherwise
    // would be a claim about somebody else's onboarding.
    const methods = [
      { key: "card", label: "Card", active: cap.card_payments === "active",
        note: "Visa, Mastercard, American Express and Discover." },
      { key: "wallets", label: "Apple Pay and Google Pay", active: cap.card_payments === "active",
        note: "They ride on card payments, so they appear wherever cards do and on a device that has them set up." },
      { key: "link", label: "Link", active: cap.link_payments === "active" || cap.card_payments === "active",
        note: "Stripe's own one-tap checkout, for a donor who has used it anywhere before." },
      { key: "us_bank_account", label: "US bank account (ACH)", active: cap.us_bank_account_ach_payments === "active",
        note: `Cheaper than a card at ${R.rateSentence(rates.ach, { kind: "ach" })}, and it settles in a few business days rather than instantly.` },
      { key: "paypal", label: "PayPal", active: cap.paypal_payments === "active",
        note: "Appears when you have turned PayPal on in your own Stripe dashboard." },
    ];
    res.json({ ...base, asked: true, methods,
      // VENMO IS NOT ON THIS LIST and that is a fact rather than an omission.
      // Steward takes payments through Stripe Connect, Stripe does not offer
      // Venmo, and Steward's PayPal connection reads a statement rather than
      // taking a payment. Saying so is better than a row that never lights up.
      notOffered: [{ key: "venmo", label: "Venmo",
        why: "Steward takes payments on your own Stripe account, and Stripe does not offer Venmo. Steward's PayPal connection reads your PayPal giving into the CRM; it does not take payments." }],
      definition: "What a donor will be offered on your donation form. Stripe decides this from your own account, so this list is a report of your Stripe settings, not a Steward setting.",
    });
  } catch (e) {
    console.error("[give] could not read the connected account's capabilities:", e.message);
    res.json({ ...base, asked: false, methods: [],
      message: "Steward could not reach Stripe just now, so it cannot say which methods are on. Nothing on your form has changed." });
  }
}));

// ═══════════════════════════════════════════════════════════════════════════
//  GIVE-2 §8 · THE EMPLOYERS THIS ORGANISATION KNOWS MATCH
// ═══════════════════════════════════════════════════════════════════════════
//
// Typed by staff, with each company's OWN form link, and shown to a donor on
// the page their gift just landed on. No vendor and no contract: a small
// nonprofit's matching money comes from a handful of large local employers it
// already knows by name, and a donor who works at one needs the link.
app.get("/matching-employers", requireAuth, wrap(async (req, res) => {
  const rows = await query(
    `SELECT id, name, form_url, ratio, min_cents, max_cents, note, created_at
       FROM matching_employers WHERE org_id = ? ORDER BY lower(name) ASC`, [req.user.orgId]);
  const M = await employerMatchMod();
  res.json({
    employers: rows,
    lookupPartner: null,
    lookupEnabled: process.env[M.LOOKUP_FLAG_ENV] === "1",
    definition: "Employers you know match gifts, with their own form link. Shown to a donor after they give, and on their record when the employer they typed is one of these.",
  });
}));

app.post("/matching-employers", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const M = await employerMatchMod();
  const name = String(req.body?.name || "").trim().slice(0, 200);
  if (!name) return res.status(400).json({ error: "Name the employer." });
  const prog = M.normaliseProgramme({
    employerName: name, matches: true, ratio: req.body?.ratio,
    minCents: req.body?.minCents, maxCents: req.body?.maxCents,
    formUrl: req.body?.formUrl, note: req.body?.note,
  }, "org_list");
  // A FORM LINK THAT IS NOT https IS REFUSED RATHER THAN DROPPED. A donor is
  // about to be sent to it from a page their gift just landed on, and a row
  // that silently lost its link is a row that looks fine and does nothing.
  if (String(req.body?.formUrl || "").trim() && !prog.formUrl) {
    return res.status(400).json({ error: "A matching form link has to be a full https:// address with no username or password in it." });
  }
  const id = newId("me");
  const inserted = await query(
    `INSERT INTO matching_employers (id, org_id, name, form_url, ratio, min_cents, max_cents, note, created_by, created_by_name)
     VALUES (?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT (org_id, lower(name)) DO NOTHING RETURNING id`,
    [id, req.user.orgId, prog.employerName, prog.formUrl, prog.ratio, prog.minCents, prog.maxCents,
     prog.note, req.user.id, actor(req).name]);
  if (!inserted.length) return res.status(409).json({ error: `${prog.employerName} is already on your list.` });
  res.json({ id, employer: { id, name: prog.employerName, form_url: prog.formUrl, ratio: prog.ratio,
                             min_cents: prog.minCents, max_cents: prog.maxCents, note: prog.note } });
}));

app.delete("/matching-employers/:id", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const gone = await query(`DELETE FROM matching_employers WHERE id=? AND org_id=? RETURNING id`,
    [req.params.id, req.user.orgId]);
  if (!gone.length) return res.status(404).json({ error: "not_found" });
  res.json({ ok: true });
}));

// PUBLIC, because it is shown on the page a donor lands on after giving, and
// that page has no session. It discloses nothing private: the list is which
// large employers match gifts, which is each company's own published policy,
// and the link is the company's own form. No donor, no gift, no amount.
app.get("/org/:orgSlug/matching-employers", wrap(async (req, res) => {
  const M = await employerMatchMod();
  const [org] = await query("SELECT id FROM orgs WHERE org_slug = ?", [req.params.orgSlug]);
  if (!org) return res.status(404).json({ error: "not_found" });
  const rows = await query(
    `SELECT name, form_url, ratio, min_cents, max_cents, note
       FROM matching_employers WHERE org_id = ? ORDER BY lower(name) ASC LIMIT 100`, [org.id]);
  res.json({
    employers: rows,
    heading: M.MATCH_HEADING,
    cta: M.MATCH_CTA,
    unknown: M.MATCH_UNKNOWN,
  });
}));

// Everyday staff action from the home-screen queue — re-sends the CURRENT
// dunning step's email on demand. Not gated by requireAdmin (matches
// POST /note-reminders/:id/send, the other "queue nudge" action any staff
// member can trigger) and doesn't touch dunning_step/next_dunning_at, so it
// never interferes with the automatic cadence.
app.post("/recurring/:donorId/resend", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const donorRows = await query("SELECT id, name, email FROM donors WHERE id=? AND org_id=?", [req.params.donorId, orgId]);
  if (!donorRows.length) return res.status(404).json({ error: "Donor not found" });
  const donor = donorRows[0];
  if (!donor.email) return res.status(400).json({ error: "This donor has no email on file." });

  const rsRows = await query(
    "SELECT * FROM recurring_subscriptions WHERE org_id=? AND donor_id=? AND status IN ('past_due','recovering') ORDER BY last_failed_at DESC LIMIT 1",
    [orgId, donor.id]
  );
  if (!rsRows.length) return res.status(400).json({ error: "This donor has no recurring gift currently at risk." });
  const rs = rsRows[0];

  const orgRows = await query(
    "SELECT id, name, recurring_dunning_subject, recurring_dunning_body FROM orgs WHERE id=?", [orgId]
  );
  // W-4: dunning is transactional — the marketing suppression list no longer
  // blocks a staff resend. dunning_sent is logged ONLY on real delivery.
  // SEND-GATE-1: she pressed Resend; that press is the confirm for this one notice.
  const confirm = await require("../mail/sendGate").recordStaffConfirm({ orgId, to: donor.email, what: "Failed-payment notice", by: actor(req), about: `card:${rs.id}` });
  const result = await sendDunningEmail(orgRows[0], donor, rs, { _stewardConfirm: confirm }).finally(() => require("../core/oneSend").letGo(confirm));
  if (result.refused) return res.status(400).json({ error: require("../core/whyNotSent").notSentSentence("The notice", { reason: result.refused }) });
  if (result.unsure) {   // FIX-190: it may have gone, so nothing says it did or it didn't
    await logRecoveryEvent(orgId, donor.id, rs.stripe_subscription_id, "dunning_unsure", null, { manual: true });
    return res.status(502).json({ sent: false, error: require("../core/whyNotSent").notSentSentence("The notice", { error: result.error }) });
  }
  if (!result.sent) return res.status(502).json({ sent: false, error: "The email provider rejected the send, nothing was recorded as sent. Try again shortly." });
  await logRecoveryEvent(orgId, donor.id, rs.stripe_subscription_id, "dunning_sent", null, { manual: true });
  res.json({ sent: true });
}));
}

module.exports = { routers, mount };
