// server/insights/peopleParts.js · LOAD-2 item 2. A PROFILE READS ITS PERSON, NOT THE WHOLE ORG'S INSIGHTS.
//
// The stored Insights answer (store.js) is one JSON text for the org: 36 MB on a 25,000-person org. A profile shows
// one person's line of it, and to find it the web process fetched and parsed all 36 MB, once for every build and so
// after every gift. Nothing else the web does can run while it parses: on the nightly load those parses, and the
// memory they threw away, held every request up for as long as a second at a time.
//
// So the build also writes the same answer cut up, in stored_insights_parts:
//   part -1      the answer without its cards and units (the deck, the totals, the ladder): Home's read of the deck;
//   part 0..n-1  the people, shared out by id: each person's giving unit and their one next move (insights.js
//                movesByPerson, the rule nextMoveFor is), with the coverage and major line the profile prints.
// Both tables are written by one statement and carry one built_at, and a part is read only when its built_at is the
// answer's: a part can't be older or newer than the answer it was cut from. Where there are none (an answer stored by
// the code before this, or one written another way), the whole answer is read and cut here, as before.
"use strict";
const { query, run, withClient } = require("../../db");
const I = require("./insights");

// FIX-304: 25 people, about 28 KB: a page reads its person's part three times, and at 300 it parsed 324 KB each time. Each
// answer says how many parts it was cut into, so one stored with the old size reads as it did until its next build.
const PER_PART = 25, MAX_PARTS = 1200;
const HEAD = -1;

async function ensure() {
  await query(`CREATE TABLE IF NOT EXISTS stored_insights_parts (
      org_id TEXT NOT NULL,
      as_of TEXT NOT NULL,
      part INTEGER NOT NULL,
      parts INTEGER NOT NULL,
      built_at TIMESTAMPTZ NOT NULL,
      body TEXT NOT NULL,
      PRIMARY KEY (org_id, as_of, part))`);
  // SECURE-3: locked like every public table (dbLock re-checks on each boot).
  await query(`ALTER TABLE stored_insights_parts ENABLE ROW LEVEL SECURITY`);
  // Both bodies are megabytes written once per build: lz4 packs them several times faster than Postgres's default. A
  // database built without lz4 refuses, and keeps the default. Looked up first, so a boot that finds it set takes no lock.
  for (const t of ["stored_insights", "stored_insights_parts"]) {
    const [c] = await query(`SELECT attcompression::text AS c FROM pg_attribute WHERE attrelid = ?::regclass AND attname = 'body'`, [`public.${t}`]);
    if (!c || c.c === "l") continue;
    await withClient(async k => {
      await k.query(`SET lock_timeout = '1s'`);
      try { await k.query(`ALTER TABLE ${t} ALTER COLUMN body SET COMPRESSION lz4`); } catch { /* not built in, or busy: the default */ }
      finally { await k.query(`RESET lock_timeout`).catch(() => {}); }
    });
  }
}

// A person's number, the same in every process: which part they are in is this, modulo how many parts there are.
function numberOf(id) {
  let h = 2166136261;
  for (const ch of String(id)) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
  return h & 0x7fffffff;
}

// The answer, cut up: [{ part, parts, body }].
function cut(result) {
  const { cards, units, ...head } = result;
  const people = new Map();
  for (const u of units || []) for (const id of u.ids || []) if (!people.has(id)) people.set(id, { u });
  for (const [id, m] of I.movesByPerson(result)) (people.get(id) || people.set(id, {}).get(id)).m = m;
  const parts = Math.max(1, Math.min(MAX_PARTS, Math.ceil(people.size / PER_PART)));
  const bins = Array.from({ length: parts }, () => ({}));
  for (const [id, p] of people) bins[numberOf(id) % parts][id] = p;
  const top = { asOf: result.asOf, coverage: result.coverage, majorLine: result.majorLine };
  return [{ part: HEAD, parts, body: JSON.stringify({ ...head, cards: [], units: [] }) },
    ...bins.map((b, part) => ({ part, parts, body: JSON.stringify({ ...top, people: b }) }))];
}

