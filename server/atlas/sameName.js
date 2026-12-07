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
"use strict";

// The Data Health groups among `ids`: Map(id → [ids in its group, in the list's order]), or null if the read failed.
async function groupsAmong(ids, get) {
  const r = await get("/data-health/duplicates?limit=500").catch(() => null);
  const pairs = r && r.status < 300 && r.body && Array.isArray(r.body.pairs) ? r.body.pairs : null;
  if (!pairs) return null;
  const want = new Set(ids), up = new Map(ids.map(id => [id, id]));
  const root = x => { while (up.get(x) !== x) { up.set(x, up.get(up.get(x))); x = up.get(x); } return x; };
  for (const p of pairs) {
    if (!want.has(p.a) || !want.has(p.b)) continue;
    const a = root(p.a), b = root(p.b);
    if (a === b) continue;
    const [keep, drop] = ids.indexOf(a) < ids.indexOf(b) ? [a, b] : [b, a];   // the group is named by its first row
    up.set(drop, keep);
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
async function collapse(rows, get) {
  const of = await groupsAmong(rows.map(x => x.donorId), get);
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

const filedAs = x => (x.records > 1 ? `filed as ${x.records} records, see Data Health` : "");
// "Ledger Recheck One is filed as 4 records and Ledger Recheck Two as 4"
function filedSentence(rows) {
  const many = rows.filter(x => x.records > 1);
  if (!many.length) return "";
  const parts = many.slice(0, 3).map((x, i) => (i === 0 ? `${x.name} is filed as ${x.records} records` : `${x.name} as ${x.records}`));
  const more = many.length > 3 ? `, and ${many.length - 3} more` : "";
  return `${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]}${more}`;
}

module.exports = { groupsAmong, collapse, filedAs, filedSentence };
