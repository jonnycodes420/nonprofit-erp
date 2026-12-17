// fleet: "Statements run totals disagree (96, 103, 97 with $4,390.50, 102) on the same data" and "the statements export says 103 rows"
// fixed by: HONEST-16
// inputs: three givers, a run, a gift added to one and a fourth giver, a second run, one voided by hand, one made from a profile, one more giver
//
// Each number was a right count of a different thing and no screen said which was which.
// Red on main: GET /receipts/year-end/runs has no ledger, so nothing joins who gets one, what stands and what each run made.
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { assertSurfacesAgree } = require("../lib/surfacesAgree");
const { makeRun } = require("../lib/yearend2Org");
const { civilDay } = require("../clock");

const ORG = "org_fleet_w1216r4";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1216-Receipts-04 (test)");
  const today = civilDay(), Y = Number(today.slice(0, 4));
  await q(`UPDATE orgs SET receipts_enabled=true, legal_name='Fleet Harbor Trust, Incorporated', ein='00-4821935', receipt_address='18 Ferry Landing, Rockport, MA 01966' WHERE id=$1`, [ORG]);
  const ids = [];
  for (const [name, amount] of [["Fern Calloway", 50], ["Jory Blackwood", 30], ["Ansel Quickthorn", 20]]) { const id = await person(tok, name); ids.push(id); await give(tok, id, { amount, date: today }); }
  const led = async () => (await api("GET", `/receipts/year-end/runs?year=${Y}`, tok)).body;
  const of = (L, k) => ((L.lines.concat(L.made)).find(l => l.key === k) || { n: 0 }).n;
  const a = await makeRun(tok, Y);
  let { ledger: L } = await led();
  ok("after one run: 3 get one, 3 stand, 3 made", L.foots && L.today === 3 && L.standing === 3 && L.ever === 3 && L.lines.length === 0, L);
  await give(tok, ids[0], { amount: 5, date: today });
  const d4 = await person(tok, "Corwin Ashdown"); await give(tok, d4, { amount: 12, date: today });
  const b = await makeRun(tok, Y);
  ({ ledger: L } = await led());
  ok("after a second: 4 stand, 1 reissued, 5 made, 3 by the first run and 2 by the second", L.foots && L.standing === 4 && of(L, "replaced") === 1 && L.ever === 5 && L.runs[a.id].made === 3 && L.runs[b.id].made === 2 && L.runs[b.id].kept === 2, L);
  const [r] = await q(`SELECT id FROM receipts WHERE org_id=$1 AND donor_id=$2 AND voided_at IS NULL`, [ORG, ids[2]]);
  const v = await api("POST", `/receipts/${r.id}/void`, tok, { reason: "Asked for none" });
  const d5 = await person(tok, "Delphine Marsh"); await give(tok, d5, { amount: 9, date: today });
  ({ ledger: L } = await led());
  ok("a voided one and a new giver are both named, and it still foots", v.status === 200 && L.foots && L.today === 5 && of(L, "unmade") === -2 && L.standing === 3 && of(L, "voided") === 1 && L.lines[0].rows.map(x => x.name).sort().join() === "Ansel Quickthorn,Delphine Marsh", { v: v.status, L });
  const er = await api("POST", `/donors/${ids[1]}/erase`, tok, { confirm: "ERASE" });
  ({ ledger: L } = await led());
  ok("someone erased is a count and never a name", er.status === 200 && L.foots && !JSON.stringify(L).includes("Blackwood"), { er: er.status, L });
  const print = L.files.find(f => f.key === "print"), people = L.files.find(f => f.key === "donors");
  ok("the print file and the Donors export are two of the named numbers", print.n === 2 && people.n === 4 && /isn't a count of statements/.test(people.sentence), L.files);
  await assertSurfacesAgree(ORG, { token: tok, only: ["statements"], label: "Tax Receipts" });
  ok("the truth check agrees", true);
});
