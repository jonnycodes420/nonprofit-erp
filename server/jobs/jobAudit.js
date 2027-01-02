// jobAudit.js — FIX-11 Part 6 tail. THE SAME GUARANTEE ROUTES HAVE.
//
// Part 1 put one audit write in the middleware every request passes through,
// so a route cannot forget to leave a trail. Its census named the hole that
// left: background jobs do not go through Express. Webhooks are POSTs and are
// covered; a periodic sweep is not. The dunning sweep and the card-expiry
// sweep happen to call `writeAuditLog` by hand, which means the next sweep
// somebody writes will happen not to.
//
// So: `recordTick` (server.js) is the one seam every job passes through, and a
// job must be declared here as one that WRITES or one that only READS. A job
// in neither list throws rather than running, which is the property that makes
// this hold: forgetting is not a silent option.
//
// A WRITING JOB RETURNS ITS ORGS. One audit row per organisation it changed,
// because an audit row is scoped to an org and a row with no org has nowhere
// honest to live. A job that writes and returns no orgs wrote to none, and
// says so by returning none.

// Jobs that change donor data, money, or send mail. Each one says WHAT it
// writes, because the next person to read this list should not have to guess.
const JOB_WRITES = {
  processDunning:                    "retries a failed recurring charge and records the attempt",
  settlePlanChanges:                 "FIX-199: finishes a change to a monthly gift whose answer from Stripe never came, by reading the plan back, and marks a pause whose day has come as running; only what a person asked for, with the email that goes with it",
  processCardExpiry:                 "notes a card about to expire and drafts the note",
  processGivingSources:              "imports gifts from a connected giving source",
  sweepSourceMessages:               "FIX-111: queues messages a connection sent that were never read, and blanks the body of one 90 days after it was dealt with; writes no gift itself",
  sweepQuietConnections:             "HONEST-1: opens one task per quiet or broken giving source for the org's admin; HONEST-3: emails that admin once per incident when their connection alerts and the org's staff email are on",
  runConnectionChecks:               "HONEST-3: records one connection_checks row per connection per org each day (what the check read); changes no donor data and sends nothing",
  processScheduledCampaigns:         "sends a campaign the org scheduled",
  processEmailMarketing:             "syncs an audience out and campaign activity back in",
  processQboAutoSync:                "sends waiting gifts to QuickBooks for orgs that turned auto-sync on",
  processQboAutoRead:                "reads new gifts from QuickBooks for orgs that turned automatic reading on",
  readStripePayouts:                 "puts card gifts on the Stripe payout they reached the bank in",
  processBooksMorning:               "checks Steward's deposits against QuickBooks each morning, and only reads QuickBooks",
  processXeroAutoSync:               "sends waiting gifts to Xero for orgs that turned auto-sync on and mapped every fund",
  processTrackedSequences:           "advances a donor through a sequence the org turned on",
  processSmartMoves:                 "moves a donor's stage and logs the move",
  processSmartMovesNightly:          "moves a donor's stage and logs the move (SCALE-5: each live org once a night)",
  processThreadNudges:               "sends each person's morning email at the hour they picked",
  processStepReminders:              "reminds a staff member about a step they own",
  processDigests:                    "sends the digest",
  processGrantMilestones:            "raises a grant milestone and drafts its report",
  processMembershipRenewals:         "renews a membership and charges or drafts for it",
  processAuctionUnpaid:              "opens a Thread step for a won auction item that is not paid",
  processUnansweredMail:             "opens a Thread step or task for a donor's email nobody has answered",
  processPledgeInstallmentReminders: "reminds a donor about a pledge instalment",
  processSavedReportSchedule:        "sends a saved report on its schedule",
  processBoardPackSchedule:          "sends the board pack to the org's staff and board addresses",
  processReportSchedules:            "REPORTS-6: sends a scheduled report, as a PDF, to the people an admin named on its schedule",
  processWorkflowSweeps:             "runs the workflow recipes that are due",
  deliverWebhooks:                   "delivers a queued webhook to the org's endpoint",
  sendPhoneAlerts:                   "FIX-119: sends a staff member the phone alerts they turned on for themselves; never a donor, and no org's data changes",
  retryFailedNotifications:          "retries a notification that failed to send",
  processRecordBands:                "counts each organization's records for the month, and changes no price",
  syncHubspotCloses:                 "CLOSE-1: mints a close link for a HubSpot deal in \"Send close link\" (close_links, stamped system:hubspot-close) and writes the link and Stripe's outcome back to the deal; no org's data changes",
  expireAtlasGroups:                 "TIDY-1: removes a list Atlas made over 30 days ago that nobody renamed, pinned or used in a campaign (the people stay)",
  // AUDIT-3: the jobs registered straight on jobQueue.define, which passed no seam until now.
  thankedGiftTasks:                  "closes a 'send a thank-you' task or step whose gift was already thanked (into Done, with the reason)",
  giftStartSteps:                    "opens a task for a gift started on the org's form and not finished, and closes it (into Done, with the reason) when a gift comes or someone sets it aside",
  runJourneySweep:                   "advances each person on a journey to their next step, opening the step on their Thread (and so its task)",
  processJourneyAutoSends:           "sends a journey email step an admin turned on to send itself, one audit row per send",
  processPledgeReminders:            "emails a pledge reminder the org turned on and notes it on the pledge",
  processSequences:                  "sends the next email of a sequence the org turned on",
  runVolunteerRemindersTick:         "emails a volunteer a reminder before their shift",
  syncMailboxes:                     "queues each connected mailbox's read, which logs the person's emails on their timeline",
  trashAutoEmpty:                    "deletes for good what sat in an org's trash past its 30 days, one audit row per record",
  atlasQuestionsExpire:              "closes an Atlas question nobody answered for a week, with a line in the bell",
  checkTrialExpiry:                  "moves an org whose trial ended to read-only and tells its admin",
  salesMailboxRead:                  "reads Steward's own sales mailbox into the sales board; no org's data changes",
};

