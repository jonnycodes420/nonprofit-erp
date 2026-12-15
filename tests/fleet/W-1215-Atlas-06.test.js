// fleet: "How many active campaigns do we have?" said 3 (the stored status) while Fundraising said Active goals 9
// fixed by: ATLAS-25
// inputs: campaigns made on the page (stored status draft), one ended one whose stored status is active (made-up data)
//
// server/atlas/campaignCount.js: the Fundraising page's own count (GET /fundraising/goals, activeGoalCount), read by dates.
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const said = r => (r.lines || []).map(l => String(l.line || "")).join(" ");

run(async () => {
  const tok = await freshOrg("org_fleet_w1215a06", "Fleet W-1215-Atlas-06 (test)");
  const make = async (name, s, e) => (await api("POST", "/fundraising/campaigns", tok, { name, goalAmount: 500, startDate: dayOffset(s), endDate: dayOffset(e) })).body.id;
  await make("Roof Fund Drive", -5, 5); await make("Community Van", -9, 9); await make("Spring Pantry", 30, 60);
  const old = await make("Last Summer Camp", -200, -150); await q(`UPDATE campaigns SET status = 'active' WHERE id = $1`, [old]);
  const page = (((await api("GET", "/fundraising/goals", tok)).body || {}).rollup || {}).activeGoalCount, l = said(await askAtlas(tok, "How many active campaigns do we have?"));
  ok("the Fundraising page says 2", page === 2, page);
  ok("Atlas says the same 2, and names them, never the ended one", /^2 campaigns are active today/.test(l) && !/Last Summer Camp|Spring Pantry/.test(l), l);
});
