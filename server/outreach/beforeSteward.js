// server/outreach/beforeSteward.js · FIX-63 item 5. THANK-YOU DRAFTS FOR GIFTS FROM BEFORE STEWARD.
//
// Fleet (16 to 17 Dec): "Thank-you queue: the first drafts are for gifts from 2016." A gift typed in late, or drafted for
// on purpose, left a ready draft whatever its date, and the list put the largest first. A draft is READY now only when its
// gift is dated on or after the day the organization started with Steward (shared/numbers/thankBacklog.js READY). The rest
// are kept here: one collapsed section, "From before you used Steward", with how many, what they come to, and one Clear.
//
// Clear sets them aside the way Not sending this does (skipped and archived, with who), as one batch tagged on
// sent_batch_id, so one Undo puts them all back: from the toast, or from Recent changes for 30 days. Nothing is sent,
// and no gift is marked thanked.
"use strict";
const TB = require("../../shared/numbers/thankBacklog");
const LIST_DAYS = 30;
const PREFIX = "tybs";   // a batch of cleared old drafts; a Mark sent batch is "tyb_"
const many = n => `${Number(n).toLocaleString("en-US")} ${Number(n) === 1 ? "thank-you" : "thank-yous"}`;
const LABEL = "From before you used Steward";

// SQL: the old drafts are listed once, then set aside. Written as `t.id IN (SELECT …)`, a database with old statistics on the
// drafts worked the list out again for every draft: 5,000 drafts passed the 10 s limit (FIX-126 review).
// Values: the org (HELD_DRAFTS), the org, since, who (id, name, twice over), the batch, the org.
const CLEAR = `WITH ${TB.HELD_DRAFTS},
     old_drafts AS MATERIALIZED (SELECT o.id FROM thank_you_drafts o ${TB.OF_DRAFT("o", "g", "d")} WHERE o.org_id = ? AND ${TB.BEFORE("o", "g", "d", TB.IS_HELD("o", "g"))})
     UPDATE thank_you_drafts t SET skipped_at = NOW(), skipped_by = ?, skipped_by_name = ?, archived_at = NOW(), archived_by = ?, archived_by_name = ?, sent_batch_id = ?
      WHERE t.org_id = ? AND t.skipped_at IS NULL AND t.id = ANY(ARRAY(SELECT od.id FROM old_drafts od)) RETURNING t.id`;

// Set aside every open draft for a gift dated before `since`: { cleared, batchId, sentence, undo }.
async function clear({ query, newId }, orgId, since, who) {
  const batchId = newId(PREFIX);
  const rows = await query(CLEAR, [orgId, orgId, since, who.id, who.name, who.id, who.name, batchId, orgId]);
  if (!rows.length) return { cleared: 0, sentence: "No draft from before you used Steward was waiting." };
  return { cleared: rows.length, batchId, sentence: `Cleared ${many(rows.length)} from before you used Steward. Steward sent nothing.`,
    undo: { method: "POST", path: `/thank-yous/before/${encodeURIComponent(batchId)}/restore` } };
}

// The batch's Undo: each draft waits where it did. One restored or sent on its own since is left as it is.
async function restore({ query }, orgId, batchId) {
  if (!String(batchId).startsWith(PREFIX + "_")) return { status: 404, body: { error: "not_found", sentence: "Those drafts were not found." } };
  const rows = await query(
    `UPDATE thank_you_drafts SET skipped_at = NULL, skipped_by = NULL, skipped_by_name = NULL, archived_at = NULL, archived_by = NULL, archived_by_name = NULL, sent_batch_id = NULL
      WHERE org_id = ? AND sent_batch_id = ? AND sent_at IS NULL AND skipped_at IS NOT NULL RETURNING id`, [orgId, batchId]);
  if (!rows.length) return { status: 404, body: { error: "not_found", sentence: "Those drafts are already back." } };
  return { status: 200, body: { ok: true, back: rows.length, sentence: `${many(rows.length)} from before you used Steward ${rows.length === 1 ? "is" : "are"} back.` } };
}

// Recent changes: each Clear she made in the last 30 days that still stands.
async function recentRows(query, orgId, userId) {
  const rows = await query(
    `SELECT sent_batch_id AS id, COUNT(*)::int AS n, MAX(skipped_at) AS at FROM thank_you_drafts
      WHERE org_id = ? AND skipped_by = ? AND sent_batch_id LIKE '${PREFIX}\\_%' AND sent_at IS NULL AND skipped_at > NOW() - INTERVAL '${LIST_DAYS} days'
      GROUP BY sent_batch_id ORDER BY MAX(skipped_at) DESC LIMIT 20`, [orgId, userId]);
  return rows.map(b => ({ id: "tybs:" + b.id, kind: "thank_you_cleared", at: b.at, sentence: `Cleared ${many(b.n)} from before you used Steward.`,
    until: new Date(new Date(b.at).getTime() + LIST_DAYS * 864e5).toISOString(), undoLabel: "Bring back",
    undo: { method: "POST", path: `/thank-yous/before/${encodeURIComponent(b.id)}/restore`, body: {} } }));
}

module.exports = { clear, restore, recentRows, LABEL, PREFIX };
