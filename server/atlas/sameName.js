// server/atlas/sameName.js · ATLAS-19 item 2. ONE PERSON FILED TWICE IS SAID ONCE, AND SAID SO.
//
// Jarvis (6 Dec, b338c03): "Top 5 donors (slots 3 to 5 are the same duplicate record three times; Brackenridge and
// Ashgrove omitted)." "Donors over $1,000 (count 14 and amounts correct, but Ledger Recheck One and Two each appear 4
// times while the answer claims 'counted once each')." Reproduced on staging as the walker: four records with one name
// and one email, each $2,686.20 lifetime, filled slots 3, 4 and 5.
//
// The grouping is Data Health's own match, never a new rule: the pairs GET /data-health/duplicates lists for the
// person asking (findPairs, its dismissals and its spouse links), joined so a chain of pairs is one group. A list
// shows each group once, at its first (largest) record, and says "filed as N records, see Data Health". Nothing here
// adds two records' amounts together: Data Health hasn't said which gifts are the same gift, so neither does Atlas.
//
// ATLAS-24 item 3 (Jarvis, 13 to 14 Dec): "Atlas top 5 ... filled three of five slots with Ledger duplicates including a
// doubled $5,372.40". On staging the walker had pressed "Not the same person" on the Ledger pairs, so Data Health no
// longer listed them and this grouping, which read only Data Health's queue, ranked the copies apart. Two records with
// the same name and the same email are one person to every answer, whatever was dismissed: a dismissal takes a pair
// out of the queue, it does not make one record two people. `identical` reads them from the rows (query, orgId).
// Each group is said as "possible duplicate, merge?", pointing at Data Health, where a person decides.
//
// FIX-294: Mr. and Mrs. Sam Reed at one email, or a Sr. and a Jr., are two people here as they are in Data health, by the same
// reading of how their names were written (server/dataHealth/writtenApart.js). They are never one group, whatever joins them.
"use strict";
const { writtenApart, recordsAmong } = require("../dataHealth/writtenApart");
const { mayBeTwo } = require("../dataHealth/mayBeTwo");
const tidyName = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const tidyEmail = s => String(s || "").trim().toLowerCase();

// FIX-294: records of one name and one email, as the people they are. Usually one group. A record is with another only when nothing
// in how the two were written is in doubt, and, where two of them are two people, only when both are surely the same one of the two.
function oneEach(rows, says) {
  const against = r => rows.filter(x => x !== r && says(r, x) === "two").map(x => x.id).join(), two = rows.some(against);
  const groups = [];
  for (const r of rows) {
    const g = groups.find(x => x.every(y => says(y, r) === null && (!two || (against(r) && against(y) === against(r)))));
    if (g) g.push(r); else groups.push([r]);
  }
  return groups.map(g => g.map(r => r.id));
}
// FIX-307: what `says` reads, and the question Data health asks before it is sure: first names or middle names that may be two people's.
async function toldApart(query, orgId) {
  const [says, { surelyOneFirst }] = await Promise.all([writtenApart(query, orgId), import("../../shared/nearNames.js")]);
  const { nameRelation } = require("../dataHealth/dataHealth");
  return (a, b) => { const said = says(a, b); return said === "two" || !nameRelation(a.name, b.name) || !mayBeTwo(a, b, surelyOneFirst, says.merged) ? said : "two"; };
}
// The records among `ids` with one name and one email: [[id, id, …], …], each group in `ids`' order.
async function identical(ids, { query, orgId }) {
  if (!query || !orgId || ids.length < 2) return [];
  return identicalOf(ids, await recordsAmong(query, orgId, ids), await toldApart(query, orgId));
}
function identicalOf(ids, rows, says) {
  const by = new Map();
  for (const r of rows) {
    const e = tidyEmail(r.email), n = tidyName(r.name);
    if (!e || !n) continue;
    const k = `${n}|${e}`;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(r);
  }
  const at = new Map(ids.map((id, i) => [id, i])), many = [...by.values()].filter(g => g.length > 1);
  return many.flatMap(g => oneEach(g, says)).filter(g => g.length > 1).map(g => g.sort((a, b) => at.get(a) - at.get(b)));
}

