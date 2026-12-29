// server/outreach/thankYouBatch.js · SAFE-3 item 5. MARK SENT CAN BE UNDONE AFTER THE TOAST.
//
// Fleet (3 to 4 Dec): "Mark all as sent marked 39 thank-yous with no undo once the toast was gone;
// Recent changes had nothing, and the audit log said 'Recorded a gift' 39 times." Each Mark sent,
// one draft or all of them, is now one batch: its drafts carry sent_batch_id and sent_by
// (server/db/ddl/safe3.js), the audit log has one row naming it ("Marked 39 thank-yous sent"), and
// Recent changes (routes/removal.js) lists it with Undo, which takes each draft back the way the
// toast's Undo does (thankYouUnsend.js), within the same hour.
"use strict";

const { UNDO_WINDOW_MINUTES } = require("./thankYouUnsend");
const n = k => Number(k).toLocaleString("en-US");

// "Marked 39 thank-yous sent." / "Marked the thank-you to Jo Smith sent."
function batchSentence(count, name) {
  return Number(count) === 1 ? `Marked the thank-you${name ? ` to ${name}` : ""} sent.` : `Marked ${n(count)} thank-yous sent.`;
}
const stoppedSentence = count => `${batchSentence(count)} Then something went wrong. The list shows what's left, and Recent changes has Undo.`;   // FIX-209
// The audit row's words (auditTrail summary: "<who> <summary>"); no trailing full stop.
const auditWords = (count, name) => batchSentence(count, name).replace(/^Marked/, "marked").replace(/\.$/, "");

async function recentRows(query, orgId, userId) {
  const rows = await query(
    `SELECT t.sent_batch_id AS id, COUNT(*)::int AS n, MAX(t.sent_at) AS at, MIN(${require("../../shared/numbers/giftPerson").PERSON_NAME("d")}) AS name
       FROM thank_you_drafts t LEFT JOIN donors d ON d.id = t.donor_id AND d.org_id = t.org_id
      WHERE t.org_id = ? AND t.sent_by = ? AND t.sent_batch_id IS NOT NULL AND t.sent_at > NOW() - INTERVAL '${UNDO_WINDOW_MINUTES} minutes'
      GROUP BY t.sent_batch_id ORDER BY MAX(t.sent_at) DESC LIMIT 20`, [orgId, userId]);
  return rows.map(b => ({
    id: "tyb:" + b.id, kind: "thank_you_sent", sentence: batchSentence(b.n, b.name), at: b.at,
    until: new Date(new Date(b.at).getTime() + UNDO_WINDOW_MINUTES * 60000).toISOString(),
    undo: { method: "POST", path: `/thank-yous/batches/${encodeURIComponent(b.id)}/unsend`, body: {} },
  }));
}

// Undo the batch: every draft in it waits again, each gift's mark back as it was. FIX-209: each person goes back whole, so
// a stop leaves whole ones and pressing again carries on. The hour counts from the batch's last thank-you, as Recent
// changes' does: a long list is marked over minutes, and its first ones must not be too late before its last.
async function unsendBatch({ query, unsend }, orgId, batchId, who = null) {
  const drafts = await query(`SELECT id, MAX(sent_at) OVER () > NOW() - INTERVAL '${UNDO_WINDOW_MINUTES} minutes' AS open
      FROM thank_you_drafts WHERE org_id=? AND sent_batch_id=? AND sent_at IS NOT NULL ORDER BY id`, [orgId, batchId]);
  const gone = { status: 404, body: { error: "not_found", sentence: "Those thank-yous are no longer marked sent." } };
  if (!drafts.length) return gone;
  if (!drafts[0].open) return { status: 409, body: { error: "too_late", sentence: "These were marked sent over an hour ago, so they stay sent. The timeline keeps the record." } };
  let back = 0;
  for (const d of drafts) {
    const r = await unsend(orgId, d.id, { who, anyAge: true });
    if (r.status === 200 && !r.body.alreadyWaiting) back++;
  }
  if (!back) return gone;   // somebody else's Undo got there first
  return { status: 200, body: { ok: true, back, sentence: `${back === 1 ? "The thank-you is" : `${n(back)} thank-yous are`} back in Drafts to review. Nothing was sent by Steward.` } };
}

module.exports = { batchSentence, stoppedSentence, auditWords, recentRows, unsendBatch };
