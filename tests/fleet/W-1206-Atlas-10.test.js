// fleet: "How much have we raised in December 2026 so far, and how many gifts have we received?" was "refused as
// unreadable dates; ground truth was $880, 29 gifts."
// fixed by: ATLAS-19
// inputs: gifts this month and last; the question with this month's name and year, "this month so far" and "since" the
// first, each with "how many gifts" in the same question (made-up data)
//
// Read in code (server/atlas/orgTotal.js): both facets from the `gifts` figure source, the one Reports reads.
"use strict";
const { ok } = require("../helpers");
const { civilDay, dayOffset } = require("../clock");
const { askAtlas, centsIn } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const said = r => (r.lines || []).map(l => String(l.line || ""));
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

run(async () => {
  const ORG = "org_fleet_w1206a10";
  const tok = await freshOrg(ORG, "Fleet W-1206-Atlas-10 (test)");
  const today = civilDay(), first = today.slice(0, 8) + "01";
  const a = await person(tok, "Hollis Brackenbury"), b = await person(tok, "Bettina Marrowby");
  for (let k = 0; k < 3; k++) await give(tok, a, { amount: 25, date: first, paymentMethod: "check" });
  await give(tok, b, { amount: 805, date: today, paymentMethod: "check" });
  await give(tok, b, { amount: 400, date: dayOffset(-40), paymentMethod: "check" });   // last month or before: not in it
  const month = `${MONTHS[Number(today.slice(5, 7)) - 1]} ${today.slice(0, 4)}`, day1 = `${MONTHS[Number(today.slice(5, 7)) - 1].slice(0, 3)} 1`;
  for (const w of [`How much have we raised in ${month} so far, and how many gifts have we received?`,
    "How much have we raised this month so far, and how many gifts?", `How much have we raised since ${day1}, and how many gifts did we get?`]) {
    const line = said(await askAtlas(tok, w))[0] || "";
    ok(`"${w}": not refused as dates`, !/couldn't read/.test(line), line);
    ok(`"${w}": $880 in 4 gifts`, centsIn(line) === 88000 && /in 4 gifts\b/.test(line), line);
  }
});
