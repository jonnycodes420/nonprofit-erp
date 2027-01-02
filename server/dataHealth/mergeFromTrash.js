// server/dataHealth/mergeFromTrash.js · FIX-137. "BRING THEM BACK AND MERGE", AND THEY STAY IN THE TRASH UNTIL SHE PRESSES MERGE.
//
// The button used to restore somebody first and open the Merge screen second, so Cancel left two live records and the question
// was never asked again. Now nothing changes until Merge:
//   · compared()   the Merge screen's two records. One may be in the Trash only when it is the other's own Trash match
//                  (trashTwins, server/donors/trashTwin.js) and an admin is asking, as Restore needs. Decided here, on the
//                  server. The record is shown as it will be once back, with the household and links the delete took.
//   · bringBack()  inside the merge's own transaction, by the one door back (bringPeopleBack). A merge that is refused or
//                  fails takes it back with everything else.
//   · putBack()    inside the Undo's: the day they were deleted, and the same Trash row (who, when, why), open again.
//
// Two people the Undo leaves on file instead, because the Trash would hide or erase what nobody asked it to:
//   · it holds money it didn't have when it came back (typed since, or brought by another merge), or another merge into it
//     still stands, whose own Undo needs it on file. What it holds is compared, never dates: a gift another merge brought is
//     older than this one;
//   · their 30 days ran out while they were merged, so the Trash would delete them for good that night.
"use strict";

// Money hung on a person, by the row's id: a gift, and everything that promises, credits or repeats one.
const MONEY = [["gifts", "donor_id"], ["gift_soft_credits", "donor_id"], ["pledges", "donor_id"], ["recurring_subscriptions", "donor_id"], ["giving_recurring", "donor_id"],
  ["offline_recurring_plans", "donor_id"], ["planned_gifts", "donor_id"], ["memberships", "donor_id"], ["opportunities", "donor_id"], ["grants", "funder_donor_id"]];
const moneyOn = async (q, orgId, id) => (await q(MONEY.map(([t, c]) => `SELECT '${t}:' || id AS k FROM ${t} WHERE org_id=$1 AND ${c}=$2`).join(" UNION ALL "), [orgId, id])).map(r => r.k);

const parse = v => (typeof v === "string" ? JSON.parse(v) : v);
// Of two records, the one in the Trash, if it is the live one's match. `q` runs in the caller's transaction, if it has one.
async function matchInTrash(q, orgId, rows) {
  const gone = rows.filter(d => d.deleted_at), live = rows.find(d => !d.deleted_at);
  if (gone.length !== 1 || !live) return null;
  const twins = await require("../donors/trashTwin").trashTwins(q, orgId, live.id);
  return twins.some(t => t.trashedId === gone[0].id) ? gone[0] : null;
}