// Jobs that only read, compute or clean up after themselves. Nothing here
// changes a donor, moves money or reaches anybody, so there is nothing for an
// audit row to be about. Each one says why it is here.
const JOB_READS_ONLY = {
  comeBackSweep:          "asks again for the catch-up of an organization brought back from the archive; the catch-up is its own job",
  rhythmsAfterRefunds:    "FIX-261: works out again, once per organization, the stored giving rhythm of people who had a gift given back in full; no gift or person changes and no journey starts",
  finishImports:          "FIX-237: finds a spreadsheet import whose server stopped and queues its last steps (the import has its own audit entry); a file that was saved is finished, and one that wasn't is marked not imported",
  processGeocodeQueue:    "turns an address already on file into coordinates; no donor field a human entered changes",
  processPhotoQueue:      "resizes a photo already uploaded",
  processNetworkGate:     "recomputes a gate from data that is already there",
  processTrialReminders:  "reads trial dates and reminds Steward's own founder, not an org's people",
  refreshCardsOnFile:     "recounts cards on file",
  refreshReconcileDenominator: "recomputes a denominator",
  reconcileStripeVsGifts: "compares two numbers and reports the difference",
  snapshotMetrics:        "writes a metric snapshot of figures already computed",
  runDataHealthNightly:   "CLEAN-1: counts what Data health shows and stores the counts; it suggests, and no donor field changes",
  recomputeScores:        "ENGAGE-1: recomputes the engagement and generosity scores from gifts and touches already on file; no field a person entered changes",
  // AUDIT-3: the jobs registered straight on jobQueue.define, which passed no seam until now.
  checkWebhookSubscriptions: "asks Stripe and the giving sources whether their webhooks still point here, for /health",
  purgeExpiredAssets:     "destroys the bytes of an image nothing has pointed to for 90 days (asset_purge_log keeps the line)",
  numberCheckNightly:     "reads every screen's numbers and records which disagree; it changes none",
  opsBoardRefresh:        "recomputes Steward's own /ops board",
  onboardingRecompute:    "recomputes where each new org is in its setup, for Steward's own board",
  januaryChecks:          "ONBOARD-6: reads each paying org's January 1 readiness and keeps one run for Steward's own /ops card; changes no org's data and sends nothing",
  orgSummaryCheck:        "compares each org's stored summary with a fresh count and stores the fresh one",
  giftSummaryNightly:     "SPEED-6: recounts each person's gift summary from the gifts and fixes a row that differs (logged in gift_summary_fixes); the summary is a cache, and no gift or donor field changes",
  roomRanksWarm:          "SPEED-7: works out Room to give's ranks for each org of 5,000 people or more from facts already on file and keeps them in room_rank_store, a cache no screen writes; no person's field changes",
  refreshStoredDrift:     "recomputes who is drifting from gifts already on file",
  reengageSnapshot:       "keeps the day's re-engage list, once per org a day",
  snapshotAllOrgMetrics:  "writes a metric snapshot of figures already computed",
  storedReportsNightly:   "recomputes the stored Retention, Annual and SYBUNT reports from gifts on file",
};

function jobKind(name) {
  const n = String(name || "");
  if (Object.prototype.hasOwnProperty.call(JOB_WRITES, n)) return "writes";
  if (Object.prototype.hasOwnProperty.call(JOB_READS_ONLY, n)) return "reads";
  return null;
}

// The sentence a job's audit row reads as. "Steward (nightly: dunning)" is the
// actor; this is the action.
function jobActor(name) {
  return { id: `system:job:${name}`, name: `Steward (background job: ${name})`, kind: "system" };
}

// What a job must return for its orgs to be recorded. A plain string is the
// old shape and still works: it means "nothing to record per organisation".
function normalizeJobResult(result) {
  if (result && typeof result === "object" && !Array.isArray(result)) {
    const orgs = Array.isArray(result.orgs) ? result.orgs.filter(Boolean).map(String) : [];
    return {
      detail: typeof result.detail === "string" ? result.detail : null,
      orgs: [...new Set(orgs)],
      summary: typeof result.summary === "string" ? result.summary : null,
      counts: result.counts && typeof result.counts === "object" ? result.counts : null,
      // FIX-314: each org's own sentence. One sentence for all would tell a customer about the others.
      ...(result.summaryByOrg && typeof result.summaryByOrg === "object" ? { summaryByOrg: result.summaryByOrg } : {}),
    };
  }
  return { detail: typeof result === "string" ? result : null, orgs: [], summary: null, counts: null };
}

module.exports = { JOB_WRITES, JOB_READS_ONLY, jobKind, jobActor, normalizeJobResult };
