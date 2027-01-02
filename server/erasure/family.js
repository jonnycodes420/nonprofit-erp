// server/erasure/family.js · FIX-241. WHO AN ERASURE IS ABOUT: THE PERSON, AND EVERY RECORD MERGED INTO THEM.
//
// Merging two records keeps the second one, out of sight, so the merge can be undone. It is the same person, so an erasure takes it
// too, and whatever was merged into it before that. A merge somebody has since undone is two people again: the other one is never
// touched, and only this person's side of what the merge kept is cleared.
//
//   under()      the records merged into this one, newest first, however many merges deep
//   mergedAway() is this record itself inside another one that is still here? Then that one is erased, and this goes with it
//   take()       inside the erasure, once nobody else can merge or undo in this organization: the ids, their names and addresses
//   clear()      what the merges kept of them, and what they lent anybody else (lent.js). The ids and the list of rows moved stay
//   keepNo()     somebody marked do not email or do not contact: their addresses, on the do-not-email list
//   filesOf(), dropFiles()   the files on their notes and their photo, when nobody else's record has the same file. They are
//                marked past their keeping, and the one place that destroys a file (server/shared/assetStore.js) takes them
// `q(sql, params)` takes ? for each value, in the caller's transaction.
"use strict";
const { queryTx, runTx } = require("../../db");
const WHOSE = require("../core/whoseAddress");
const { erasedDay } = require("./erased");
const { orgDayOf } = require("../../shared/numbers/orgTime");
const { ASSET_RETENTION_DAYS } = require("../shared/assetStore");
const UNDO_DAYS = 30;   // a merge can be undone for this long (routes/dataHealth.js reads it here)
const STANDING = "m.undone_at IS NULL";
const low = v => String(v == null ? "" : v).trim().toLowerCase();

async function under(q, orgId, id) {
  return q(`WITH RECURSIVE t AS (
      SELECT m.id AS merge_id, m.merged_id AS id, m.created_at, 1 AS n FROM donor_merges m WHERE m.org_id = ? AND m.kept_id = ? AND ${STANDING}
      UNION ALL SELECT m.id, m.merged_id, m.created_at, t.n + 1 FROM t JOIN donor_merges m ON m.org_id = ? AND m.kept_id = t.id AND ${STANDING} WHERE t.n < 50)
    SELECT DISTINCT ON (t.created_at, t.id) t.merge_id, t.id, t.created_at, d.name, d.erased_at IS NOT NULL AS erased FROM t JOIN donors d ON d.id = t.id AND d.org_id = ?
     WHERE t.id <> ? ORDER BY t.created_at DESC, t.id`, [orgId, id, orgId, orgId, id]);
}
// What the Erase box says of them: the name, the day of the merge where the organization is, and whether it can still be undone.
// One erased already has no name left to say.
const said = (rows, timezone, now = Date.now()) => rows.filter(r => !r.erased).map(r => ({ name: r.name,
  on: erasedDay(orgDayOf(new Date(r.created_at), { timezone })), canUndo: now - new Date(r.created_at).getTime() < UNDO_DAYS * 86400000 }));
// The record it went into may have been deleted for good since. Then this one stands alone.
async function mergedAway(q, orgId, id) {
  const ends = (await WHOSE.follow(q, orgId, [id])).get(id).filter(x => x !== id);
  return ends.length > 0 && (await q("SELECT 1 AS x FROM donors WHERE org_id = ? AND id = ANY(?::text[]) LIMIT 1", [orgId, ends])).length > 0;
}

// A merge, its Undo and Split hold this same lock (routes/dataHealth.js), so none of them can finish between the family being read
// and the erasure being saved. The records are locked first and the merges read after, in a statement of their own.
async function take(client, orgId, donorId) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`merge:${orgId}`]);
  const q = (s, a) => queryTx(client, s, a);
  const [there] = await q("SELECT id, erased_at FROM donors WHERE id = ? AND org_id = ? FOR UPDATE", [donorId, orgId]);
  if (!there) return null;
  if (there.erased_at) return { already: true };
  if (await mergedAway(q, orgId, donorId)) return { mergedAway: true };
  const ids = [donorId, ...new Set((await under(q, orgId, donorId)).map(r => r.id))];
  const people = await q(`SELECT id, name, email, email2, household_id, photo_asset_id, do_not_email, do_not_contact FROM donors
     WHERE org_id = ? AND id = ANY(?::text[]) ORDER BY (id = ?) DESC, id FOR UPDATE`, [orgId, ids, donorId]);
  const before = await q(`SELECT kept_name AS a, merged_name AS b, kept_before ->> 'name' AS c, merged_before ->> 'name' AS d FROM donor_merges m
     WHERE m.org_id = ? AND m.kept_id = ANY(?::text[]) AND ${STANDING}`, [orgId, ids]);
  // One word alone ("Mary", "Hope") could be anybody, or not a name at all, so it is never looked for in other people's words when
  // they went by a fuller name too. Somebody whose only name is one word is looked for by it, unless a merge gave them that word.
  const said = [...new Set([...people.map(p => p.name), ...before.flatMap(r => [r.a, r.b, r.c, r.d])].map(n => String(n || "").trim()).filter(Boolean))], full = said.filter(n => /\s/.test(n));
  const alone = String(people[0].name || "").trim(), lent = before.some(r => low(r.d) === low(alone) && low(r.c) !== low(alone));
  const names = full.length ? full : alone && !lent ? [alone] : [];
  // Whose name each is, for what looks for one by itself: null for a record known only by such a word.
  const known = people.map(p => ({ ...p, name: names.includes(String(p.name || "").trim()) ? p.name : null })), has = known.map(p => String(p.name || "").trim());
  known.push(...names.filter(n => !has.includes(n)).map(name => ({ ...people[0], name })));
  // An address they have now is theirs. One they had before is too, unless somebody else has it (it may only have been typed on the
  // wrong person). As written in the row as well, in small letters: an older row may have a space beside it.
  const now = new Set(people.flatMap(p => [p.email, p.email2]).map(low).filter(Boolean));
  const old = (await WHOSE.everyAddress(q, orgId, ids)).filter(e => !now.has(e)), owners = await WHOSE.whose(q, orgId, old);
  const theirs = new Set([...now, ...old.filter(e => owners.has(e) && owners.get(e).every(id => ids.includes(id)))]);
  const emails = [...new Set([...theirs, ...people.flatMap(p => [p.email, p.email2]).filter(Boolean).map(e => String(e).toLowerCase())])];
  return { ids, people, known, names, emails, theirs, ...(await others(q, orgId, ids, names, emails)) };
}

