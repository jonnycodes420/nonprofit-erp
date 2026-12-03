// fleet: "'Why did retention change this year?' is answered with invented figures: '60% this year against 13% a year ago' on a universe of 5 people, against the Home card's 5 of 16."
// fixed by: ATLAS-15
// inputs: Atlas prompt, and Home's follow-up chip (POST /why/ask retention): "Why did retention change this year?" (made-up givers in the test's own org: 3 last fiscal year, 1 again this year)
//
// Read in code now (server/atlas/retentionAsk.js): the rate is the Reports figure and, under 10 people in either year,
// Atlas says the group is too small to call a trend and gives the counts, never a percentage.
"use strict";
const { ok, api } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { askAtlas } = require("./lib/atlas");

const ORG = "org_fleet_w1203a03";
const daysAgo = n => { const d = new Date(); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1203-Atlas-03 (test)");
  for (const [name, again] of [["Perpetua Lowe", true], ["Gideon Marsh", false], ["Thea Quill", false]]) {
    const id = await person(tok, name);
    await give(tok, id, { amount: 50, date: daysAgo(400) });
    if (again) await give(tok, id, { amount: 50, date: daysAgo(1) });
  }
  const line = (((await askAtlas(tok, "Why did retention change this year?")).lines || [])[0] || {}).line || "";
  const home = (await api("POST", "/why/ask", tok, { key: "retention" })).body || {};
  ok("Home's Why answer: too small to call a trend, no percentage", /too small to call a trend/.test(home.sentence || "") && !/\d+(?:\.\d+)?%/.test(JSON.stringify([home.sentence, home.reasons])), home.sentence);
  ok("too small to call a trend, with the counts and no invented percentage", /too small to call a trend/.test(line) && !/\d+(?:\.\d+)?%/.test(line) && /of the \d+ (?:person|people) who gave/.test(line), line);
});
