// server/dataHealth/mergeGiftRows.js · FIX-249, FIX-251. WHAT WAS WRITTEN WHILE TWO PEOPLE WERE ONE, AND WHO IT GOES BACK TO.
//
// A merge's Undo puts back the rows the merge moved, by the ids it kept (donor_merges.moved). Two kinds of row are not on that list:
//   follow(...)  rows about a gift that goes back, written since: its refunds, and the books lines, timeline lines, receipts,
//                thank-you drafts and tribute notices of both. Left on the kept person, one Lifetime is short by the refund and the
//                other is over by it. Anything not tied to one of those gifts (a call, a note, a new gift) stays where it is.
//   join(...)    a row given, after the merge, to somebody it took away (a deleted gift put back, a gift saved from a page that was
//                still open). It joins the list of every merge between them and the one kept, so undoing those takes it back too.
// Both run inside the caller's transaction, with the people held.
"use strict";

const ABOUT_GIFT = ["fin_transactions", "interactions", "receipts", "tribute_notices"];

// After the moved rows went back. `m` is the merge. -> gifts whose waiting thank-you moved with them, for lettersAgain().
async function follow(q, orgId, m) {
  const mv = (m.moved || []).find(x => x.table === "gifts" && x.column === "donor_id");
  if (!mv || !mv.ids || !mv.ids.length) return [];
  const back = (await q("SELECT id FROM gifts WHERE org_id = ? AND donor_id = ? AND id = ANY(?::text[])", [orgId, m.merged_id, mv.ids])).map(r => r.id);
  if (!back.length) return [];
  const refunds = (await q("UPDATE gifts SET donor_id = ? WHERE org_id = ? AND donor_id = ? AND refund_of = ANY(?::text[]) RETURNING id", [m.merged_id, orgId, m.kept_id, back])).map(r => r.id);
  const ids = [...back, ...refunds];
  for (const t of ABOUT_GIFT) await q(`UPDATE ${t} SET donor_id = ? WHERE org_id = ? AND donor_id = ? AND gift_id = ANY(?::text[])`, [m.merged_id, orgId, m.kept_id, ids]);
  // A letter that also thanks for a gift the kept person gave stays with them.
  const letters = await q(`UPDATE thank_you_drafts SET donor_id = ? WHERE org_id = ? AND donor_id = ? AND gift_id = ANY(?::text[]) AND COALESCE(also_gift_ids, '{}') <@ ?::text[]
      RETURNING gift_id, sent_at, skipped_at`, [m.merged_id, orgId, m.kept_id, ids, ids]);
  return letters.filter(l => !l.sent_at && !l.skipped_at).map(l => l.gift_id);
}
// A thank-you step the merge had set aside, for a gift deleted since: the delete could not close it, so it is closed as it comes back.
async function stepsOfGone(run, orgId, m) {
  const mv = (m.moved || []).find(x => x.table === "gifts" && x.column === "donor_id"), ids = (mv && mv.ids) || [];
  if (!ids.length) return;
  const gone = "= ANY(?::text[]) AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.id =";
  await run(`UPDATE tasks t SET voided_at = NOW(), voided_reason = 'gift_deleted', updated_at = NOW() WHERE t.org_id = ? AND t.donor_id = ? AND t.voided_at IS NULL AND COALESCE(t.done, 0) = 0 AND t.source_gift_id ${gone} t.source_gift_id)`, [orgId, m.merged_id, ids]);
  await run(`UPDATE threads t SET closed_at = NOW(), close_kind = 'dismissed', close_reason = 'gift_deleted' WHERE t.org_id = ? AND t.donor_id = ? AND t.closed_at IS NULL AND t.opening_gift_id ${gone} t.opening_gift_id)`, [orgId, m.merged_id, ids]);
}
// Once it is saved: a thank-you that waits greets whoever it is from now.
const lettersAgain = (orgId, giftIds) => require("../donors/moveGift").redraft(orgId, giftIds || []).catch(e => console.error("[merge] letters:", e.message));

// The merges that still stand between `from` and the one kept, in order, each held.
async function standing(q, orgId, from) {
  const out = [];
  for (let at = from; at && out.length < 50; at = out[out.length - 1].kept_id) {
    const [m] = await q("SELECT id, kept_id, merged_id, created_at FROM donor_merges WHERE org_id = ? AND merged_id = ? AND undone_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE", [orgId, at]);
    if (!m) break;
    out.push(m);
  }
  return out;
}
// One more row on one merge's own list.
async function list(q, run, orgId, mergeId, table, rowIds, column) {
  const [m] = await q("SELECT moved FROM donor_merges WHERE id = ? AND org_id = ?", [mergeId, orgId]), moved = m.moved || [];
  let mv = moved.find(x => x.table === table && x.column === column);
  if (!mv) moved.push(mv = { table, column });
  mv.ids = mv.ids || [];
  const add = [].concat(rowIds).filter(id => !mv.ids.includes(id));
  if (!add.length) return;
  mv.ids.push(...add);
  await run("UPDATE donor_merges SET moved = ?::jsonb WHERE id = ? AND org_id = ?", [JSON.stringify(moved), mergeId, orgId]);
}
// `rowIds`: one id, or several.
async function join(q, run, orgId, from, table, rowIds, column = "donor_id") {
  for (const m of await standing(q, orgId, from)) await list(q, run, orgId, m.id, table, rowIds, column);
}
// A credit from `a`'s gift to `b`, who are one person now: set aside on the merge that made them one, for its Undo, as that merge would
// have done. The merges that had already taken `b` somewhere by then list it too, so undoing those carries it on.
async function setAside(q, run, orgId, a, b, { table, why, row }) {
  const pa = await standing(q, orgId, a), pb = await standing(q, orgId, b);
  const at = [b, ...pb.map(m => m.kept_id)].find(id => id === a || pa.some(m => m.kept_id === id));
  if (!at) return;
  const upTo = p => p.slice(0, p.findIndex(m => m.kept_id === at) + 1), toA = upTo(pa), toB = upTo(pb);
  const last = [toA[toA.length - 1], toB[toB.length - 1]].filter(Boolean).sort((x, y) => new Date(y.created_at) - new Date(x.created_at))[0];
  const before = toB.filter(m => m !== last), entry = { table, why, row: { ...row, donor_id: before.length ? before[before.length - 1].kept_id : b } };
  const [m] = await q("SELECT set_aside FROM donor_merges WHERE id = ? AND org_id = ?", [last.id, orgId]);
  await run("UPDATE donor_merges SET set_aside = ?::jsonb WHERE id = ? AND org_id = ?", [JSON.stringify([...(m.set_aside || []), entry]), last.id, orgId]);
  for (const x of before) await list(q, run, orgId, x.id, table, row.id, "donor_id");
}

// FIX-251: a gift or pledge about to be saved for somebody the merge took away (req.followed, middleware/mergedGuard.js). Called with the
// id it will have, before it is saved: a save that then fails leaves an id that names nothing, and an Undo passes over it.
async function joinSaved(req, table, rowId) {
  const f = req.followed && req.followed.person;
  if (!f || !rowId) return;
  const { withTransaction, queryTx, runTx } = require("../../db");
  await withTransaction(c => join((s, a) => queryTx(c, s, a), (s, a) => runTx(c, s, a), req.user.orgId, f.from, table, rowId));
}

module.exports = { follow, stepsOfGone, lettersAgain, join, setAside, joinSaved };
