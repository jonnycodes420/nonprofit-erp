// fleet: "After a correct top 5 answer, 'Tell me more about the second one' returns 'I couldn't find the second one' and 'And
// how much did they give in December?' parses December as a person." Also "'List every gift Fenwick gave this year' returns
// only a donor link card with no rows", "'Show me gifts over $10,000' refuses as nameless (truth: 6 gifts of $24,000)" and
// "'Tell me about W1 Giving Test' refuses a near exact donor name."
// fixed by: ATLAS-20
// inputs: five givers, the second with a gift this month; Fenwick Holdings, Inc. with six $24,000 gifts this year and one
// $500; a record named "W1 Giving Test Dec6" (made-up data)
//
// Read in code: server/atlas/pickFollow.js (the list as shown, the pronoun), giftList.js, briefAsk.js (a name's leading words).
"use strict";
const { ok, api } = require("../helpers");
const { civilDay, dayOffset } = require("../clock");
const { askAtlas, peopleOf, centsIn } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const said = r => (r.lines || []).map(l => String(l.line || "")).join(" ");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

run(async () => {
  const tok = await freshOrg("org_fleet_w1207a04", "Fleet W-1207-Atlas-04 (test)");
  const today = civilDay(), month = MONTHS[Number(today.slice(5, 7)) - 1], jan = d => { const day = `${today.slice(0, 4)}-01-${String(d).padStart(2, "0")}`; return day < today ? day : today; };   // this year's, and never ahead of today
  const fen = await person(tok, "Fenwick Holdings, Inc.", { email: "office@fenwick-holdings.invalid" });
  for (let k = 1; k <= 6; k++) await give(tok, fen, { amount: 24000, date: jan(k), paymentMethod: "check" });
  await give(tok, fen, { amount: 500, date: today, paymentMethod: "check" });
  const sec = await person(tok, "Imogen Saltcombe");
  await give(tok, sec, { amount: 900, date: dayOffset(-60), paymentMethod: "check" }); await give(tok, sec, { amount: 75, date: today, paymentMethod: "check" });
  let k = 0; for (const n of ["Leopold Ashgrove", "Rosalind Thistlebury", "Cassius Penhallow"]) await give(tok, await person(tok, n), { amount: 300 - 50 * k++, date: dayOffset(-30), paymentMethod: "check" });
  await person(tok, "W1 Giving Test Dec6");
  const top = await askAtlas(tok, "Who are our top 5 donors?");
  ok("the top 5: Imogen second", (peopleOf(top)[1] || {}).name === "Imogen Saltcombe", said(top));
  const more = await askAtlas(tok, "Tell me more about the second one", top.id);
  ok('"Tell me more about the second one": Imogen', /^Imogen Saltcombe\b/.test(said(more)) && !/couldn't find/.test(said(more)), said(more));
  const they = said(await askAtlas(tok, `And how much did they give in ${month}?`, more.id));
  ok(`"And how much did they give in ${month}?": Imogen, $75`, /^Imogen Saltcombe\b/.test(they) && centsIn(they) === 7500 && !/no one named/.test(they), they);
  const fl = said(await askAtlas(tok, "List every gift Fenwick gave this year"));
  ok('"List every gift Fenwick gave this year": 7 gifts, $144,500, the rows said', /^Fenwick Holdings, Inc\. gave 7 gifts/.test(fl) && /\$144,500 in all/.test(fl) && /\$24,000 on/.test(fl), fl);
  // ATLAS-20c (staging re-check, 484e0b1): "gave 88 gifts … and 20 more listed below" counted the page (25), not the gifts.
  const ott = await person(tok, "Ottoline Brackwater");
  for (let d = 1; d <= 27; d++) await give(tok, ott, { amount: 10 + d, date: jan(d), paymentMethod: "check" });
  const ol = said(await askAtlas(tok, "List every gift Ottoline Brackwater gave this year"));
  ok('"List every gift Ottoline … gave this year": 27 gifts, five said "and 22 more", never the page size', /gave 27 gifts/.test(ol) && /and 22 more\b/.test(ol) && !/and 20 more\b/.test(ol) && !/listed below/.test(ol), ol);
  const gl = said(await askAtlas(tok, "Show me gifts over $10,000"));
  ok('"Show me gifts over $10,000": 6 gifts of $24,000', /each on its own, 6 gifts/.test(gl) && /\$144,000 in all/.test(gl) && !/couldn't tell who/.test(gl), gl);
  const wl = said(await askAtlas(tok, "Tell me about W1 Giving Test"));
  ok('"Tell me about W1 Giving Test": W1 Giving Test Dec6', /^W1 Giving Test Dec6\b/.test(wl), wl);
});
