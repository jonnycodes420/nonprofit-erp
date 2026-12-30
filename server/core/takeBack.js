// server/core/takeBack.js · FIX-240. WHAT AN UNDO ASKS OF THE ROWS IT TAKES BACK.
//
// Steward's Undo (server/atlas/undo.js) removes a row it made or puts a row's columns back. Before it does, it asks here
// whether the row is still what Steward wrote. Each table's product answers for its own rows (wire(), loaded by
// server/boot/signalReaders.js); what Core owns is answered below.
//
//   part(name)       a product's own reader or writer, by name
//   touched(...)     has somebody worked with this row since
//   rowOf, remove, putBack   one row, by its id, of the tables on the list and no other
"use strict";
const { query, run } = require("../db/query");
const { isOrganization } = require("../../shared/numbers/isOrganization");

const PARTS = {}, TOUCHED = {};
// { parts: { name: fn }, touched: { table: row => true when somebody changed it since, … } }
function wire({ parts = {}, touched = {} }) { Object.assign(PARTS, parts); Object.assign(TOUCHED, touched); }
const load = () => require("../boot/signalReaders");
function part(name) {
  if (!PARTS[name]) load();
  if (!PARTS[name]) throw new Error(`takeBack: nothing answers for "${name}"`);
  return PARTS[name];
}

// The tables whose rows Steward's own actions write, and nothing else, so a ledger row can never name another.
const TABLES = new Set(["agent_drafts", "tasks", "interactions", "threads", "volunteer_notes", "volunteer_applications", "volunteer_records",
  "volunteer_shifts", "volunteer_signups", "event_attendees", "merge_proposals", "donors", "gifts", "cultivation_plans"]);
const table = t => { if (!TABLES.has(t)) throw new Error(`takeBack: ${t} is not on the list`); return t; };
const plain = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

const rowOf = async (t, orgId, id) => (await query(`SELECT * FROM ${table(t)} WHERE id=? AND org_id=?`, [id, orgId]))[0] || null;
const remove = (t, orgId, id) => run(`DELETE FROM ${table(t)} WHERE id=? AND org_id=?`, [id, orgId]);
async function putBack(t, orgId, id, cols) {
  const names = Object.keys(cols);
  if (names.some(c => !/^[a-z_0-9]+$/.test(c))) throw new Error("takeBack: a column's name");
  if (names.length) await run(`UPDATE ${table(t)} SET ${names.map(c => `${c}=?`).join(", ")} WHERE id=? AND org_id=?`,
    [...names.map(c => (cols[c] && typeof cols[c] === "object" ? JSON.stringify(cols[c]) : cols[c])), id, orgId]);
}

// Two values as they are kept: a list written as text is the list, and a number written as text is the number beside a number.
// Beside other text it is text: a zip of 2139 put right to 02139 is a change.
function kept(v) {
  let x = plain(v);
  if (typeof x === "string" && /^[[{]/.test(x)) { try { x = JSON.parse(x); } catch { /* words that start so */ } }
  return x === undefined || x === "" ? null : x;
}
function same(a, b) {
  let x = kept(a), y = kept(b);
  const num = v => (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v);
  if (typeof x === "number") y = num(y); else if (typeof y === "number") x = num(x);
  return JSON.stringify(x) === JSON.stringify(y);
}
// Has somebody worked with a row Steward made: its table's own answer (a next step closed, a line edited).
const touched = async (t, orgId, row) => { load(); return TOUCHED[t] ? !!(await TOUCHED[t](row, orgId)) : false; };

// ── What Core owns ──
// Who is in a group, and when they came in. An answer of no time is a membership from before the column.
const memberOf = async (orgId, groupId, donorId) => (await query("SELECT group_id, donor_id, added_by, added_by_name, added_at FROM group_members WHERE org_id=? AND group_id=? AND donor_id=?", [orgId, groupId, donorId]))[0] || null;
// Back on the list as they were, with the day they were added, and no journey: they never really left.
const memberBack = (orgId, groupId, donorId, was) => run(`INSERT INTO group_members (org_id, group_id, donor_id, added_by, added_by_name, added_at) VALUES (?,?,?,?,?,COALESCE(?::timestamptz, NOW()))
  ON CONFLICT (group_id, donor_id) DO NOTHING`, [orgId, groupId, donorId, was.added_by || null, was.added_by_name || null, was.added_at || null]);
// A line the change itself wrote on the timeline, between two moments: `is` is what its metadata says of the change.
const linesOf = async (orgId, donorId, { type = null, is, from, to }) => (await query(`SELECT id FROM interactions WHERE org_id=? AND donor_id=? AND (?::text IS NULL OR type=?) AND metadata @> ?::jsonb
   AND created_at >= ?::timestamptz AND created_at <= ?::timestamptz`, [orgId, donorId, type, type, JSON.stringify(is), from, to])).map(r => r.id);
const dropLines = (orgId, ids) => (ids.length ? run("DELETE FROM interactions WHERE org_id=? AND id = ANY(?::text[])", [orgId, ids]) : null);
const household = async (orgId, id) => (await query("SELECT id, primary_donor_id, (SELECT COALESCE(array_agg(d.id), '{}') FROM donors d WHERE d.org_id=h.org_id AND d.household_id=h.id AND d.deleted_at IS NULL) AS members FROM households h WHERE h.id=? AND h.org_id=?", [id, orgId]))[0] || null;
// What to call each of them in a sentence: a person by their first name, an organization by all of it.
const calledOf = async (orgId, ids) => new Map((ids.length ? await query("SELECT id, name, kind FROM donors WHERE org_id=? AND id = ANY(?::text[])", [orgId, ids]) : [])
  .map(d => [d.id, isOrganization(d) ? d.name : String(d.name || "").trim().split(/\s+/)[0] || "them"]));
// To the microsecond, as the database keeps it: a Date is cut to the millisecond, and a line written in that same one would be after it.
const now = async () => (await query("SELECT to_jsonb(NOW()) #>> '{}' AS at"))[0].at;

wire({ touched: {
  interactions: async (r, orgId) => !!r.edited_at || part("closesOn")(orgId, r.id),   // edited, or a next step was finished on it since
} });

module.exports = { wire, part, rowOf, remove, putBack, same, kept, touched, memberOf, memberBack, linesOf, dropLines, household, calledOf, now };