// The two records for the Merge screen, or fewer when one may not be shown. `counts(id)` is what would move.
async function compared(query, orgId, ids, isAdmin) {
  const rows = await query("SELECT * FROM donors WHERE org_id=? AND id = ANY(?)", [orgId, ids]);
  if (!rows.some(d => d.deleted_at)) return { rows, extra: {}, households: [] };
  const gone = rows.length === 2 && await isAdmin() ? await matchInTrash(query, orgId, rows) : null;
  if (!gone) return { rows: rows.filter(d => !d.deleted_at), extra: {}, households: [] };
  // As they will be once back (personLinks.giveLinks, householdTrash.bringBack): their household, their links to people who are live.
  const open = await query("SELECT row_data -> '__links' AS links FROM deleted_records WHERE org_id=? AND table_name='donors' AND record_id=? AND restored_at IS NULL AND row_data -> '__links' IS NOT NULL ORDER BY created_at DESC", [orgId, gone.id]);
  const links = open.map(o => parse(o.links)), home = links.map(l => l.household).find(Boolean) || null;
  const homes = home ? await query(`SELECT id, name FROM households WHERE org_id=? AND id=? UNION ALL
      SELECT record_id, row_data->>'name' FROM deleted_records WHERE org_id=? AND table_name='households' AND record_id=? AND restored_at IS NULL AND row_data->>'__emptied'='true' LIMIT 1`, [orgId, home, orgId, home]) : [];
  const rels = [...new Map(links.flatMap(l => l.relationships || []).map(r => [r.id, r])).values()];
  const ends = rels.length ? new Set((await query("SELECT id FROM donors WHERE org_id=? AND id = ANY(?) AND deleted_at IS NULL", [orgId, rels.flatMap(r => [r.donor_id_a, r.donor_id_b])])).map(d => d.id)) : new Set();
  const extra = {}, add = (k, n) => { if (n) extra[k] = n; };
  add("donor_relationships.donor_id_a", rels.filter(r => r.donor_id_a === gone.id && ends.has(r.donor_id_b)).length);
  add("donor_relationships.donor_id_b", rels.filter(r => r.donor_id_b === gone.id && ends.has(r.donor_id_a)).length);
  add("households.primary_donor_id", new Set(links.flatMap(l => l.primaryOf || [])).size);
  return { rows: rows.map(d => (d === gone ? { ...d, deleted_at: null, household_id: d.household_id || (homes[0] ? homes[0].id : null) } : d)), extra: { [gone.id]: extra }, households: homes };
}

// Both records of a merge, locked and as they are: { kept, merged, back }. Somebody deleted is nobody here (the merge refuses,
// as it always did), but for the live one's own match when the Merge screen's admin asked: they are brought back first.
async function lockPair(db, client, { orgId, keptId, mergedId, fromTrash }) {
  const read = () => db.queryTx(client, "SELECT id, to_jsonb(d.*) AS j FROM donors d WHERE org_id=? AND id = ANY(?) ORDER BY id FOR UPDATE", [orgId, [keptId, mergedId]]);
  let snap = await read();
  const back = fromTrash && snap.some(r => r.j.deleted_at) ? await bringBack(db, client, orgId, snap) : null;
  if (back) snap = await read();
  const live = id => snap.find(r => r.id === id && !r.j.deleted_at && !r.j.erased_at)?.j;   // FIX-241: nor anybody erased
  return { kept: live(keptId), merged: live(mergedId), back };
}

// Inside the merge: `snap` is [{ id, j }], both records locked. Returns what the Undo needs, or null when neither, or a
// record that may not be taken from the Trash, is in it (the merge then refuses, as it does for anybody deleted).
async function bringBack(db, client, orgId, snap) {
  const q = (s, a) => db.queryTx(client, s, a);
  const gone = await matchInTrash(q, orgId, snap.map(r => r.j));
  if (!gone) return null;
  const open = await q("SELECT id FROM deleted_records WHERE org_id=? AND table_name='donors' AND record_id=? AND restored_at IS NULL ORDER BY created_at DESC, id", [orgId, gone.id]);
  const back = await require("../donors/personTrash").bringPeopleBack(orgId, [gone.id], { client, exceptMerged: true });
  return back.length ? { id: gone.id, deletedAt: gone.deleted_at, rows: open.map(r => r.id), held: await moneyOn(q, orgId, gone.id) } : null;
}