// Who stays and could be taken for them: `shared`, addresses of theirs somebody staying has too; `near`, longer names with one of theirs inside ("Mary
// Ann Lee"); `living`, every name with a word of theirs in it; `namesakes`, the addresses of whoever has the same name or one of those longer ones.
async function others(q, orgId, ids, names, emails) {
  const has = await WHOSE.whose(q, orgId, [...new Set(emails.map(low))]), shared = new Set([...has].filter(([, who]) => who.some(id => !ids.includes(id))).map(([e]) => e));
  const words = [...new Set(names.flatMap(n => n.toLowerCase().split(/[^\p{L}\p{N}]+/u)).filter(Boolean))], out = { shared, near: [], living: new Set(), namesakes: new Set() };
  if (!words.length) return out;
  const find = require("./eraseWords").finder({ names });
  for (const r of await q(`SELECT name, email, email2 FROM donors WHERE org_id = ? AND id <> ALL(?::text[]) AND erased_at IS NULL AND name ~* ?
       AND NOT EXISTS (SELECT 1 FROM donor_merges m WHERE m.org_id = donors.org_id AND m.merged_id = donors.id AND m.undone_at IS NULL)`, [orgId, ids, `\\m(${words.join("|")})\\M`])) {
    const name = String(r.name).trim().replace(/\s+/g, " ");
    out.living.add(name.toLowerCase());
    if (!find.whole(name)) continue;
    out.near.push(name);
    for (const e of [r.email, r.email2].map(low)) if (e && !emails.includes(e)) out.namesakes.add(e);
  }
  return out;
}

async function keepNo(client, orgId, { people, theirs }) {
  const marked = people.filter(p => p.do_not_email === true || p.do_not_contact === true).map(p => p.id);
  if (!marked.length) return;
  const all = (await WHOSE.everyAddress((s, a) => queryTx(client, s, a), orgId, marked)).filter(e => theirs.has(e));
  if (all.length) await require("../core/unsubscribed").keep(client, orgId, all, "erasure");
}

async function clear(client, orgId, ids, erasedName) {
  const mine = side => `${side}_id = ANY(?::text[])`;
  await require("./lent").takeBack((sql, args) => queryTx(client, sql, args), orgId, ids);   // while they were one record, somebody else's history wrote down what was theirs
  await runTx(client, `UPDATE donor_merges SET
      kept_name = CASE WHEN ${mine("kept")} THEN ? ELSE kept_name END, kept_before = CASE WHEN ${mine("kept")} THEN '{}'::jsonb ELSE kept_before END,
      merged_name = CASE WHEN ${mine("merged")} THEN ? ELSE merged_name END, merged_before = CASE WHEN ${mine("merged")} THEN '{}'::jsonb ELSE merged_before END,
      set_aside = '[]'::jsonb, choices = NULL, reasons = NULL, gift_undo = NULL, from_trash = NULL, kept_after = NULL
    WHERE org_id = ? AND (${mine("kept")} OR ${mine("merged")})`, [ids, erasedName, ids, ids, erasedName, ids, orgId, ids, ids]);
}

// One file added to two people's notes is stored once, so it goes when the last row that has it does. Read before the rows lose it.
const FILES = () => Object.fromEntries(Object.entries(require("./personTables").FILES).filter(([, f]) => f[0]));
const filesOf = async (client, orgId, { ids, people }) => [...new Set([...people.map(p => p.photo_asset_id),
  ...(await queryTx(client, Object.entries(FILES()).map(([t, [who, file]]) => `SELECT ${file} AS f FROM ${t} WHERE org_id = ? AND ${who} = ANY(?::text[])`).join(" UNION "),
    Object.keys(FILES()).flatMap(() => [orgId, ids]))).map(r => r.f)].filter(Boolean))];
const dropFiles = async (client, orgId, files) => files.length ? (await runTx(client, `UPDATE portal_assets a SET deleted_at = NOW() - INTERVAL '${ASSET_RETENTION_DAYS + 1} days'
    WHERE a.org_id = ? AND a.id = ANY(?::text[])
      AND NOT EXISTS (SELECT 1 FROM donors d WHERE d.org_id = a.org_id AND d.photo_asset_id = a.id)
      ${Object.entries(require("./personTables").FILES).map(([t, f]) => `AND NOT EXISTS (SELECT 1 FROM ${t} x WHERE x.org_id = a.org_id AND ${f[1]} = a.id)`).join(" ")}`, [orgId, files])).changes : 0;

const namesOf = async (step, orgId, ids) => (await step("SELECT name FROM donors WHERE org_id = $1 AND id = ANY($2::text[])", [orgId, ids])).rows.map(r => r.name);

module.exports = { UNDO_DAYS, namesOf, under, said, mergedAway, take, keepNo, clear, filesOf, dropFiles };
