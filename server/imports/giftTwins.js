// server/imports/giftTwins.js · IMPORT-15. WHICH ROWS WITH NO GIFT ID ARE GIFTS AN IMPORT ALREADY BROUGHT IN. One rule for the everyday
// reader (knownGifts.js) and the column-mapped doors (earlierTwins.js).
//
// One saved gift is one row: three equal rows when two are here is one more gift. A row is the saved gift when they have
//   · the same person, cents and day (savedDays.js says which day an import saved);
//   · the same kind: money, goods (in kind, stock) or a credit. $50 of food and a $50 check are two gifts. Where one says goods and the
//     other says nothing ("Other", or cash with no method, which is what a blank saves), it is ASKED about;
//   · no fund or campaign that says otherwise. When both name one and they differ, nobody can tell whether it is the same gift put
//     somewhere else or a second gift, so it is ASKED about too: skipping would lose money and adding would double it. A fund or
//     campaign the gift was in before somebody here moved it still counts, since the file goes on saying it.
"use strict";
const { isCredit, PROPERTY_TYPES } = require("../money/creditTypes"), SD = require("./savedDays");
const word = v => String(v || "").trim().toLowerCase().replace(/[_-]+/g, " "), NOTHING = new Set(["", "other", "unknown"]), PROPERTY = new Set(PROPERTY_TYPES.map(word));
const GOODS = /^(?:(?:gift )?in ?kind|gik|(?:gift of |donated )?(?:stock|securities|shares)|donated goods)(?: (?:gift|donation|transfer))?$/, isGoods = v => PROPERTY.has(word(v)) || GOODS.test(word(v));
// The everyday reader keeps the file's own word in the note ("Gift Type: In-Kind."), and the method is what it saves. The whole cell, so "Purpose: stock the pantry" isn't one.
const noted = note => String(note || "").split(/\.(?:\s|$)|\n/).some(x => x.includes(": ") && isGoods(x.slice(x.indexOf(": ") + 2)));
const kindOf = ({ types = [], method, note }) => (types.some(isCredit) ? "credit" : [...types, method].some(isGoods) || noted(note) ? "goods" : NOTHING.has(word(method)) ? "unsaid" : "money");
const ofSaved = s => kindOf({ types: [s.type], method: s.payment_method, note: s.notes });
const day = d => (d ? String(d).slice(0, 10) : null);

// rows:  [{ row, donorId, cents, date, fileDay, kind, fund, fundId, campaign }]   fund, campaign: the row's own words
// saved: [{ id, donor_id, cents, date, kind, fund_id, campaign, campaign_id, import_id }]   said: her answers, fund name -> fund id
// -> { here: Map(row -> saved), ask: Map(row -> { saved, place, goods }) }   place: what the row says and the saved gift doesn't, "" when it is a fund with no name in the row
async function match(query, orgId, rows, saved, { said = {} } = {}) {
  const here = new Map(), ask = new Map(), groups = new Map(), key = (d, c, k) => `${d}|${c}|${k === "credit" ? k : ""}`;
  for (const s of saved) { const k = key(s.donor_id, s.cents, s.kind); groups.has(k) ? groups.get(k).saved.push(s) : groups.set(k, { saved: [s], rows: [] }); }
  for (const r of rows) { const g = groups.get(key(r.donorId, r.cents, r.kind)); if (g) g.rows.push(r); }
  const met = [...groups.values()].filter(g => g.rows.length);
  if (!met.length) return { here, ask };
  const held = met.flatMap(g => g.saved), marked = await SD.orgDayImports(query, orgId, held), right = await SD.putRight(query, orgId, held.filter(s => s.id));
  const was = await require("../core/importedGifts").beforeChanges(query, orgId, held.map(s => s.id).filter(Boolean));
  const olds = [...was.values()].flat();
  const names = await require("../core/namesOfPlaces").namesOfPlaces(query, orgId, { funds: [...held, ...olds].map(s => s.fund_id), campaigns: [...held, ...olds].map(s => s.campaign_id) });
  const { key: low } = names, saidOf = new Map(Object.entries(said || {}).map(([n, id]) => [low(n), id]));
  const fundFits = (r, s) => !s.fund_id || !(r.fundId || low(r.fund)) || (r.fundId ? names.same(r.fundId, s.fund_id) : names.is(s.fund_id, r.fund) || names.same(saidOf.get(low(r.fund)), s.fund_id)) || (was.get(s.id) || []).some(w => w.fund_id && (r.fundId ? names.same(r.fundId, w.fund_id) : names.is(w.fund_id, r.fund)));
  const apart = (r, s) => [r.kind, s.kind].sort().join() === "goods,money", unsure = (r, s) => [r.kind, s.kind].sort().join() === "goods,unsaid";
  // the same row of the same kind of file (its key) is the gift, though one saved before IMPORT-15 doesn't say it was goods
  const fits = (r, s) => ((r.kind === "goods") === (s.kind === "goods") || (unsure(r, s) && !!r.key && r.key === s.idempotency_key)) && fundFits(r, s) && (!low(r.campaign) || !low(s.campaign) || low(r.campaign) === low(s.campaign) || names.is(s.campaign_id, r.campaign) || (was.get(s.id) || []).some(w => low(w.campaign) === low(r.campaign) || names.is(w.campaign_id, r.campaign)));
  // a saved gift that says the same fund or campaign goes before one that says none
  const says = (r, p) => (low(r.fund) || r.fundId ? 2 : 0) * !!p.one.fund_id + (low(r.campaign) ? 1 : 0) * !!low(p.one.campaign);
  for (const g of met) {
    // equal saved gifts share a place, so a thousand $5 gifts of one person are a few places
    const places = new Map(), onDay = new Map(), goods = g.rows.some(r => r.kind === "goods");
    for (const s of g.saved) {
      const own = marked.has(s.import_id) || right.has(s.id), d = (own ? "o" : "f") + day(s.date), k = `${d}|${s.kind}|${s.kind === "unsaid" && goods ? s.idempotency_key || "" : ""}|${was.has(s.id) ? s.id : ""}|${s.fund_id || ""}|${low(s.campaign)}|${s.campaign_id || ""}`;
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
    for (const r of g.rows) if (!here.has(r)) { const p = near(r).find(x => x.free.some(s => s.id) && !apart(r, x.one)); if (p) ask.set(r, { saved: p.free.splice(p.free.findIndex(s => s.id), 1)[0], place: String((unsure(r, p.one) ? "" : fundFits(r, p.one) ? r.campaign : r.fund) || "").trim(), ...(unsure(r, p.one) ? { goods: r.kind === "goods" ? "row" : "gift" } : {}) }); }
  }
  return { here, ask };
}
module.exports = { match, kindOf, ofSaved };