// ATLAS-26: Data Health's own pairs, read in-process. routes/dataHealth.js hands its reader over when it mounts, so a list
// built away from a request (askEngine.js, a figure's rows) groups by the pairs GET /data-health/duplicates lists as "high":
// a list adds a person's records together, so two people who only share a name (a "low" pair) are never made one.
let readPairs = null;
const readPairsWith = fn => { readPairs = fn; };

// The Data Health groups among `ids`: Map(id → [ids in its group, in the list's order]), or null if the read failed.
async function groupsAmong(ids, get, db = {}) {
  const r = get ? await get("/data-health/duplicates?limit=500").catch(() => null) : null;
  const listed = !get ? (readPairs && db.orgId ? await readPairs(db.orgId) : [])
    : r && r.status < 300 && r.body && Array.isArray(r.body.pairs) ? r.body.pairs : null;
  if (!listed) return null;
  // ATLAS-24 item 3: one name and one email are one person, listed by Data Health or not.
  const [records, says] = db.query && db.orgId && ids.length > 1 ? await Promise.all([recordsAmong(db.query, db.orgId, ids), toldApart(db.query, db.orgId)]).catch(() => [[], null]) : [[], null];
  const same = says ? identicalOf(ids, records, says) : [];
  const want = new Set(ids), pairs = [...listed, ...same.flatMap(g => g.slice(1).map(b => ({ a: g[0], b })))].filter(p => want.has(p.a) && want.has(p.b));
  // FIX-294: a plain "Rex Vane" may be on the list with both Mr. and Mrs. Rex Vane; a chain through it never joins the two
  const byId = new Map(records.map(r => [r.id, r])), has = new Map(ids.map(id => [id, [id]]));
  const two = (a, b) => byId.has(a) && byId.has(b) && says(byId.get(a), byId.get(b)) === "two";
  const up = new Map(ids.map(id => [id, id]));
  const root = x => { while (up.get(x) !== x) { up.set(x, up.get(up.get(x))); x = up.get(x); } return x; };
  for (const p of pairs) {
    const a = root(p.a), b = root(p.b);
    if (a === b || has.get(a).some(x => has.get(b).some(y => two(x, y)))) continue;
    const [keep, drop] = ids.indexOf(a) < ids.indexOf(b) ? [a, b] : [b, a];   // the group is named by its first row
    up.set(drop, keep); has.get(keep).push(...has.get(drop));
  }
  const out = new Map();
  for (const id of ids) {
    const k = root(id);
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(id);
  }
  const of = new Map();
  for (const g of out.values()) for (const id of g) of.set(id, g);
  return of;
}

// rows: [{ donorId, … }] in the list's order. Each group once, at its first row, with `records` (how many it is
// filed as) and `recordIds`. `grouped`: false when Data Health couldn't be read (the rows come back as they were).
async function collapse(rows, get, db = {}) {
  const of = await groupsAmong(rows.map(x => x.donorId), get, db);
  if (!of) return { rows: rows.map(x => ({ ...x, records: 1, recordIds: [x.donorId] })), grouped: false };
  const seen = new Set(), out = [];
  for (const x of rows) {
    const g = of.get(x.donorId) || [x.donorId];
    if (seen.has(g[0])) continue;
    seen.add(g[0]);
    out.push({ ...x, records: g.length, recordIds: g });
  }
  return { rows: out, grouped: true };
}

// ATLAS-24 item 3: the group is said as a question for her, never settled here: "possible duplicate, merge?".
const filedAs = x => (x.records > 1 ? `filed as ${x.records} records, possible duplicate, merge? (Data Health)` : "");
// "Ledger Recheck One is filed as 4 records and Ledger Recheck Two as 4"
function filedSentence(rows) {
  const many = rows.filter(x => x.records > 1);
  if (!many.length) return "";
  const parts = many.slice(0, 3).map((x, i) => (i === 0 ? `${x.name} is filed as ${x.records} records` : `${x.name} as ${x.records}`));
  const more = many.length > 3 ? `, and ${many.length - 3} more` : "";
  return `${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]}${more}`;
}

module.exports = { readPairsWith, groupsAmong, collapse, filedAs, filedSentence, identical };
