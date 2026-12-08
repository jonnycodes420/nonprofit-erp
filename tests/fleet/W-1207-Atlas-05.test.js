// fleet: "Overdue tasks 124 (Atlas counts all not done tasks due before Dec 7) vs Tasks page 84 (next step tasks only)." "'List
// donors with no email' returned 30 vs the Communications ground truth of 15."
// fixed by: ATLAS-20
// inputs: two overdue tasks; two people who gave with no email, one record typed donor with no email who never gave, one giver
// with an email (made-up data)
//
// Read in code: screenCount.js (the Tasks page's count, and its Counted line, shared/taskShape.js TASKS_COUNTED);
// noEmailAsk.js (shared/numbers/reach.js, Communications' split).
"use strict";
const { ok, api } = require("../helpers");
const { civilDay, dayOffset } = require("../clock");
const { askAtlas, peopleOf, centsIn } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const said = r => (r.lines || []).map(l => String(l.line || "")).join(" ");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

run(async () => {
  const tok = await freshOrg("org_fleet_w1207a05", "Fleet W-1207-Atlas-05 (test)");
  const a = await person(tok, "Thaddeus Wrenmoor");
  for (const [t, n] of [["Call Thaddeus", -3], ["Write the board note", -2]]) await api("POST", "/tasks", tok, { title: t, due: dayOffset(n), type: "call", donorId: a });
  const counts = (await api("GET", "/tasks/counts?scope=mine", tok)).body || {};
  const tl = said(await askAtlas(tok, "How many tasks are overdue?"));
  ok("overdue tasks: the Tasks page's count, and what it counted", new RegExp(`^${counts.overdue} tasks? (?:is|are) overdue`).test(tl) && /Counted: Tasks lists every task that is not done/.test(tl), { counts, tl });
  await give(tok, a, { amount: 50, date: dayOffset(-5), paymentMethod: "check" });
  for (const n of ["Odalys Penwarden", "Cassius Penhallow"]) await give(tok, await person(tok, n, { email: "" }), { amount: 40, date: dayOffset(-4), paymentMethod: "check" });
  await person(tok, "Barnaby Quillon", { email: "", personTypes: ["donor"] });
  const er = await askAtlas(tok, "List donors with no email");
  const el = said(er);
  // ATLAS-20c (staging re-check, 484e0b1): each name read "· Lifetime $X · Lifetime $X"; what matched (no email) never showed.
  const ep = peopleOf(er);
  ok('"List donors with no email": each name says why it is listed, then its Lifetime once', ep.length === 2 && ep.every(p => /^No email/.test(p.amount || "") && /^Lifetime \$/.test(p.lifetime || "") && p.amount !== p.lifetime), ep);
  ok('"List donors with no email": the 2 who gave, Communications\' count', /^2 donors have no email/.test(el) && /Odalys Penwarden/.test(el) && /Cassius Penhallow/.test(el) && !/Barnaby Quillon/.test(el) && /Same as Communications: 2\./.test(el), el);
});
