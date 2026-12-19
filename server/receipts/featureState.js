// server/receipts/featureState.js · ATLAS-28 item 5. WHERE THIS YEAR'S YEAR-END STATEMENTS ARE, IN ONE SENTENCE.
//
// Help described the year-end run as working while it was timing out. This is the run's own state, read from its last row:
// being made now (how many of how many), stopped (and why), made (and when), or not made yet (and what stands in the way).
// It never plans the year (statementPlan.planYear reads every gift), and it writes nothing.
"use strict";
const PLAN = require("./statementPlan");
const n = k => Number(k || 0).toLocaleString("en-US");
const statements = k => `${n(k)} ${Number(k) === 1 ? "statement" : "statements"}`;

async function statementState({ query, org, today, day, at }) {
  const year = PLAN.defaultYear(today), R = await import("../../shared/receiptsReady.js");
  const [r] = await query("SELECT id, status, total, done, failed, error, created_at, finished_at FROM statement_runs WHERE org_id = ? AND tax_year = ? ORDER BY created_at DESC LIMIT 1", [org.id, year]);
  let status = r ? r.status : "none";
  if (status === "waiting" || status === "running") {   // a run whose job died is not being made (statementRuns.js live)
    if (!(await require("../jobs/jobQueue").keyBusy(`yearEndRun:${r.id}`))) status = "stopped";
  }
  if (status === "waiting" || status === "running")
    return { state: "building", year, text: `Your ${year} year-end statements are being made right now: ${n(r.done)} of ${n(r.total)} done, started ${at(r.created_at)}. They aren't ready to send or print until it finishes. Nothing has been emailed by making them.` };
  if (status === "stopped" || status === "failed")
    return { state: "stopped", year, text: `Your last run of ${year} year-end statements stopped before it finished, on ${day(r.finished_at || r.created_at)}, with ${n(r.done)} of ${n(r.total)} made.${r.error && !/^It stopped before it finished\.?$/.test(r.error) ? ` ${r.error}` : ""} Make them again from Donors, Receipts.` };
  const missing = R.statementFieldsMissing(org);
  const block = !org.receipts_enabled ? "Tax receipts are off, and year-end statements need them on (Settings, Tax receipts)." : missing.length ? R.statementBlockSentence(missing) : null;
  if (status === "done") {
    const failed = Array.isArray(r.failed) ? r.failed.length : 0;
    return { state: "made", year, text: `Your ${year} year-end statements were last made on ${day(r.finished_at || r.created_at)}: ${statements(Number(r.done) - failed)}${failed ? `, and ${n(failed)} could not be made` : ""}.${block ? ` ${block}` : ""}` };
  }
  return { state: block ? "blocked" : "not_made", year, text: `Nobody has made your ${year} year-end statements yet.${block ? ` ${block}` : ""}` };
}

const FS = require("../core/featureStates");
FS.register({ key: "statements", name: "year-end statements", route: "/app/donors?section=receipts", read: statementState });
FS.register({ key: "receipts", name: "tax receipts", route: "/app/settings?section=receipts", read: async ({ org }) => (org.receipts_enabled ? { state: "on", text: "Tax receipts are on for your organization." }
  : { state: "off", text: "Tax receipts are off for your organization right now, so none are being made or sent. Turn them on in Settings, Tax receipts." }) });
module.exports = { statementState };
