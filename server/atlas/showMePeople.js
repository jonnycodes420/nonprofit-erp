// server/atlas/showMePeople.js · ATLAS-24 item 3. A "WHO GAVE OVER $X THIS YEAR" LIST COUNTS PEOPLE, WITH THE YEAR'S MONEY.
//
// Jarvis (13 to 14 Dec, the walk org): "Atlas threshold answers print lifetime amounts under a this-year headline
// (Fenwick $146,425 instead of $26,175)". Reproduced on staging (e97d16e, the walker): "Who gave over 1000 this year?"
// is Show me (the Donors list's own filters, routes/why.js showMe): "13 people match (gave more than $1,000 in total
// this year, Jul 2026 – Jun 2027)" over each person's donors.total_giving, so the rows said "last gift $25 ...
// Lifetime $146,425", and the 13 were records: the Ledger Recheck copies each counted.
//
// Here, for one Show me answer: every record the filters find, grouped into people (sameName.js: one name and one
// email, or a pair in Data Health), each person once at their first record; and when the filters name a window of
// gift days (gaveFrom, gaveTo), each person's money in that window (shared/numbers/periodAmounts.js periodCents, the
// rows Reports reads), not their lifetime. The window rides on the answer, so Atlas's list says the same amount.
"use strict";
const { storedCentsOr0 } = require("../money/money");
const MAX = 5000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = d => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`;

// The window her filter words name ("this year", "in November 2026"), or the days themselves.
function windowWords(words, from, to) {
  const all = (words || []).join(" · ");
  const m = /\b(this (?:fiscal |calendar )?year|last (?:fiscal |calendar )?year|this month|last month|this quarter|last quarter|in [A-Z][a-z]+ \d{4}|in \d{4}|since [A-Z][a-z]{2} \d{1,2}, \d{4})/.exec(all);
  return m ? m[1] : `between ${day(from)} and ${day(to)}`;
}

async function people(req, { query, orgId, whereSql, params, rows, count, rules, words, today }) {
  const SAME = require("./sameName");
  const PA = require("../../shared/numbers/periodAmounts");
  const ids = count <= MAX ? (await query(`SELECT id FROM donors WHERE ${whereSql} ORDER BY id LIMIT ${MAX}`, params)).map(r => r.id) : rows.map(r => r.id);
  const of = await SAME.groupsAmong(ids, require("./homeAsk").selfGet(req), { query, orgId }).catch(() => null);
  const groups = of ? new Set(ids.map(id => (of.get(id) || [id])[0])).size : ids.length;
  const from = rules.gaveFrom || null, to = rules.gaveTo || null;
  const w = from || to ? { from: from || "1900-01-01", to: to || today } : null;
  if (w) w.words = windowWords(words, w.from, w.to);
  const period = w ? await PA.periodCents(query, orgId, rows.map(r => r.id), w, today) : null;
  const seen = new Set(), out = [];
  for (const r of rows) {
    const g = (of && of.get(r.id)) || [r.id];
    const key = of ? [...g].sort()[0] : r.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const life = storedCentsOr0(r.total_giving);
    out.push({ donorId: r.id, name: r.name, cents: period ? period.get(r.id) || 0 : life, lifetimeCents: life, amountWords: w ? w.words : "lifetime",
      records: g.length, recordIds: g, ...(g.length > 1 ? { duplicate: SAME.filedAs({ records: g.length }) } : {}) });
  }
  const records = ids.length >= count ? count : ids.length;
  return { people: out, count: of && count <= MAX ? groups : count, records, doubled: of && count <= MAX && groups < records, window: w };
}

module.exports = { people, windowWords };
