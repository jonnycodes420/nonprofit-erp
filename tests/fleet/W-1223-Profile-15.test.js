// fleet: "SOFT CREDITS ARE INVISIBLE: an $80 gift to one person with soft credit to another saved, and the other's profile shows no soft credit anywhere."
// fixed by: FIX-87
// inputs: an $80 gift from one made-up person, soft credited to a second who has never given
//
// Red on main: the credited person's record doesn't name the gift.
"use strict";
const { ok, api } = require("../helpers");
const { freshOrg, person, run, cents } = require("./lib/org");
const { dayOffset } = require("../clock");

run(async () => {
  const tok = await freshOrg("org_fleet_w1223pr15", "Larkhill Credit (fleet test)");
  const giver = await person(tok, "Marlow Tetherby"), credited = await person(tok, "Isolde Fenwright");
  const g = await api("POST", `/donors/${giver}/gifts`, tok, { amount: 80, date: dayOffset(0), payment_method: "Check", softCredits: [{ donorId: credited, amount: 80 }] });
  const them = (await api("GET", `/donors/${credited}`, tok)).body || {}, given = (await api("GET", `/donors/${giver}`, tok)).body || {};
  const line = (them.credited_to || [])[0] || {};
  ok("the credited person's record names the $80 and who gave it", g.status === 201 && line.amount_cents === 8000 && line.date === dayOffset(0) && JSON.stringify(line).includes("Marlow Tetherby"), them.credited_to);
  ok("…and it is in no total of theirs", cents(them.total_giving) === 0 && !Number(them.gift_count), { total: them.total_giving, n: them.gift_count });
  ok("the giver's total counts it once", cents(given.total_giving) === 8000 && !(given.credited_to || []).length, given.total_giving);
});
