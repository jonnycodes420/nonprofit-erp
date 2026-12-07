// fleet: "Year-end briefing ('I couldn't find year-end giving in Steward,' while the Dashboard has a Year-end card)."
// fixed by: ATLAS-19
// inputs: gifts since Nov 1 and one last year by the same date; "Brief me on year-end" and "How's year-end going?" (made-up data)
//
// Read in code (server/atlas/yearEnd.js) from the Year-end card's own route (GET /home/cards, yearEnd).
"use strict";
const { ok, api } = require("../helpers");
const { dayOffset, civilDay } = require("../clock");
const { askAtlas, centsIn } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const said = r => (r.lines || []).map(l => String(l.line || ""));

run(async () => {
  const ORG = "org_fleet_w1206a09";
  const tok = await freshOrg(ORG, "Fleet W-1206-Atlas-09 (test)");
  const a = await person(tok, "Hollis Brackenbury"), b = await person(tok, "Bettina Marrowby");
  await give(tok, a, { amount: 880, date: dayOffset(-2), paymentMethod: "check" });
  await give(tok, b, { amount: 125.5, date: dayOffset(-1), paymentMethod: "check" });
  const ly = `${Number(civilDay().slice(0, 4)) - 1}${civilDay().slice(4)}`;
  await give(tok, b, { amount: 300, date: ly, paymentMethod: "check" });
  const card = ((await api("GET", "/home/cards", tok)).body || {}).yearEnd || {};
  ok("the Year-end card reads a figure", card.cents > 0, JSON.stringify(card).slice(0, 200));
  for (const w of ["Brief me on year-end", "How's year-end going?", "How is year end giving looking so far?"]) {
    const all = said(await askAtlas(tok, w)).join(" ");
    ok(`"${w}": never "couldn't find"`, !/couldn't find|don't see a campaign/i.test(all), all);
    ok(`"${w}": the card's figure, to the cent`, centsIn(all) === card.cents && /Year-end card/.test(all), all);
    ok(`"${w}": last year by this date is the card's`, all.includes(`Last year by this date: $${(card.lastCents / 100).toLocaleString("en-US", { minimumFractionDigits: card.lastCents % 100 ? 2 : 0 })}`), all);
  }
});
