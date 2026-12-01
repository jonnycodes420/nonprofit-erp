// fleet: "The Campaigns list says 'No campaigns yet' while Overview lists 5 active goal campaigns"
// fixed by: FRESH-3
// inputs: Fundraising → five goal campaigns; the Overview, then the Campaigns list (made-up data in the test's own org)
//
// GATE-1 backfill. The Campaigns list and the Overview read the same campaigns: the list holds all five goal
// campaigns the Overview counts as active, so the list's "No campaigns yet" (shown only for an empty list) never
// shows beside them. FRESH-3 could not reproduce the empty list in 20 minutes and tied the empty state to the rows.
"use strict";
const { ok, api } = require("../helpers");
const { dayOffset } = require("../clock");
const { freshOrg, run } = require("./lib/org");

run(async () => {
  const tok = await freshOrg("org_fleet_w1126r01", "Fleet W-1126-Fundraising-01 (test)");
  const made = [];
  for (let i = 1; i <= 5; i++) {
    const c = await api("POST", "/fundraising/campaigns", tok, { name: `Harbour goal ${i}`, goalAmount: 1000 * i, startDate: dayOffset(-30), endDate: dayOffset(60) });
    if (c.status === 201) made.push(c.body.id);
  }
  const ov = ((await api("GET", "/fundraising/overview", tok)).body || {}).campaigns || {};
  const list = (await api("GET", "/fundraising/campaigns", tok)).body;
  ok("five goal campaigns are made and the Overview counts five active", made.length === 5 && ov.activeCount === 5, { made: made.length, ov: { count: ov.count, activeCount: ov.activeCount } });
  ok("the Campaigns list holds the same five, so it is never empty beside them",
    Array.isArray(list) && list.length === 5 && made.every(id => list.some(c => c.id === id)), Array.isArray(list) ? list.map(c => c.name) : list);
});