// Inside the Undo, once everything is where it was. Returns { trashed } when they went back, else { stays: the audit line's words, why }.
async function putBack(db, client, orgId, m, who, later = false) {   // later: FIX-275, another merge into the same person is about to be made again
  const t = m.from_trash;
  if (!t || !t.id) return null;
  const q = (s, a) => db.queryTx(client, s, a), run = (s, a) => db.runTx(client, s, a);
  const T = require("../donors/trashList");
  const [{ out }] = await q(`SELECT ${T.LEAVES_ON("t")} <= NOW() AS out FROM (SELECT ?::timestamptz AS deleted_at) t`, [t.deletedAt]);
  if (out) return { stays: "Their 30 days in the Trash ran out while they were merged, so that record stays on file.", why: "its 30 days in the Trash ran out" };
  const had = new Set(t.held || []);
  if ((await moneyOn(q, orgId, t.id)).some(k => !had.has(k))) return { stays: "Money was added to the record from the Trash since the merge, so that record stays on file.", why: "money was added to it since the merge" };
  const [other] = await q("SELECT 1 AS n FROM donor_merges WHERE org_id=? AND kept_id=? AND id<>? AND undone_at IS NULL AND created_at > ? LIMIT 1", [orgId, t.id, m.id, m.created_at]);
  if (other || (later && t.id === m.kept_id)) return { stays: "Another record has been merged into the one from the Trash since, so that record stays on file.", why: "another record has been merged into it since" };
  const links = (await require("../donors/personLinks").takeLinks(db, client, orgId, [t.id])).get(t.id);
  await require("../donors/householdTrash").emptied(db, client, orgId, [links.household], who);
  await run("UPDATE donors SET deleted_at=?::timestamptz WHERE id=? AND org_id=?", [t.deletedAt, t.id, orgId]);
  const rows = await q("UPDATE deleted_records SET restored_at=NULL WHERE org_id=? AND table_name='donors' AND record_id=? AND id = ANY(?) RETURNING id, row_data", [orgId, t.id, t.rows]);
  // Their links go back on that row: what it already held, and any made while they were merged.
  const row = rows.find(r => r.id === t.rows[0]);
  if (row) {
    const data = parse(row.row_data), was = data.__links || { relationships: [], household: null, primaryOf: [] };
    const all = { relationships: [...new Map([...was.relationships, ...links.relationships].map(r => [r.id, r])).values()], household: links.household || was.household, primaryOf: [...new Set([...was.primaryOf, ...links.primaryOf])] };
    if (require("../donors/personLinks").hasLinks(all)) await run("UPDATE deleted_records SET row_data = row_data || jsonb_build_object('__links', ?::jsonb) WHERE id=? AND org_id=?", [JSON.stringify(all), row.id, orgId]);
  }
  return { trashed: t.id };
}

// Once saved: what Restore runs today for somebody it brought back, on the one record there is now (run on the merged one too,
// it wrote that record a new giving rhythm, and the Undo had nowhere to put the old one back), and what the Trash runs for somebody it took.
async function afterMerge(orgId, keptId, out) {
  if (!out.broughtBack) return;
  await require("../effects/afterChange").afterChange(orgId, [keptId], { door: "trash_restore" }).catch(e => console.error("[merge] restore:", e.message));
}
async function afterUndo(orgId, out) {
  if (out.trashed) await require("../donors/personTrash").afterTrashMove(orgId, [out.trashed], { door: "person_trash" });
}
// The Undo's line in the audit log: `said` is what mergeMarks.js kept.
const undoWords = out => ["Undid a merge into this record.", out.trashed ? "One record is back, and the other is in the Trash again, where it was." : "Both records are back.", out.stays, out.said].filter(Boolean).join(" ");

// What Undo says on screen, once, for the Merge window and Data Health (FIX-146 item 3; Jonathan approved the words).
//   t      what putBack returned: { trashed }, { why } when that record stays on file, or null
//   marks  what mergeMarks.js setSince kept: { both: the nos in words, deceased, changed }
const listed = w => (w.length < 2 ? w.join("") : `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}`);
function undoSentence(t, marks) {
  const where = t && t.trashed ? "One record is back, and the other is in the Trash again, where it was."
    : t && t.why ? `Both records are on file. The one that came from the Trash stays, because ${t.why}.`
      : marks.changed ? "Both records are back." : "Both records are back as they were.";
  return ["Undone.", where, marks.both.length && `Both are now marked ${listed(marks.both)}, because that was set while they were one record.`,
    marks.mailBack && "The address mail came back from is still marked.",
    marks.deceased && "The record you kept is still marked deceased."].filter(Boolean).join(" ");
}

module.exports = { undoSentence, compared, lockPair, putBack, afterMerge, afterUndo, undoWords };
