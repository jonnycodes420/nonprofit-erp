// fleet: "What are our top 3 campaigns by amount raised?" was refused with the all-time total as the closest figure
// fixed by: ATLAS-25
// inputs: four campaigns with a goal, three with gifts (made-up data)
//
// server/atlas/campaignCount.js: the Raised on each card in Fundraising, Campaigns (GET /fundraising/goals).
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset, civilDay } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const said = r => (r.lines || []).map(l => String(l.line || "")).join(" ");

run(async () => {
  const tok = await freshOrg("org_fleet_w1215a05", "Fleet W-1215-Atlas-05 (test)");
  const id = await person(tok, "Tamsin Ferrywell"), made = {};
  for (const [name, amt] of [["Roof Fund Drive", 40], ["Community Van", 90], ["Library Books", 15], ["Spring Pantry", 0]]) {
    made[name] = (await api("POST", "/fundraising/campaigns", tok, { name, goalAmount: 500, startDate: dayOffset(-5), endDate: dayOffset(5) })).body.id;
    if (amt) await q(`UPDATE gifts SET campaign_id = $1 WHERE id = $2`, [made[name], await give(tok, id, { amount: amt, date: civilDay(), paymentMethod: "check" })]);
  }
  const cards = ((await api("GET", "/fundraising/goals", tok)).body || {}).goals || [], van = cards.find(c => c.name === "Community Van") || {};
  const l = said(await askAtlas(tok, "What are our top 3 campaigns by amount raised?"));
  ok("the card says $90", Number(van.rolledRaised) === 90, van.rolledRaised);
  ok("the three, by their cards' Raised, most first", /1\. Community Van \(\$90\), 2\. Roof Fund Drive \(\$40\), 3\. Library Books \(\$15\)/.test(l), l);
});
