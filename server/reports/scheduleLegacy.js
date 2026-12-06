// server/reports/scheduleLegacy.js · SAFE-5 item 5. A SAVED REPORT'S MONDAY EMAIL STOPS WITH ITS LAST SCHEDULE.
//
// Two things sent a saved report: the Monday email ticked when it was saved (saved_reports.schedule = 'weekly',
// boot/helpers-4.js) and the schedules from Schedule (report_schedules, REPORTS-6). The fleet added a schedule
// and removed it, and the label still read "· weekly" because the Monday email was still on, and nothing on the
// screen could turn it off. Removing a report's last live schedule now stops its Monday email too.
"use strict";

// Returns the report id whose Monday email stopped, or null.
async function stopMondayEmail({ query, run }, orgId, target) {
  const m = /^report:(.+)$/.exec(String(target || ""));
  if (!m) return null;
  const [left] = await query(`SELECT COUNT(*)::int n FROM report_schedules WHERE org_id=? AND target=? AND deleted_at IS NULL`, [orgId, target]);
  if (left && Number(left.n) > 0) return null;
  const r = await run(`UPDATE saved_reports SET schedule=NULL, updated_at=NOW() WHERE id=? AND org_id=? AND schedule='weekly'`, [m[1], orgId]);
  return r && r.changes ? m[1] : null;
}

async function restoreMondayEmail({ run }, orgId, reportId) {
  await run(`UPDATE saved_reports SET schedule='weekly', updated_at=NOW() WHERE id=? AND org_id=? AND schedule IS NULL`, [reportId, orgId]);
}

module.exports = { stopMondayEmail, restoreMondayEmail };
