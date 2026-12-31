// server/webhooks/markUnsubscribed.js · FIX-146. AN UNSUBSCRIBE STAYS WITH THE PERSON, NOT ONLY WITH THE ADDRESS.
//
// The unsubscribe page saved the address and marked nobody, so a merge, or any change of email, made somebody who had said stop
// mailable again. It now sets do_not_email too, inside the same transaction as the saved address (unsubscribe.js). A merge
// carries that mark and its Undo keeps it (server/dataHealth/mergeMarks.js); a change of email leaves it alone.
//
// Who it marks is server/core/whoseAddress.js: whoever has the address, or, when nobody does now, whoever had it. In that
// organization only, never an erased person. Receipts, year-end statements and failed-card notices don't read this mark
// (DONOR_MAIL_POLICY).
//
// `system:unsubscribe` in a person's history (person_changes) is how FIX-123 will know the person said it, not the staff. Somebody
// who was marked already gets no such line: there was nothing to change. So what they said is kept on them too, either way (ownNo.js).
"use strict";
const { queryTx } = require("../../db");
const { whose } = require("../core/whoseAddress");

const WHO = "system:unsubscribe";

// `email` is lower case. Returns { ids: everybody it is about, marked: those on file who weren't marked before,
// newly: the same with those in the Trash, said: the rows that keep it (FIX-123), changed: when their mark, or who they are one record with, last changed }.
async function markUnsubscribed(client, orgId, email) {
  const q = (s, a) => queryTx(client, s, a), find = async () => (await whose(q, orgId, [email])).get(email.trim()) || [];
  const hold = ids => q("SELECT id FROM donors WHERE org_id=? AND id = ANY(?) ORDER BY id FOR UPDATE", [orgId, ids]);
  // Held, then asked again: a merge or an Undo already at work on one of them has finished by the second answer.
  const first = await find();
  if (first.length) await hold(first);
  const ids = await find();
  if (!ids.length) return { ids: [], marked: [], newly: [], changed: null };
  const marked = await q(`/*steward who=${WHO} row= */ UPDATE donors SET do_not_email=true, updated_at=NOW()
      WHERE org_id=? AND id = ANY(?) AND COALESCE(do_not_email, false)=false AND erased_at IS NULL RETURNING id, deleted_at`, [orgId, ids]);
  // A file may have marked them already. They have said it themselves now, so undoing that import leaves it.
  await require("../core/importPeople").saidThemselves(q, orgId, ids, "do_not_email", WHO);
  const [{ at: changed }] = await q(`SELECT GREATEST((SELECT MAX(created_at) FROM person_changes WHERE org_id=? AND donor_id = ANY(?) AND jsonb_exists(after, 'do_not_email')),
      (SELECT MAX(created_at) FROM donor_merges WHERE org_id=? AND kept_id = ANY(?) AND undone_at IS NULL))::text AS at`, [orgId, ids, orgId, ids]);
  const said = await require("../core/ownNo").write(q, orgId, ids);   // FIX-123
  return { ids, changed, said, newly: marked.map(d => d.id), marked: marked.filter(d => !d.deleted_at).map(d => d.id) };
}

module.exports = { markUnsubscribed, WHO };
