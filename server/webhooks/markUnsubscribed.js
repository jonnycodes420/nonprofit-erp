// server/webhooks/markUnsubscribed.js · FIX-146. AN UNSUBSCRIBE STAYS WITH THE PERSON, NOT ONLY WITH THE ADDRESS.
//
// The unsubscribe page saved the address and marked nobody, so a merge, or any change of email, made somebody who had said stop
// mailable again. It now sets do_not_email too, inside the same transaction as the saved address (unsubscribe.js). A merge
// carries that mark and its Undo keeps it (server/dataHealth/mergeMarks.js); a change of email leaves it alone.
//
// Who it marks, in that organization only:
//   · everybody whose main email it is, in the Trash too, so Restore doesn't lose it. Two people at one address are both marked:
//     both are stopped already, because the address is;
//   · the record that person was merged into, when the link went to an address the merge put away;
//   · when it is nobody's main email now, whoever on file lists it as their second: an old link, pressed after they moved.
// Never an erased person. Receipts, year-end statements and failed-card notices don't read this mark (DONOR_MAIL_POLICY).
//
// `system:unsubscribe` in a person's history (person_changes) is how FIX-123 will know the person said it, not the staff.
"use strict";
const { queryTx } = require("../../db");

const WHO = "system:unsubscribe";

// `email` is lower case. Returns { ids: everybody it is about, marked: those on file who weren't marked before }.
async function markUnsubscribed(client, orgId, email) {
  const q = (s, a) => queryTx(client, s, a);
  // Written as the two indexes are: idx_donors_lower_email (on file), donors_deleted_email (in the Trash, or merged away).
  let at = (await q(`SELECT id, true AS live FROM donors WHERE org_id=? AND LOWER(email)=? AND deleted_at IS NULL AND erased_at IS NULL
      UNION ALL SELECT id, false FROM donors WHERE org_id=? AND LOWER(TRIM(email))=? AND deleted_at IS NOT NULL AND erased_at IS NULL`, [orgId, email, orgId, email]));
  if (!at.some(d => d.live)) at = [...at, ...await q("SELECT id, true AS live FROM donors WHERE org_id=? AND LOWER(email2)=? AND deleted_at IS NULL AND erased_at IS NULL", [orgId, email])];
  if (!at.length) return { ids: [], marked: [] };
  // Held first, so a merge or an Undo already at work on one of them has finished before the next statement asks who was kept.
  await q("SELECT id FROM donors WHERE org_id=? AND id = ANY(?) ORDER BY id FOR UPDATE", [orgId, at.map(d => d.id)]);
  const ids = (await q(`WITH RECURSIVE them AS (
      SELECT UNNEST(?::text[]) AS id
      UNION SELECT m.kept_id FROM them t JOIN donor_merges m ON m.org_id=? AND m.merged_id=t.id AND m.undone_at IS NULL)
    SELECT id FROM them`, [at.map(d => d.id), orgId])).map(r => r.id);
  const marked = await q(`/*steward who=${WHO} row= */ UPDATE donors SET do_not_email=true, updated_at=NOW()
      WHERE org_id=? AND id = ANY(?) AND COALESCE(do_not_email, false)=false AND erased_at IS NULL RETURNING id, deleted_at`, [orgId, ids]);
  // A file may have marked them already. They have said it themselves now, so undoing that import leaves it.
  await require("../core/importPeople").saidThemselves(q, orgId, ids, "do_not_email", WHO);
  return { ids, marked: marked.filter(d => !d.deleted_at).map(d => d.id) };
}

module.exports = { markUnsubscribed, WHO };
