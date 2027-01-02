// server/outreach/bellWaiting.js · FIX-134. AN EMAIL THAT WAITS FOR AN ADMIN'S YES IS IN EVERY ADMIN'S BELL.
//
// Read off the emails as they stand, so a line goes for every admin when its email is approved, taken back, made a draft
// or deleted. Nothing is stored, and there is no Dismiss: hiding it would leave it waiting with nobody knowing. Only an admin
// of the organization being worked in sees them, the same question Approve asks. For anyone else no email is read.
// FIX-322: where nobody has to approve, one that waits from before is said to wait for a Send, and opens the same way.
// A retired campaign's email can't be approved, so it isn't here.
"use strict";
const orgTime = require("../../shared/numbers/orgTime");
const { isAdminHere } = require("../auth/access");
const { orgRow } = require("../core/orgRow");

// "Sam Ortiz asked at 7:40 AM." Null when nobody knows who asked, or when.
function askedWords(c, me, when) {
  if (!c.approval_asked_at) return null;
  const who = c.approval_asked_by && c.approval_asked_by === me ? "You" : c.approval_asked_by_name;
  if (c.approval_asked_why === "people") return who ? `${who} changed who gets it ${when(c.approval_asked_at)}, so it needs approval again.` : "Who gets it changed after it was approved, so it needs approval again.";
  if (!who) return null;
  return c.approval_asked_why === "changed" ? `${who} changed it ${when(c.approval_asked_at)}, so it needs approval again.` : `${who} asked ${when(c.approval_asked_at)}.`;
}

async function emailsWaiting(query, req) {
  if (!(await isAdminHere(req))) return [];
  const rows = await query(`SELECT c.id, c.name, c.scheduled_at, c.approval_asked_at, c.approval_asked_by, c.approval_asked_by_name, c.approval_asked_why, c.updated_at
     FROM campaigns c
    WHERE c.org_id = ? AND c.status = 'awaiting_approval' AND c.retired_at IS NULL
    ORDER BY c.scheduled_at ASC NULLS LAST, c.approval_asked_at ASC NULLS LAST, c.id`, [req.user.orgId]);
  if (!rows.length) return [];
  const approve = await require("./campaignYes").approvalFirst(req.user.orgId);
  const { clockIn, clockSoon } = await import("../../shared/orgClock.js");
  const tz = orgTime.normalizeTimezone((await orgRow(query, req.user.orgId)).org.timezone), now = clockIn(tz, new Date());
  const soon = at => clockSoon(clockIn(tz, at), now);
  // "asked at 7:40 AM" today, "asked on December 26 at 4:05 PM" before.
  const when = at => { const w = soon(at); return /^today /.test(w) ? w.slice(6) : `on ${w}`; };
  return rows.map(c => {
    const at = c.scheduled_at, title = approve ? `“${c.name}” is waiting for your approval` : `“${c.name}” is waiting to be sent`;
    const goes = !approve ? "Nobody has to approve it now. Open it to send it or pick a time." : !at ? "It has no send time yet."
      : new Date(at) <= new Date() ? `Its send time, ${soon(at)}, has passed, so it goes out within five minutes of your approval.` : `Set to go ${soon(at)}.`;
    return { id: `campaign:${c.id}`, kind: "campaign", by: "Steward", state: "waiting", waits: true, undoable: false, allDay: true, line: title, title,
      detail: [approve ? askedWords(c, req.user.userId, when) : null, goes].filter(Boolean).join(" "), at: c.approval_asked_at || c.updated_at, link: { tab: "campaign", campaignId: c.id } };
  });
}
require("../core/bellWaiting").onWaiting("Campaigns waiting for approval", emailsWaiting);
