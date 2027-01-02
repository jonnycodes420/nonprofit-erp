// routes/jobs.js — the background timers: sweeps, digests, nudges, dunning,
// reconciliation, the geocode and photo queues.
//
// FIX-1 split: these timer registrations and the functions only they call were
// moved here VERBATIM from server.js. Nothing in them changed.
//
// server.js calls mount() once, at the end of boot, so every timer is set in the
// same order as before, within the same boot tick. `__dirname` is server.js's
// own; a relative require()/import() reads "../x" (it resolves against this
// file) and readSource reads it back as "./x".
// Tests read this file through readSource("server.js") (scripts/lib/readSource.js).
function mount(ctx) {
const {
  RECONCILE_INTERVAL_MIN, autoEnroll, autoLapseOrg, backgroundTicksDisabled, bulkSendAddressGate,
  campaignAudience, campaignPeople, deliverWebhooks, syncMailbox, syncCalendar, pushStewardDates, refreshMailboxSyncHealth, mailboxAccessToken,
  checkWebhookSubscriptions, getOrgAccessState, monthBounds, notifyExpiringCards, openAdminTask, orgTime,
  processDunning, processGeocodeQueue, processGivingSources, processGrantMilestones, sweepQuietConnections,
  processMembershipRenewals, processNetworkGate, processPhotoQueue, processAuctionUnpaid, processUnansweredMail,
  processPledgeInstallmentReminders, processPledgeReminders, processSequences,
  processTrackedSequences, processTrialReminders, processRecordBands, processWorkflowSweeps, query, rateLimitDisabled,
  reconcileStripeVsGifts, recordTick, refreshCardsOnFile, refreshReconcileDenominator,
  retryFailedNotifications, run,
  runDigestsForOrg, runSavedReportScheduleForOrg,
  runStepRemindersForOrg, runThreadNudgesForOrg, runWeeklyEmailForOrg, snapshotMetricsForOrg, syncGmail,
  weekBounds, recomputeAllScores, orgTz, orgToday,   // HONEST-3: the daily connection check
} = ctx;

// SCALE-1 · A PERIODIC JOB IS A ROW ON THE QUEUE, NOT A TIMER IN THIS PROCESS.
// `every(name, everyMs, run, firstMs)` replaces the old setTimeout + setInterval
// pair: the first run is due `firstMs` after the job is first seen, then every
// `everyMs`. Which process runs it is jobQueue.js's business (STEWARD_PROCESS).
// `run` returns its promise and lets errors through, so a failure is retried.
const Q = require("../server/jobs/jobQueue");
const bootGate = require("../server/jobs/bootGate");   // FIX-51: boot jobs wait for the migrations
const every = (name, everyMs, fn, firstMs, opts = {}) => Q.define(name, { everyMs, firstMs, run: fn, ...opts });

// Scheduled sweep — runs on the existing 5-min cadence (same pattern as
// processWorkflowSweeps / processDigests; NOT a second scheduler). Auto-lapse
// applies to every LIVE onboarded org (it's a core smart-move, not gated on a
// workflow recipe being enabled).
// SCALE-5: it held 56.6% of prod's connection time sweeping every onboarded
// org, test and archived ones included, from scratch every five minutes. Now
// the tick works only live orgs that changed since the last tick, one at a
// time on one connection each, and the nightly pass sweeps every live org once
// in its own quiet hours (server/smartMoves/index.js).
const SMART = require("../server/smartMoves");
async function processSmartMoves() {
  try { return await SMART.tick({ query, run, autoLapseOrg }); }
  catch (e) { console.error("[smart-move] sweep:", e.message); }
}
async function processSmartMovesNightly() {
  try { return await SMART.nightly({ query, run, autoLapseOrg, orgClock: orgTime.orgClock }); }
  catch (e) { console.error("[smart-move] nightly:", e.message); }
}
if (!backgroundTicksDisabled()) {
  every("processSmartMoves", 5 * 60 * 1000, () => recordTick("processSmartMoves", processSmartMoves), 40000);
  every("processSmartMovesNightly", 60 * 60 * 1000, () => recordTick("processSmartMovesNightly", processSmartMovesNightly), 4 * 60 * 1000, { long: true });
}

// FIX-203 · AN ORGANIZATION BROUGHT BACK FROM THE ARCHIVE catches up as one job, before anything else runs for it.
const COME_BACK = require("../server/orgs/comeBack");
const comeBackDeps = () => ({ processGivingSources,
  processQboAutoRead: (...a) => financeJobs().processQboAutoRead(...a), processEmailMarketing: (...a) => financeJobs().processEmailMarketing(...a),
  putAway: (orgId, at) => require("../server/outreach/putAway").putAway(orgId, at, { autoEnroll, openSustainerLapseThread: ctx.openSustainerLapseThread }) });
Q.handle("comeBack", ({ orgId }) => COME_BACK.comeBack(orgId, comeBackDeps()));
if (!backgroundTicksDisabled()) every("comeBackSweep", 60 * 60 * 1000, () => recordTick("comeBackSweep", COME_BACK.sweep), 30000);

// ---- THE SCHEDULE --------------------------------------------------------
// Every six hours per connected source, plus the "Check now" button above.
// Never the word "live": six hours is six hours, and PayPal itself can take
// hours to publish a transaction.
//
// The sweep for missed payments runs on the SAME tick for every org with a
// recurring commitment, not only for orgs whose sync just ran - a missed
// payment is an ABSENCE, and an absence is not discovered by reading rows
// that did not arrive.
const GIVING_SOURCE_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;
if (!backgroundTicksDisabled()) {
  every("processGivingSources", GIVING_SOURCE_SYNC_INTERVAL_MS, () => recordTick("processGivingSources", processGivingSources), 90000);
  // HONEST-1 item 2: A QUIET FEED RAISES ITS HAND. Nothing scheduled this sweep (docs/defects.md
  // P3), so a Givebutter silent 66 days opened no task. Live orgs only (SCALE-5); one task per
  // incident for the org's admin. HONEST-3 item 2: and one email per incident to that admin when
  // they have "A connection stops working" on and the org's staff email is on (notifyUserOnce asks
  // both); when it isn't, the task and Home say plainly that nobody is being emailed.
  every("sweepQuietConnections", GIVING_SOURCE_SYNC_INTERVAL_MS, () => recordTick("sweepQuietConnections", () => sweepQuietConnections({ live: true, notify: true })), 5 * 60 * 1000);
  // HONEST-3 item 1: the daily connection check. Hourly, and each org is checked once a day (its
  // newest run older than 23 hours), so a deploy never skips a day. Every org holding a connection,
  // the demo included: a connection with no sign-in held fails its check and says why.
  every("runConnectionChecks", 60 * 60 * 1000, () => recordTick("runConnectionChecks",
    () => require("../server/connections/checks").runChecks({ query, run, orgTz, orgToday, orgTime })), 6 * 60 * 1000);
}

// ── CLOSE-1 · A HUBSPOT DEAL IN "SEND CLOSE LINK" GETS ITS LINK ───────────
// Every three minutes, and only where HUBSPOT_PRIVATE_APP_TOKEN is set. Mints
// through the one close path (server/billing/closeMint.js), once per deal, and
// tells HubSpot anything Stripe has said since. Writes no org's data.
if (!backgroundTicksDisabled() && require("../server/billing/hubspotApi").configured()) {
  every("syncHubspotCloses", 3 * 60 * 1000, () => recordTick("syncHubspotCloses",
    async () => ({ detail: JSON.stringify(await require("../server/billing/hubspotClose").sync()), orgs: [] })), 2 * 60 * 1000);
}

// ── INT-5 · WEBHOOK DELIVERY ───────────────────────────────────────────────
// Every minute, because a "recurring gift failed" that arrives six hours late
// is not the same product as one that arrives now. It rides the existing tick
// machinery; INT-5 adds no second scheduler.
if (!backgroundTicksDisabled()) {
  every("deliverWebhooks", 60 * 1000, () => recordTick("deliverWebhooks", deliverWebhooks));
}

// FIX-119: ALERTS ON THE PHONE, every minute, to the staff who turned them on. One small question when nobody has.
if (!backgroundTicksDisabled()) {
  every("sendPhoneAlerts", 60 * 1000, () => recordTick("sendPhoneAlerts", require("../server/core/phone/alerts").run), 30000);
}

// ── INT-3 · THE DAILY PULL FROM THE EMAIL TOOL ─────────────────────────────
// Campaign activity and unsubscribes, once a day. A newsletter's opens do not
// change by the hour, and Mailchimp's rate limit is a shared resource that a
// keener schedule would spend for nothing. This is the only way an unsubscribe
// there reaches Steward: Mailchimp can send each one as it happens, but nothing
// in Steward gives it the address to send to (FIX-208).
const EMAIL_MARKETING_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;
if (!backgroundTicksDisabled()) {
  const runEmailMarketing = () => require("./finance").processEmailMarketing();
  every("processEmailMarketing", EMAIL_MARKETING_SYNC_INTERVAL_MS, () => recordTick("processEmailMarketing", runEmailMarketing), 120000);
}

const financeJobs = () => require("./finance");
// PARITY-2 Part 5: QUICKBOOKS AUTO-SYNC, hourly, and only for orgs whose
// admin turned it on. Off, nothing goes to QuickBooks until a person presses
// Sync. The tick is the same engine as the button, as `system:qbo/auto-sync`.
if (!backgroundTicksDisabled()) {
  const runQboAutoSync = () => financeJobs().processQboAutoSync();
  every("processQboAutoSync", 60 * 60 * 1000, () => recordTick("processQboAutoSync", runQboAutoSync));
}

// QBO-IN: THE AUTOMATIC QUICKBOOKS READ, hourly, only for orgs whose admin
// turned on "Read new gifts automatically" after a reviewed first save. It
// reads QuickBooks and writes nothing there.
if (!backgroundTicksDisabled()) {
  const runQboAutoRead = () => financeJobs().processQboAutoRead();
  every("processQboAutoRead", 60 * 60 * 1000, () => recordTick("processQboAutoRead", runQboAutoRead));
}

// BOOKS-1: THE MORNING CHECK AGAINST QUICKBOOKS. Every quarter hour it looks for orgs whose own clock has passed 5 AM
// with no check today. It reads QuickBooks and writes nothing there.
if (!backgroundTicksDisabled()) {
  every("processBooksMorning", 15 * 60 * 1000, () => recordTick("processBooksMorning", () => require("../server/finance/booksMorning").processBooksMorning()));
}

// CONNECT-2: XERO AUTO-SYNC, the same rule as QuickBooks. Hourly, only for
// orgs whose admin turned it on, and never while a fund is unmapped.
if (!backgroundTicksDisabled()) {
  const runXeroAutoSync = () => require("./finance").processXeroAutoSync();
  every("processXeroAutoSync", 60 * 60 * 1000, () => recordTick("processXeroAutoSync", runXeroAutoSync));
}

// Fires due scheduled campaigns (status='scheduled', scheduled_at passed)
// through the exact same send path as the manual route. The claim UPDATE is
// conditional on status so two overlapping ticks can't double-send. A
// read_only (lapsed) org's scheduled campaign is moved back to draft rather
// than sent — matching checkWriteAccess on the manual route — or retried
// forever.
const campaignSend = () => require("../server/outreach/campaignSend");
async function processScheduledCampaigns() {
  await campaignSend().sweep().catch(e => console.error("[campaign-send] the five-minute pass:", e.message));   // FIX-201
  try {
    const due = await query(
      // FIX-45: a demo org's scheduled campaign is never picked (mailPolicy.orgSendsSql).
      // FIX-135: only which ones. Each is read again at its own turn: a long send ahead of it is time for somebody to change it.
      `SELECT c.id, c.org_id FROM campaigns c JOIN orgs o ON o.id = c.org_id
        WHERE c.status='scheduled' AND c.scheduled_at IS NOT NULL AND c.scheduled_at <= NOW() AND c.retired_at IS NULL
          AND NOT ${require("../server/orgs/orgKind").demoOrgSql("o")}
          AND (o.archived_at IS NOT NULL OR ${require("../server/orgs/asleep").CAUGHT_UP()})`, []   // FIX-203: just restored, it waits until what was missed is read
    );
    const DUE = "status='scheduled' AND scheduled_at IS NOT NULL AND scheduled_at <= NOW() AND retired_at IS NULL";
    for (const { id, org_id } of due) {
      try {
        // Moved, changed back to waiting, or gone since the list was read: not this run's any more.
        const toDraft = () => run(`UPDATE campaigns SET status='draft', updated_at=NOW() WHERE id=? AND ${DUE}`, [id]);
        const orgs = await query("SELECT * FROM orgs WHERE id = ?", [org_id]);
        if (!orgs.length) continue;
        const org = orgs[0];
        if (org.archived_at) {   // FIX-190: a draft, so bringing the organization back months later never sends an old campaign
          await toDraft();
          console.log(`[campaign-scheduler] org ${org.id} is archived — campaign ${id} moved back to draft`);
          continue;
        }
        if (getOrgAccessState(org) === "read_only") {
          await toDraft();
          console.log(`[campaign-scheduler] org ${org.id} is read_only — campaign ${id} moved back to draft`);
          continue;
        }
        // BUILD-94 Part 4 — NO ADDRESS, NO SEND, on the scheduled path too.
        // Back to DRAFT rather than failed: the campaign is fine, the settings
        // are not, and she should find it where she left it.
        const schedAddr = await bulkSendAddressGate(org_id);
        if (!schedAddr.ok) {
          await toDraft();
          console.error(`[campaign-scheduler] org ${org.id} has no mailing address — campaign ${id} back to draft`);
          continue;
        }
        // FIX-201: taking it, who gets it and the worker's job are saved together. Stopped or failed before that, it is still scheduled.
        const told = await campaignPeople.oneMoment(async () => {
          // FIX-135: the claim takes it only while it is still scheduled and still due, and what is checked and sent is the
          // row the claim gives back: the words, the people and the time an admin's yes covers. Nobody can save over it now.
          const [campaign] = await query(`UPDATE campaigns SET status='sending', updated_at=NOW() WHERE id=? AND ${DUE} RETURNING *`, [id]);
          if (!campaign) return; // changed, or another tick got it
          // EMAIL-1 — a template campaign the renderer would refuse goes back to
          // draft whole, never half-sent. (A campaign waiting for approval is
          // never here: this reads status='scheduled' only.)
          const letGo = status => run("UPDATE campaigns SET status=?, updated_at=NOW() WHERE id=? AND status='sending'", [status, id]);
          // FIX-154: still saved as `group`, it was scheduled while the screen said nobody gets it. That yes doesn't cover the
          // report's people, so nobody is mailed: it waits as a draft. One saved or approved since then is an `audience`.
          if (/"mode"\s*:\s*"group"/.test(campaign.segment)) {
            await letGo("draft");
            console.error(`[campaign-scheduler] campaign ${id} back to draft: scheduled before its group could be read`);
            return;
          }
          // FIX-181: the group is asked once more. What it says and who is in it are one read, and the list mailed is that one.
          const goes = await campaignPeople.atTheSend(campaign, campaignAudience);   // it could not be read: the next run tries again
          if (goes.off) {
            await campaignPeople.heldBack(campaign);
            console.error(`[campaign-scheduler] campaign ${id} waits for approval: who gets it changed after it was approved`);
            return;
          }
          const pre = await require("../server/mail/emailCompose").campaignPreflight(campaign, org_id);   // the same when it could not be checked
          if (!pre.ok) {
            await letGo("draft");
            console.error(`[campaign-scheduler] campaign ${id} back to draft: ${pre.message}`);
            return { campaign, pre };
          }
          console.log(`[campaign-scheduler] sending scheduled campaign ${id} (was due ${campaign.scheduled_at})`);
          // FIX-132: the count's own list. The worker mails it (server/outreach/campaignSend.js).
          await campaignSend().keep(campaign, goes.aud, require("../server/jobs/jobAudit").jobActor("processScheduledCampaigns"));
        });
        if (told) {   // FIX-277: nobody is looking at this hour, so an admin has a task that says why.
          const { campaign, pre } = told, a = require("../server/jobs/jobAudit").jobActor("processScheduledCampaigns");
          await openAdminTask(org_id, { title: `Fix "${campaign.name || "your email"}": it didn't go out at its time`, priority: "high", actorId: a.id, actorName: a.name,
            notes: `Nobody was sent it, and it is a draft again. ${pre.problems[0]} Then send it or pick a new time, in Communications.` })
            .catch(e => console.error("[campaign-scheduler] task:", id, e.message));
        }
      } catch (e) { console.error("[campaign-scheduler]", id, e.message); }
    }
  } catch (e) { console.error("[campaign-scheduler]", e.message); }
}
module.exports.processScheduledCampaigns = processScheduledCampaigns;   // FIX-125: the scheduled path, run by its suite with the ticks off
if (!backgroundTicksDisabled()) {
  every("processScheduledCampaigns", 5 * 60 * 1000, () => recordTick("processScheduledCampaigns", processScheduledCampaigns), 20000);
}

async function processSavedReportSchedule() {
  const orgs = await query(`SELECT DISTINCT o.id, o.name, o.timezone FROM orgs o JOIN saved_reports r ON r.org_id = o.id WHERE r.schedule='weekly' AND ${require("../server/orgs/asleep").CAUGHT_UP()}`);
  for (const org of orgs) {
    const clock = orgTime.orgClock(org);
    const dow = new Date(clock.date + "T12:00:00Z").getUTCDay();   // the org's civil date's weekday
    if (dow !== 1 || clock.hour < 6 || clock.hour >= 12) continue;  // Monday morning, org-local
    await runSavedReportScheduleForOrg(org, { weekKey: "wk:" + clock.date });
  }
}
if (!backgroundTicksDisabled()) {
  every("processSavedReportSchedule", 5 * 60 * 1000, () => recordTick("processSavedReportSchedule", processSavedReportSchedule));
}

// REPORTS-3 — THE BOARD PACK, ON THE DAY SHE PICKED. The same 5-minute tick,
// never a second scheduler, and the same morning window the other scheduled
// mail uses so a pack arrives with the day's post rather than at 2 AM. Only
// orgs with an ENABLED schedule are even looked at, and the send itself is
// idempotent per period (board_pack_sends), so re-ticking inside the window
// cannot send twice.
async function processBoardPackSchedule() {
  try {
    const orgs = await query(
      `SELECT o.id, o.name, o.timezone FROM orgs o
         JOIN board_pack_schedules s ON s.org_id = o.id
        WHERE s.enabled = true AND ${require("../server/orgs/asleep").CAUGHT_UP()}`);
    const { reportHooks } = require("./crm");
    for (const org of orgs) {
      const clock = orgTime.orgClock(org);                     // ORG_TZ_SEAM_OK
      if (clock.hour < 6 || clock.hour >= 12) continue;         // morning, org-local
      await reportHooks.runBoardPackSchedule(org, { today: clock.date })
        .catch(e => console.error("[board-pack]", org.id, e.message));
    }
  } catch (e) { console.error("[board-pack] processBoardPackSchedule:", e.message); }
}
if (!backgroundTicksDisabled()) {
  every("processBoardPackSchedule", 5 * 60 * 1000, () => recordTick("processBoardPackSchedule", processBoardPackSchedule));
}

// REPORTS-6 — a saved report, the board pack or the board deck, to the people an admin named, on
// the org's day and hour. The same 5-minute tick, never a second scheduler; each period goes once
// (report_schedule_sends), and the Staff mail switch, the mail block and each Unsubscribe hold it.
const processReportSchedules = () => require("../server/reports/reportSchedules").processReportSchedules({ query, orgTime });
if (!backgroundTicksDisabled()) {
  every("processReportSchedules", 5 * 60 * 1000, () => recordTick("processReportSchedules", processReportSchedules));
}

// The tick — runs both digests for every onboarded org for the most-recently-
// COMPLETED week/month. Reuses the existing 5-min scheduler cadence (NOT a
// second scheduler). Idempotency means a digest for a completed period goes out
// exactly once, on the first tick after that period rolls over.
async function processDigests(now = new Date()) {
  try {
    // ORG_TZ_SEAM_OK — windows are computed PER ORG. Two orgs in different
    // timezones complete a week on different days, so one shared window would
    // hand at least one of them somebody else's calendar.
    // SCALE-5: live orgs only (server/orgs/liveOrgs.js): no digest work for an archived or test org.
    const orgs = await query("SELECT id, name, plan, subscription_status, timezone FROM orgs WHERE onboarding_complete=1 AND id = ANY(?::text[])", [await require("../server/orgs/liveOrgs").liveOrgIds(query)]);
    for (const org of orgs) {
      const wk = weekBounds(-1, org, now), mo = monthBounds(-1, org, now);
      await runDigestsForOrg(org, { wk, mo }).catch(e => console.error("[digest]", org.id, e.message));
    }
  } catch (e) { console.error("[digest] processDigests:", e.message); }
}
if (!backgroundTicksDisabled()) {
  every("processDigests", 5 * 60 * 1000, () => recordTick("processDigests", processDigests), 30000);
}

// ── BUILD-36 A3 / BUILD-85 — THE MORNING EMAIL ───────────────────────────────
// processDailyTaskReminders and processThreadNudges were two timers calling
// one sender (runMorningBriefForOrg) inside one [6,12) window. STAFF-MAIL-1
// keeps the one timer, below, and drops the shared window: each person picks
// their own hour and days in Settings → My email, and the sender reads them.
// The day and the hour are the ORGANIZATION's (ORG_TZ_SEAM_OK, BUILD-75 A.2).

if (!backgroundTicksDisabled()) {
  every("processGeocodeQueue", 5 * 60 * 1000, () => processGeocodeQueue(), 55000);
}

// BUILD-94 Part 1 — the import photo queue rides the same cadence as the
// geocoder, offset so the two network jobs do not start in the same second.
if (!backgroundTicksDisabled()) {
  every("processPhotoQueue", 5 * 60 * 1000, () => processPhotoQueue(), 70000);
}

// BUILD-100 (grants) Part 2 — the milestone sweep rides the EXISTING five-minute
// tick rather than a second scheduler (the standing rule since BUILD-13). It is
// offset from the photo queue so the two do not start in the same second, and it
// is idempotent: a pass that raised nothing is a pass that found nothing due.
if (!backgroundTicksDisabled()) {
  every("processGrantMilestones", 5 * 60 * 1000, () => recordTick("processGrantMilestones", () => processGrantMilestones()), 95000);
}

// WIRE-1: an auction item won and not paid for two days opens a step on the
// winner's Thread. Hourly is plenty; the sweep is idempotent per item.
if (!backgroundTicksDisabled()) {
  every("processAuctionUnpaid", 60 * 60 * 1000, () => recordTick("processAuctionUnpaid", () => processAuctionUnpaid()), 100000);
  // THREAD-3: an email that has waited a business day for a reply becomes a
  // step even when no new mail arrives to trigger a sync.
  every("processUnansweredMail", 60 * 60 * 1000, () => recordTick("processUnansweredMail", () => processUnansweredMail()));
}

// BUILD-94 Part 3 — the tracked-sequence engine. Every fifteen minutes is
// plenty: the send WINDOW is three hours wide on a weekday morning, so a tick
// that lands anywhere inside it is on time, and a tighter cadence would only
// spend queries discovering there is nothing to do.
if (!backgroundTicksDisabled()) {
  every("processTrackedSequences", 15 * 60 * 1000, () => recordTick("processTrackedSequences", processTrackedSequences), 90000);
}

async function processThreadNudges(now = new Date()) {
  try {
    // ORG_TZ_SEAM_OK — the hour and "today" are the ORGANIZATION's; whose
    // hour it is, and whose day, is each person's (STAFF-MAIL-1).
    // SCALE-5: live orgs only.
    const orgs = await query("SELECT id, name, legal_name, timezone, receipt_address, thread_nudge_weekends FROM orgs WHERE onboarding_complete=1 AND id = ANY(?::text[])", [await require("../server/orgs/liveOrgs").liveOrgIds(query)]);
    for (const org of orgs) {
      const clock = orgTime.orgClock(org, now);
      await runThreadNudgesForOrg(org, { today: clock.date, nowHour: clock.hour }).catch(e => console.error("[thread-nudge]", org.id, e.message));
      // STAFF-MAIL-2 · the weekly email rides the same tick: Monday, from 7 AM, once a week.
      await runWeeklyEmailForOrg(org, { today: clock.date, nowHour: clock.hour }).catch(e => console.error("[weekly-email]", org.id, e.message));
    }
  } catch (e) { console.error("[thread-nudge] processThreadNudges:", e.message); }
}
if (!backgroundTicksDisabled()) {
  every("processThreadNudges", 5 * 60 * 1000, () => recordTick("processThreadNudges", processThreadNudges), 50000);
  // BUILD-88b B.2 — the late-instalment sweep rides the SAME timer family, not
  // a second scheduler. It opens threads and sends nothing, so it is safe to
  // run hourly: the `threads_one_open` index makes a repeat a no-op, and
  // `reminder_thread_id` makes it a no-op per instalment too.
  every("processPledgeInstallmentReminders", 60 * 60 * 1000, () => recordTick("processPledgeInstallmentReminders", processPledgeInstallmentReminders).then(o => o.opened && console.log(`[pledge] ${o.opened} late-installment thread(s) opened`)), 70000);
  // BUILD-101 Part 2 — memberships ride the same family. Opens threads, sends nothing.
  every("processMembershipRenewals", 60 * 60 * 1000, () => recordTick("processMembershipRenewals", processMembershipRenewals).then(o => o.opened && console.log(`[membership] ${o.opened} renewal thread(s) opened`)), 80000);
}

async function processStepReminders(now = new Date()) {
  try {
    // ORG_TZ_SEAM_OK — "today" and the wall clock are the ORGANIZATION's.
    // No weekday gate: a time fires on a Saturday, deliberately (see header).
    const orgs = await query(
      "SELECT id, name, legal_name, timezone, receipt_address FROM orgs WHERE onboarding_complete=1 AND id = ANY(?::text[])",
      [await require("../server/orgs/liveOrgs").liveOrgIds(query)]);   // SCALE-5: live orgs only
    for (const org of orgs) {
      const clock = orgTime.orgClock(org, now);
      const nowHHMM = `${String(clock.hour).padStart(2, "0")}:${String(clock.minute).padStart(2, "0")}`;
      await runStepRemindersForOrg(org, { today: clock.date, nowHHMM })
        .catch(e => console.error("[step-reminder]", org.id, e.message));
    }
  } catch (e) { console.error("[step-reminder] processStepReminders:", e.message); }
}
if (!backgroundTicksDisabled()) {
  every("processStepReminders", 5 * 60 * 1000, () => recordTick("processStepReminders", processStepReminders), 52000);
}
if (!backgroundTicksDisabled()) {
  every("processDunning", 60 * 60 * 1000, () => recordTick("processDunning", processDunning), 5000);
}

async function processCardExpiry() {
  try {
    await refreshCardsOnFile({});
    const orgs = await query(
      `SELECT DISTINCT o.id, o.name, o.recurring_dunning_enabled
         FROM orgs o JOIN recurring_subscriptions rs ON rs.org_id = o.id
        WHERE rs.status IN ('active','past_due','recovering') AND rs.card_exp_year IS NOT NULL
          AND ${require("../server/mail/mailPolicy").orgSendsSql("o")}`, []);   // FIX-45: never a demo org
    for (const org of orgs) {
      await notifyExpiringCards(org, {}).catch(e => console.error("[card-expiry]", org.id, e.message));
    }
  } catch (e) { console.error("[card-expiry] processCardExpiry:", e.message); }
}
if (!backgroundTicksDisabled()) {
  every("processCardExpiry", 6 * 60 * 60 * 1000, () => recordTick("processCardExpiry", processCardExpiry), 65000);
}
// The AUTOMATIC retry timers are disabled under DISABLE_RATE_LIMIT (the
// local/test-env signal the rate limiters already use): during a deterministic
// test run this background sweep would otherwise replay previously-failed
// notifications into whichever suite's capture sink is currently listening on
// the shared mail port, skewing exact-count assertions. The function and the
// POST /admin/notifications/retry ops hook stay fully live, so notify-delivery
// drives retry explicitly and production (DISABLE_RATE_LIMIT unset) retries on
// the tick as designed.
if (!rateLimitDisabled() && !backgroundTicksDisabled()) {
  every("retryFailedNotifications", 5 * 60 * 1000, () => recordTick("retryFailedNotifications", retryFailedNotifications), 50000);
}
if (!backgroundTicksDisabled()) {
  // FIX-47: both answer /health from this process's memory, so each boot runs them (perBoot).
  every("reconcileStripeVsGifts", RECONCILE_INTERVAL_MIN * 60 * 1000, () => reconcileStripeVsGifts(), 90000, { perBoot: true });
}
// FIX-314: which Stripe payout each card gift reached the bank in, for every organization with one waiting. Its own job, not
// part of the check above: that one runs in every process, and this one writes, so it leaves an audit row.
if (!backgroundTicksDisabled()) {
  every("readStripePayouts", 60 * 60 * 1000, () => recordTick("readStripePayouts", () => require("../server/connections/stripePayouts").readWaiting()), 3 * 60 * 1000);
}
// BUILD-65 Part 6 — surface the accountsChecked DENOMINATOR even before the
// first sweep (and even when background ticks are disabled), so /health can
// show "checked 1 of 6". Refreshed on boot + on the 5-min asset tick below.
bootGate.afterMigrations(() => refreshReconcileDenominator().catch(() => {}), 8000);   // FIX-51
bootGate.everyAfterMigrations(() => refreshReconcileDenominator().catch(() => {}), 5 * 60 * 1000, { name: "reconcile denominator" });
if (!backgroundTicksDisabled()) {
  every("checkWebhookSubscriptions", 60 * 60 * 1000, () => checkWebhookSubscriptions(), 95000, { perBoot: true });
}
if (!backgroundTicksDisabled()) {
  every("processWorkflowSweeps", 5 * 60 * 1000, () => recordTick("processWorkflowSweeps", processWorkflowSweeps), 25000);
}
if (!backgroundTicksDisabled()) {
  every("processPledgeReminders", 60 * 60 * 1000, () => processPledgeReminders(), 5000);
}

if (!backgroundTicksDisabled()) {
  every("processTrialReminders", 6 * 60 * 60 * 1000, () => processTrialReminders(), 45000);
}
// Once a day, count each banded org's records. Never a price change (FIX-293). On each start too (perBoot), so the notes the
// old rule raised come down with the build that stops it: a queued job keeps its next time across a restart. Twice is harmless.
if (!backgroundTicksDisabled()) {
  every("processRecordBands", 24 * 60 * 60 * 1000, () => recordTick("processRecordBands", processRecordBands), 60000, { perBoot: true });
}

// TIDY-1: once a day, the lists Atlas made that nobody kept go after 30 days
// (server/groups/atlasExpiry.js).
if (!backgroundTicksDisabled()) {
  every("expireAtlasGroups", 24 * 60 * 60 * 1000,
    () => recordTick("expireAtlasGroups", () => require("../server/groups/atlasExpiry").expireAtlasGroups(query)), 75000);
}

// INT-BUILD-1 — THE TICK READ THE WRONG TABLE. Since INT-4 every connection
// lives in `mailbox_connections`, but this still read `gmail_connections`, so
// a mailbox connected after INT-4 synced only when somebody pressed the
// button, and Outlook never synced at all. It reads the live table now, mail
// and calendar, for both providers. A row with no sealed token (a demo's
// example) has nothing to read and is skipped.
// FIX-34 · EVERY 5 MINUTES, AND NOT ONE AFTER ANOTHER. The FIX-33 tick read
// every connection in turn (mail, calendar, push, then the next connection),
// so one slow first read held every other connection, and /health's checkedAt
// was set only when the whole loop finished. Connections now run a few at a
// time; each read is guarded by its own advisory lock (server.js), so a tick
// that lands while the last one is still reading a connection skips it, and a
// 429 is honoured by skipping the connection until Retry-After.
// PUSH-1 · WHEN GOOGLE OR MICROSOFT TELLS STEWARD AT ONCE, THE TICK IS THE
// SAFETY NET. Mail (or the calendar) whose instant updates are on is read
// every 30 minutes instead of every 5; the rest exactly as before. If that
// 30-minute read finds a change no notice announced, instant updates are
// paused for that connection, the panel says so, and it is read every 5
// minutes again until a fresh channel is made (at most once an hour).
// The tick also renews every channel well before it expires (mailboxPush.js).
const MAILBOX_SYNC_INTERVAL_MS = Number(process.env.MAILBOX_TICK_MS) > 0 && process.env.TEST_MODE === "1" ? Number(process.env.MAILBOX_TICK_MS) : 5 * 60 * 1000;
const MAILBOX_SYNC_PARALLEL = 4;
const MP = require("../server/mail/mailboxPush");
const MA = require("../server/core/mailboxDoors");   // FIX-186, FIX-195: nothing is read for somebody who has left the team, or for an archived organization
// A TEST_MODE tick can be held to one org, so push1-instant never reads
// another suite's leftover connections in a shared shard database.
const tickOrg = () => (process.env.TEST_MODE === "1" && process.env.MAILBOX_TICK_ORG) || null;
// `fresh`: its instant updates were started a moment ago (connected, turned back on, or its organization brought back), so
// what came before them is read now, whenever the last read was, and nothing was missed. FIX-195
async function readWithPush(conn, rows, what, fresh = false) {
  const state = MP.pushState(conn, rows, what);
  if (!state.configured) {
    return what === "mail" ? syncMailbox(conn.user_id, conn.org_id, conn.provider) : syncCalendar(conn.user_id, conn.org_id, conn.provider);
  }
  const [last] = await query(`SELECT MAX(finished_at) AS t FROM mailbox_sync_runs WHERE user_id=? AND provider=? AND kind=? AND ok`,
    [conn.user_id, conn.provider, what]);
  const prevOk = last && last.t;
  if (!fresh && !MP.readDue(state, prevOk)) return { skipped: "push_on" };
  const out = what === "mail" ? await syncMailbox(conn.user_id, conn.org_id, conn.provider) : await syncCalendar(conn.user_id, conn.org_id, conn.provider);
  if (out && !fresh && MP.missedNotice(state, out.gatedChange, prevOk)) {
    console.error(`[push] ${conn.provider} ${what} for ${conn.id}: the safety read found a change no notice announced; instant updates paused`);
    await MP.pauseRows({ run }, state.rowIds, "stopped");
  }
  return out;
}
async function syncOneConnection(conn) {
  if (!(await MA.mayRead({ query }, conn.id))) return;
  let made = [];
  if (MP.config().base) {
    made = await MP.ensurePush(conn, { query, run, token: () => mailboxAccessToken(conn, conn.org_id, conn.provider) })
      .catch(e => { console.error("[push] keeping channels:", e.message); return []; });
  }
  const rows = await query(`SELECT * FROM mailbox_push WHERE connection_id=?`, [conn.id]).catch(() => []);
  const fresh = what => made.some(d => d.ok && d.verb === "start" && MP.whatOf(d.kind) === what);
  // Asked again before each part, because the one before it can take minutes and the next may renew the access first.
  for (const [label, part] of [
    ["mailbox-sync", () => readWithPush(conn, rows, "mail", fresh("mail"))],
    ["calendar-sync", () => readWithPush(conn, rows, "calendar", fresh("calendar"))],
    ["calendar-push", () => pushStewardDates(conn.user_id, conn.org_id, conn.provider)],
  ]) {
    if (!(await MA.stillOpen({ query }, conn.id))) return;
    await part().catch(e => console.error(`[${label}]`, e.message));
  }
}
async function syncAllGmail() {
  await MA.closeLeft({ query }, { orgId: tickOrg() });
  // A channel whose connection was disconnected or paused, or whose organization
  // is archived, is forgotten: its notices already read nothing, and the provider lets it lapse.
  await run(`DELETE FROM mailbox_push p USING mailbox_connections m
              WHERE m.id = p.connection_id AND (m.status <> 'active' OR m.paused IS TRUE OR NOT ${MA.AWAKE})`).catch(() => {});
  const connections = await query(
    `SELECT * FROM mailbox_connections
      WHERE status='active' AND paused IS NOT TRUE AND credentials_sealed IS NOT NULL
        AND (retry_after IS NULL OR retry_after <= NOW())
        AND (?::text IS NULL OR org_id = ?::text)`, [tickOrg(), tickOrg()]);
  const queue = connections.slice();
  await Promise.all(Array.from({ length: Math.min(MAILBOX_SYNC_PARALLEL, queue.length) }, async () => {
    while (queue.length) await syncOneConnection(queue.shift());
  }));
  // FIX-33: the /health count and one error line per stale connection.
  await refreshMailboxSyncHealth({ log: true }).catch(e => console.error("[mailbox-stale] check failed:", e.message));
}
// SCALE-1: the queue's five-minute mailbox job. One round id for all of them,
// which is what /health's tick figure is measured over.
async function fanOutMailboxes() {
  // FIX-186: every organization's, live or not, and paused or refused ones too, which no read below would reach.
  await MA.closeLeft({ query }).catch(e => console.error("[mailbox] closing after a removal:", e.message));
  await run(`DELETE FROM mailbox_push p USING mailbox_connections m
              WHERE m.id = p.connection_id AND (m.status <> 'active' OR m.paused IS TRUE OR NOT ${MA.AWAKE})`).catch(() => {});
  // SCALE-5: mailboxes of live orgs only (server/orgs/liveOrgs.js).
  const conns = await query(
    `SELECT id, org_id FROM mailbox_connections
      WHERE status='active' AND paused IS NOT TRUE AND credentials_sealed IS NOT NULL
        AND (retry_after IS NULL OR retry_after <= NOW()) AND org_id = ANY(?::text[])`, [await require("../server/orgs/liveOrgs").liveOrgIds(query)]);
  const round = "mailboxSync@" + Date.now();
  for (const c of conns) await Q.enqueue({ name: "mailboxSync", orgId: c.org_id, key: "mailboxSync:" + c.id, payload: { connectionId: c.id }, round });
  // The stale-connection count, after this round has had time to read.
  await Q.enqueue({ name: "mailboxSyncHealth", key: "mailboxSyncHealth", runAfterMs: 2 * 60 * 1000 });
}
if (!rateLimitDisabled() && !backgroundTicksDisabled()) {
  every("processNetworkGate", 6 * 60 * 60 * 1000, () => processNetworkGate());
}

// Run sequence engine on startup (5s delay) then every hour
if (!backgroundTicksDisabled()) {
  // Both halves run; one failing does not skip the other, and either failing
  // fails the job so the queue tries it again.
  every("processSequences", 60 * 60 * 1000, async () => {
    const out = await Promise.allSettled([processSequences(), autoEnroll()]);
    const bad = out.find(o => o.status === "rejected");
    if (bad) throw bad.reason;
  }, 5000);
}

// Mail and calendar read on startup (10s delay) then every 5 minutes. The
// health count is taken at boot too, so /health never says null for a tick.
// PUSH-1: a TEST_MODE server given MAILBOX_TICK_MS runs only this tick, that
// often, so push1-instant can watch the cadence without every other job.
// SCALE-1 · EACH CONNECTION IS ITS OWN JOB. The five-minute job only fans out:
// one `mailboxSync` row per live connection, keyed by the connection, so one
// slow mailbox no longer holds the others and a connection is never read by
// two workers at once. The PUSH-1 test cadence keeps the old in-process loop.
bootGate.afterMigrations(() => refreshMailboxSyncHealth().catch(() => {}), 3000);
if (process.env.TEST_MODE === "1" && Number(process.env.MAILBOX_TICK_MS) > 0) {
  bootGate.afterMigrations(() => syncAllGmail().catch(console.error), 10000);
  bootGate.everyAfterMigrations(() => syncAllGmail().catch(console.error), MAILBOX_SYNC_INTERVAL_MS, { name: "gmail sync" });
} else if (!backgroundTicksDisabled()) {
  every("syncMailboxes", MAILBOX_SYNC_INTERVAL_MS, () => fanOutMailboxes(), 10000);
}
Q.handle("mailboxSync", async ({ connectionId }) => {
  const [conn] = await query(
    `SELECT * FROM mailbox_connections WHERE id=? AND status='active' AND paused IS NOT TRUE AND credentials_sealed IS NOT NULL
        AND (retry_after IS NULL OR retry_after <= NOW())`, [connectionId]);
  if (conn) await syncOneConnection(conn);
});
Q.handle("mailboxSyncHealth", () => refreshMailboxSyncHealth({ log: true }));
// SCALE-2 · A NEW CONNECTION'S FIRST READ IS A JOB, not part of the connect
// request: a 25,000-donor mailbox is a minute of searching, and the connect
// page answers at once. The read writes its progress as it goes; the card
// stops showing it when this job is done, however it ended.
// FIX-195: its organization was just restored, so it is read now. Only the reads, which never run twice at once
// (syncMailbox and syncCalendar each hold their own lock); instant updates and Steward's dates are the next five-minute job's.
Q.handle("mailboxWake", async ({ connectionId, userId, orgId, provider }) => {
  if (!(await MA.mayRead({ query }, connectionId))) return;
  await syncMailbox(userId, orgId, provider).catch(e => console.error("[mailbox-wake]", e.message));
  if (await MA.stillOpen({ query }, connectionId)) await syncCalendar(userId, orgId, provider).catch(e => console.error("[mailbox-wake]", e.message));
});
Q.handle("mailboxFirstRead", async ({ connectionId }) => {
  const [conn] = await query(`SELECT * FROM mailbox_connections WHERE id=? AND status='active'`, [connectionId]);
  if (!conn || !(await MA.mayRead({ query }, connectionId))) return;
  try {
    await syncMailbox(conn.user_id, conn.org_id, conn.provider, { trigger: "connect" });
    await run(`UPDATE mailbox_connections SET read_progress=NULL WHERE id=?`, [conn.id]);
    if (conn.calendar_granted && await MA.stillOpen({ query }, conn.id)) await syncCalendar(conn.user_id, conn.org_id, conn.provider, { trigger: "connect" });
  } finally {
    await run(`UPDATE mailbox_connections SET read_progress=NULL WHERE id=?`, [conn.id]).catch(() => {});
  }
});

// Check trial expiry on startup (15s delay) then every 6 hours
async function checkTrialExpiry() {
  try {
    await run(
      `UPDATE orgs SET subscription_status = 'trial_expired' WHERE subscription_status = 'trialing' AND trial_ends_at IS NOT NULL AND trial_ends_at < NOW()`,
      []
    );
  } catch (e) { console.error("checkTrialExpiry error:", e); }
}
if (!backgroundTicksDisabled()) {
  every("checkTrialExpiry", 6 * 60 * 60 * 1000, () => checkTrialExpiry(), 15000);
}

async function snapshotAllOrgMetrics() {
  try {
    const orgs = await query("SELECT id FROM orgs WHERE id = ANY(?::text[])", [await require("../server/orgs/liveOrgs").liveOrgIds(query)]);   // SCALE-5: live orgs only
    for (const o of orgs) {
      try { await snapshotMetricsForOrg(o.id); } catch (e) { console.error(`[metrics] snapshot failed for org ${o.id}:`, e.message); }
    }
  } catch (e) { console.error("[metrics] snapshotAllOrgMetrics error:", e.message); }
}
// ENGAGE-1 — every org's engagement and generosity scores, from what is on
// file. A gift or a touch also recomputes its own org within seconds.
if (!backgroundTicksDisabled()) {
  every("recomputeScores", 6 * 60 * 60 * 1000, () => recordTick("recomputeScores", recomputeAllScores), 45000, { long: true });   // SCALE-4: a long job (jobQueue's long lanes)
}
if (!backgroundTicksDisabled()) {
  every("snapshotAllOrgMetrics", 6 * 60 * 60 * 1000, () => snapshotAllOrgMetrics(), 20000, { long: true });   // SCALE-4: a long job
}
}

module.exports = { mount };
