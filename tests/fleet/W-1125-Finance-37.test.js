// fleet: "Tidewater Community Foundation shows Lifetime $25,000, but Granville Thistlewood shows no giving totals and no Gives through amount, and his sidebar says Tidewater's gifts are its own."
// fixed by: NUMBERS-10
// inputs: a foundation profile and the profile of the person linked to it as its program officer (made-up data in the test's own org)
//
// A foundation gives $25,000 in four gifts; a person is linked to it as its program officer (the fleet's link). His
// Gives through reads the foundation at $25,000 as soft credit, the rail never says the foundation's gifts are its own,
// the figure opens the four gifts to the cent, the foundation names him back, and his own lifetime stays $0.
// Before NUMBERS-10 only an Owner link credited, so he read Gives through [] and "its own".
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, give, run, cents } = require("./lib/org");

const ORG = "org_fleet_w1125f37";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1125-Finance-37 (test)");
  const fdn = await person(tok, "Saltmarsh Community Foundation");
  await q(`UPDATE donors SET kind = 'organisation' WHERE id = $1 AND org_id = $2`, [fdn, ORG]);
  const officer = await person(tok, "Granby Thistlecombe");
  await q(`INSERT INTO donor_relationships (id, org_id, donor_id_a, donor_id_b, relationship_type, notes, created_by, created_by_name)
           VALUES ('rel_fleet_w1125f37', $1, $2, $3, 'program_officer', 'Grants manager', 'system:test', 'fleet W-1125-Finance-37')`, [ORG, fdn, officer]);
  for (const [amount, date] of [[10000, "2026-02-10"], [7500, "2026-05-04"], [5000, "2026-07-21"], [2500, "2026-09-30"]]) await give(tok, fdn, { amount, date });

  const mine = (await api("GET", `/donors/${officer}/relationships`, tok)).body || {};
  const gt = (mine.givesThrough || []).find(x => x.id === fdn);
  ok("the program officer's Gives through reads the foundation at $25,000", !!gt && gt.cents === 2500000, mine.givesThrough);
  ok("his rail does not say the foundation's gifts are its own", !(mine.relationships || []).some(r => r.relatedDonorId === fdn && r.creditsNothing), mine.relationships);
  const open = (await api("GET", `/figures/gives-through/rows?donor=${officer}&through=${fdn}`, tok)).body || {};
  ok("the figure opens the four gifts, footing to $25,000", cents(open.value) === 2500000 && (open.rows || []).length === 4
     && (open.rows || []).reduce((n, r) => n + cents(r.amount), 0) === 2500000, { value: open.value, rows: (open.rows || []).length });
  const theirs = (await api("GET", `/donors/${fdn}/relationships`, tok)).body || {};
  const tp = (theirs.throughPeople || []).find(x => x.id === officer);
  ok("the foundation's Given through it names him at $25,000", !!tp && tp.cents === 2500000, theirs.throughPeople);
  const me = (await api("GET", `/donors/${officer}`, tok)).body || {};
  ok("his own lifetime stays $0 (soft credit is never his money)", Number(me.total_giving ?? me.totalGiving ?? 0) === 0, me.total_giving);
});
