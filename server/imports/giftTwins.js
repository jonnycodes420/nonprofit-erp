// server/imports/giftTwins.js · IMPORT-15. WHICH ROWS WITH NO GIFT ID ARE GIFTS AN IMPORT ALREADY BROUGHT IN. One rule for the everyday
// reader (knownGifts.js) and the column-mapped doors (earlierTwins.js).
//
// One saved gift is one row: three equal rows when two are here is one more gift. A row is the saved gift when they have
//   · the same person, cents and day (savedDays.js says which day an import saved);
//   · the same kind: money, goods (in kind, stock) or a credit. $50 of food and $50 in cash are two gifts;
//   · no fund or campaign that says otherwise. When both name one and they differ, nobody can tell whether it is the same gift put
//     somewhere else or a second gift, so it is ASKED about: skipping would lose money and adding would double it.
"use strict";
const { isCredit, PROPERTY_TYPES } = require("../money/creditTypes"), SD = require("./savedDays");
const word = v => String(v || "").trim().toLowerCase().replace(/[_-]+/g, " "), GOODS = new Set([...PROPERTY_TYPES.map(word), "gift in kind"]);
const kindOf = (...words) => (words.some(isCredit) ? "credit" : words.some(w => GOODS.has(word(w))) ? "goods" : "money");
const day = d => (d ? String(d).slice(0, 10) : null);

// rows:  [{ row, donorId, cents, date, fileDay, kind, fund, fundId, campaign }]   fund, campaign: the row's own words
// saved: [{ id, donor_id, cents, date, kind, fund_id, campaign, campaign_id, import_id }]   said: her answers, fund name -> fund id
// -> { here: Map(row -> saved), ask: Map(row -> { saved, place }) }   place: what the row says and the saved gift doesn't, "" when it is a fund with no name in the row
async function match(query, orgId, rows, saved, { said = {} } = {}) {
  const here = new Map(), ask = new Map(), groups = new Map(), key = (d, c, k) => `${d}|${c}|${k}`;
  for (const s of saved) { const k = key(s.donor_id, s.cents, s.kind); groups.has(k) ? groups.get(k).saved.push(s) : groups.set(k, { saved: [s], rows: [] }); }
  for (const r of rows) { const g = groups.get(key(r.donorId, r.cents, r.kind)); if (g) g.rows.push(r); }
  const met = [...groups.values()].filter(g => g.rows.length);
  if (!met.length) return { here, ask };
  const held = met.flatMap(g => g.saved), marked = await SD.orgDayImports(query, orgId, held), right = await SD.putRight(query, orgId, held.filter(s => s.id));
  const names = await require("../core/namesOfPlaces").namesOfPlaces(query, orgId, { funds: held.map(s => s.fund_id), campaigns: held.map(s => s.campaign_id) });
  const { key: low } = names, saidOf = new Map(Object.entries(said || {}).map(([n, id]) => [low(n), id]));
  const fundFits = (r, s) => !s.fund_id || !(r.fundId || low(r.fund)) || (r.fundId ? names.same(r.fundId, s.fund_id) : names.is(s.fund_id, r.fund) || names.same(saidOf.get(low(r.fund)), s.fund_id));
  const fits = (r, s) => fundFits(r, s) && (!low(r.campaign) || !low(s.campaign) || low(r.campaign) === low(s.campaign) || names.is(s.campaign_id, r.campaign));
  // a saved gift that says the same fund or campaign goes before one that says none
  const says = (r, p) => (low(r.fund) || r.fundId ? 2 : 0) * !!p.one.fund_id + (low(r.campaign) ? 1 : 0) * !!low(p.one.campaign);
  for (const g of met) {
    // equal saved gifts share a place, so a thousand $5 gifts of one person are a few places
    const places = new Map(), onDay = new Map();
    for (const s of g.saved) {
      const own = marked.has(s.import_id) || right.has(s.id), d = (own ? "o" : "f") + day(s.date), k = `${d}|${s.fund_id || ""}|${low(s.campaign)}|${s.campaign_id || ""}`;
      if (!places.has(k)) { const p = { one: s, free: [], rows: [] }; places.set(k, p); onDay.has(d) ? onDay.get(d).push(p) : onDay.set(d, [p]); }
      places.get(k).free.push(s);
    }
    const near = r => [...new Set([`f${day(r.fileDay || r.date)}`, `o${day(r.date)}`])].flatMap(d => onDay.get(d) || []), may = new Map();
    for (const r of g.rows) may.set(r, near(r).filter(p => fits(r, p.one)).sort((a, b) => says(r, b) - says(r, a)));
    // a row already placed makes room when it has another place, so no saved gift is left over that some row could be
    const place = (r, seen) => {
      for (const p of may.get(r)) {
        if (seen.has(p)) continue;
        seen.add(p);
        if (p.rows.length < p.free.length) { p.rows.push(r); return true; }
        const i = p.rows.findIndex(o => may.get(o).length > 1 && place(o, seen));
        if (i >= 0) { p.rows[i] = r; return true; }
      }
      return false;
    };
    // the row with the fewest places first: where two rows fit one saved gift, it is the one with no other place to go
    for (const r of [...g.rows].sort((a, b) => may.get(a).length - may.get(b).length)) place(r, new Set());
    for (const p of places.values()) p.rows.forEach(r => here.set(r, p.free.shift()));
    for (const r of g.rows) if (!here.has(r)) { const p = near(r).find(x => x.free.some(s => s.id)); if (p) ask.set(r, { saved: p.free.splice(p.free.findIndex(s => s.id), 1)[0], place: String((fundFits(r, p.one) ? r.campaign : r.fund) || "").trim() }); }
  }
  return { here, ask };
}
module.exports = { match, kindOf };