// The INSERT that stores them, to follow a WITH clause `main` that returns the answer's org_id, as_of and built_at.
function insertSql(pieces) {
  return { sql: `INSERT INTO stored_insights_parts (org_id, as_of, part, parts, built_at, body)
      SELECT main.org_id, main.as_of, p.part, p.parts, main.built_at, p.body FROM main, (VALUES ${pieces.map(() => "(?::int, ?::int, ?::text)").join(", ")}) AS p(part, parts, body)
      ON CONFLICT (org_id, as_of, part) DO UPDATE SET parts = EXCLUDED.parts, built_at = EXCLUDED.built_at, body = EXCLUDED.body`,
    args: pieces.flatMap(p => [p.part, p.parts, p.body]) };
}
const tidy = (orgId, day, parts, before) => run(`DELETE FROM stored_insights_parts WHERE org_id = ? AND ((as_of = ? AND part >= ?) OR as_of < ?)`, [orgId, day, parts, before]);

// The parts of the answer `row` (its as_of and built_at) that hold `ids`, or null when they are not the answer's own.
async function partsFor(orgId, row, ids) {
  const want = [...new Set(ids.map(numberOf))];
  const rows = await query(
    `SELECT part, parts, body FROM stored_insights_parts
      WHERE org_id = ? AND as_of = ? AND built_at = ?::timestamptz
        AND part IN (SELECT x % p.parts FROM unnest(?::int[]) AS x, (SELECT parts FROM stored_insights_parts WHERE org_id = ? AND as_of = ? AND part = ${HEAD}) p)`,
    [orgId, row.as_of, row.built_at, want, orgId, row.as_of]);
  if (!rows.length || new Set(want.map(n => n % rows[0].parts)).size !== rows.length) return null;
  return rows.map(r => JSON.parse(r.body));
}

// What a read of some people answers: { asOf, coverage, majorLine, unitOf(id), moveOf(id), units }.
function shape(top, units, moves) {
  const list = [...new Map([...units.values()].map(u => [u.key, u])).values()];
  return { asOf: top.asOf, coverage: top.coverage, majorLine: top.majorLine, units: list,
    unitOf: id => units.get(id) || null, moveOf: id => moves.get(id) || null };
}
function fromParts(bodies, ids) {
  const units = new Map(), moves = new Map();
  for (const b of bodies) for (const id of ids) { const p = Object.prototype.hasOwnProperty.call(b.people, id) ? b.people[id] : null; if (p && p.u) units.set(id, p.u); if (p && p.m) moves.set(id, p.m); }
  return shape(bodies[0], units, moves);
}
function fromWhole(result, ids) {
  const want = new Set(ids), units = new Map(), moves = new Map();
  for (const u of result.units || []) for (const id of u.ids || []) if (want.has(id)) units.set(id, u);
  for (const id of want) { const m = I.nextMoveFor(result, id); if (m) moves.set(id, m); }
  return shape(result, units, moves);
}

// The answer without its cards and units, parsed once per build.
const HEADS = new Map();   // org|asOf -> { builtAt, head }
async function headOf(orgId, row) {
  const k = `${orgId}|${row.as_of}`, had = HEADS.get(k);
  if (had && had.builtAt === row.built_at) return had.head;
  const [r] = await query(`SELECT body FROM stored_insights_parts WHERE org_id = ? AND as_of = ? AND part = ${HEAD} AND built_at = ?::timestamptz`, [orgId, row.as_of, row.built_at]);
  if (!r) return null;
  const head = JSON.parse(r.body);
  for (const o of HEADS.keys()) if (o.startsWith(`${orgId}|`)) HEADS.delete(o);   // one day's answer per org
  HEADS.set(k, { builtAt: row.built_at, head });
  return head;
}

module.exports = { ensure, cut, insertSql, tidy, partsFor, fromParts, fromWhole, headOf, numberOf, HEAD };
