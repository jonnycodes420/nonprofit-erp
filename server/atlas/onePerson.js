// server/atlas/onePerson.js · ATLAS-26 item 2. A LIST OF PEOPLE HAS ONE ROW PER PERSON.
//
// Jarvis (15 Dec, the walk org): "the 89 row list repeats names (one person three times with different amounts)
// despite claiming each person counted once." Same on "Who haven't we met with in 90 days?" (184). Reproduced on
// staging (42ca998, the walker, real clicks): one name and one email on three records took three of the first six rows.
// ATLAS-19 and ATLAS-24 grouped records for two askers only (a lifetime ranking and Show me's filters); every other
// "who" answer listed records.
//
// The grouping is sameName.js's, never a new rule. This is the one place the rows of a list are put together:
//   rows       each person once, at their first record, with their records' money and gifts added up
//   the count  the sentence keeps the screen's own number (Reports and the Donors page count records), and when that
//              is more than the people listed, note() says so and points at Data health, where a person decides
// Two people who share only a name stay two rows.
"use strict";
const SAME = require("./sameName");
const n = x => Number(x || 0).toLocaleString("en-US");

// rows: [{ donor_id | donorId, … }] in the list's order, each record once. `add(into, row)` puts a further record's
// figures onto the person's row. Returns { rows, records, people }.
async function fold(rows, db, add) {
  const idOf = r => r.donor_id || r.donorId;
  const of = rows.length > 1 ? await SAME.groupsAmong(rows.map(idOf), null, db).catch(e => { console.error("[atlas] one person:", e.message); return null; }) : null;
  const at = new Map(), out = [];
  for (const r of rows) {
    const g = (of && of.get(idOf(r))) || [idOf(r)];
    const had = at.get(g[0]);
    if (had) { add(had, r); continue; }
    const row = { ...r, records: g.length, recordIds: g };
    at.set(g[0], row); out.push(row);
  }
  return { rows: out, records: rows.length, people: out.length };
}

// What an answer says when its count is of records and its list is of people.
const note = f => (f && f.records > f.people
  ? ` The list shows ${n(f.people)} ${f.people === 1 ? "person" : "people"}, once each: the ${n(f.records)} are records, and some look like one person filed more than once (possible duplicates, merge? in Data health).` : "");

// The groups of more than one record, for a reader that has only the ids behind the list.
const groupsOf = rows => rows.filter(r => r.records > 1).map(r => r.recordIds);
// Those ids, each person once, at their first record: `first` is the rows already drawn, in their order.
function idsOnce(ids, first, groups) {
  const lead = new Map();
  for (const g of groups || []) for (const id of g) lead.set(id, g[0]);
  return [...new Set([...first, ...ids].map(id => lead.get(id) || id))];
}
// Two people on one list with one name: what tells each apart (the city, else the email), as Home's cards say it. Map id -> words.
function apart(people, recordOf) {
  const by = new Map(), out = new Map(), key = p => String(p.name || "").trim().toLowerCase();
  for (const p of people) by.set(key(p), [...(by.get(key(p)) || []), p.donorId]);
  for (const ids of by.values()) {
    if (ids.length < 2) continue;
    const tags = ["city", "email"].map(f => ids.map(id => String((recordOf(id) || {})[f] || "").trim())).find(t => t.every(Boolean) && new Set(t).size === t.length);
    ids.forEach((id, i) => out.set(id, tags ? tags[i] : `${i + 1} of ${ids.length} with this name`));
  }
  return out;
}
const giftsWords = k => `${n(k)} ${Number(k) === 1 ? "gift" : "gifts"}`;


