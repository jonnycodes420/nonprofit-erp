// fleet: "each row's stake on This week's five, the amounts in Recent gifts, and a meeting's 'Gave $X this year' on the Today card are plain text that open no rows (NUMBERS-13 fix40 KNOWN markers)"
// fixed by: HONEST-6
// inputs: Home, with a meeting today with a person who gave twice this year (made-up data in the test's own org); then each figure's rows, opened
//
// HONEST-6 item 5. NUMBERS-13's plain-text guard found three amounts on Home that open nothing and marked them KNOWN. Each
// is a figure with a source now: the five's stake (server/insights/fiveStake.js), a Recent gifts amount (`one-gift`) and a
// meeting's "Gave $X this year" (`gifts` for the person, the fiscal year to date). The KNOWN list is empty, so fix40's guard
// reads all of Home. This file holds the Today card's figure at the API: it carries a source whose rows foot to it. Red on
// main: the meeting's person had no source.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { civilDay, dayOffset } = require("../clock");

run(async () => {
  const ORG = "org_fleet_w1201home";
  const tok = await freshOrg(ORG, "Fleet W-1201-Home-11 (test)");
  const d = await person(tok, "Rosalind Featherstonehaugh");
  await give(tok, d, { amount: 120, date: dayOffset(-3) });
  await give(tok, d, { amount: 80.5, date: dayOffset(-1) });
  const today = civilDay();
  await q(`INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,person_ids,created_by,created_by_name)
           VALUES ('ce_w1201_home',$1,$2,'steward','ce_w1201_home','Coffee with Rosalind Featherstonehaugh',($3::date + time '15:00') AT TIME ZONE 'America/New_York',($3::date + time '16:00') AT TIME ZONE 'America/New_York',$4,'system:test','test')`,
    [ORG, "u_" + ORG, today, [d]]);
  const cards = (await api("GET", "/home/cards", tok)).body || {};
  const m = (cards.meetings || []).find(x => x.id === "ce_w1201_home");
  const p = m && m.people && m.people[0];
  ok("Today's meeting names her and what she gave this year: $200.50", !!p && p.cents === 20050, p);
  ok("and that figure carries a source", !!(p && p.source && p.source.key === "gifts" && p.source.params.donor === d), p && p.source);
  if (p && p.source) {
    const qs = new URLSearchParams(Object.entries(p.source.params).map(([k, v]) => [k, String(v)])).toString();
    const rows = (await api("GET", `/figures/${p.source.key}/rows?${qs}`, tok)).body || {};
    const sum = (rows.rows || []).reduce((n, r) => n + Math.round(Number(r.amount) * 100), 0);
    ok("its rows are her two gifts and foot to the cent", (rows.rows || []).length === 2 && sum === 20050, { n: (rows.rows || []).length, sum });
  }
  const rg = (cards.recentGifts && cards.recentGifts.rows) || [];
  ok("each Recent gifts row carries the gift's id, which its amount opens (one-gift)", rg.length === 2 && rg.every(r => r.id && r.cents > 0), rg.map(r => [r.id, r.cents]));
});
