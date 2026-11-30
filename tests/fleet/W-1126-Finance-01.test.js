// fleet: "Directory shows Last gift $50 gross while Lifetime is $35 net after a $15 refund."
// fixed by: NUMBERS-9
// inputs: a person's $50 gift, then a $15 refund of it (reason typed); the Directory row and the profile (made-up data in the test's own org)
//
// GATE-1 backfill. The Directory row's Last gift is the gift as it stands now, $35, with the refund named beside it
// ($15 of $50), and it agrees with Lifetime ($35) on the row and on the profile. Before NUMBERS-9 the row read $50.
"use strict";
const { ok, api } = require("../helpers");
const { dayOffset } = require("../clock");
const { freshOrg, person, give, run, cents } = require("./lib/org");

run(async () => {
  const tok = await freshOrg("org_fleet_w1126f01", "Fleet W-1126-Finance-01 (test)");
  const rid = await person(tok, "Ottoline Brackwater");
  const gid = await give(tok, rid, { amount: 50, date: dayOffset(-20), paymentMethod: "check" });
  const rf = await api("POST", `/gifts/${gid}/refund`, tok, { amount: 15, reason: "Asked for part of it back", date: dayOffset(-10) });
  ok("the $15 refund is recorded against the $50 gift", rf.status === 201 && rf.body.netCents === 3500, rf.body);

  const l = await api("GET", "/donors?search=Brackwater", tok);
  const row = (Array.isArray(l.body) ? l.body : l.body.donors || l.body.rows || [])[0] || {};
  ok("the Directory row's Last gift is $35, never the $50 gross", cents(row.last_gift_amount) === 3500, row.last_gift_amount);
  ok("the row names the $15 refunded on it", cents(row.last_gift_refunded) === 1500, row.last_gift_refunded);
  ok("the row's Lifetime is $35, the same as its Last gift", cents(row.total_giving) === 3500, row.total_giving);
  const d = (await api("GET", `/donors/${rid}`, tok)).body || {};
  ok("the profile says the same: Last gift $35, Lifetime $35", cents(d.last_gift_amount) === 3500 && cents(d.total_giving) === 3500, [d.last_gift_amount, d.total_giving]);
});