// For the list under an answer: its people (some already folded, with their recordIds), every id behind it, and its count.
// Returns the people once each, with the records each is filed as; the ids once each, in the list's order; and the count.
async function listOnce({ people, ids, count, groups }, db) {
  const known = [...(groups || []), ...people.filter(p => (p.recordIds || []).length > 1).map(p => p.recordIds)];
  const of = new Map(known.flatMap(g => g.map(id => [id, g])));
  const rest = [...new Set([...people.map(p => p.donorId), ...ids])].filter(id => !of.has(id));
  const f = await fold(rest.map(donorId => ({ donorId })), db, () => {});
  for (const r of f.rows) for (const id of r.recordIds) of.set(id, r.recordIds);
  const seen = new Map(), rows = [];
  for (const p of people) {
    const g = of.get(p.donorId);
    const had = seen.get(g);
    if (had) { had.cents = (had.cents || 0) + (p.cents || 0); if (p.gifts) had.gifts = (had.gifts || 0) + p.gifts; continue; }
    const row = { ...p, records: g.length, recordIds: g };
    seen.set(g, row); rows.push(row);
  }
  const led = rows.map(p => [p.donorId, ...p.recordIds.filter(id => id !== p.donorId)]);   // each group named by the row drawn for it
  const all = [...new Set([...led.filter(g => g.length > 1), ...[...new Set(of.values())].filter(g => g.length > 1 && !seen.has(g))])];
  const out = idsOnce(ids, rows.map(p => p.donorId), all);
  return { people: rows, groups: all, ids: out, count: ids.length >= count ? out.length : Math.max(rows.length, count - (f.records - f.people)) };
}

// The same for an answer of Ask's query layer (askQuery.js), whose rows are records, or gifts (a person with three gifts
// was three rows). Every row the question finds is read and folded, so a list of ten is ten people, then
// periodAnswer.js puts the question's amounts on each record of the people shown and finish() adds them up.
async function askPeople(AQ, db, plan, a, today) {
  const ranked = ["min", "max"].includes(plan.measure.fn);
  const rows = (ranked ? [] : await AQ.listRows(db.orgId, { ...plan, groupBy: null }, today, { limit: 5000 })).filter(r => r.donor_id)
    .map(r => ({ donorId: r.donor_id, name: r.name, cents: require("../money/cents").storedCentsOr0(r.amount), gifts: plan.entity === "gifts" ? Number(r.detail_n) || 1 : null }));
  if (!rows.length) return null;
  const firstRow = new Map();
  for (const r of rows) {
    const x = firstRow.get(r.donorId);
    if (x) { x.cents += r.cents; if (x.gifts) x.gifts += r.gifts; } else firstRow.set(r.donorId, { ...r });
  }
  const records = [...firstRow.values()];
  const f = await fold(records, db, () => {});
  const shown = f.rows.slice(0, plan.limit || 10);
  const byId = new Map(records.map(r => [r.donorId, r]));
  const lead = new Map(shown.flatMap(p => p.recordIds.map(id => [id, p.donorId])));
  a.people = shown.flatMap(p => p.recordIds.map(id => byId.get(id)).filter(Boolean));
  a.peopleGroups = groupsOf(f.rows);
  const people = rows.length >= 5000 ? a.peopleCount : f.people;   // past the cap the count stays the question's own
  const said = plan.entity === "people" || plan.measure.fn === "count_people" ? note({ records: f.records, people }) : "";
  if (said) { a.sentence += said; a.sentenceParts = [...a.sentenceParts, said]; }
  a.peopleCount = people;
  return {
    finish(list) {
      const out = new Map();
      for (const p of list || []) {
        const k = lead.get(p.donorId) || p.donorId, x = out.get(k);
        if (!x) { const g = f.rows.find(r => r.donorId === k); out.set(k, { ...p, donorId: k, records: g ? g.records : 1, recordIds: g ? g.recordIds : [k] }); continue; }
        x.cents += p.cents || 0;
        if (x.lifetimeCents != null) x.lifetimeCents += p.lifetimeCents || 0;
        if (x.gifts) x.gifts += p.gifts || 0;
      }
      return [...out.values()];
    },
  };
}

module.exports = { fold, note, groupsOf, idsOnce, giftsWords, apart, listOnce, askPeople };
