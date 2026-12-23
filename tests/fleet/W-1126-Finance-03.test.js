// fleet: "Deleting a donor's only gift leaves the 'Call to say thank you' next step and note in place"
// fixed by: POLISH-13
// inputs: a person's only gift, which starts the "New donor, first year" journey; Delete on the gift; then Undo (made-up data in the test's own org)
//
// GATE-1 backfill. Deleting the only gift takes its own timeline line and its thank-you call off the person (0 and 0),
// and Undo puts the gift, the line and the call back (1 and 1). (Its repeat, W-1127-Finance-03, holds the journey step
// and the "Thank-you cancelled" line across two gifts.) The fleet's second half, "What they support" naming the wrong
// fund (2b), was not reproduced and stays open.
"use strict";
const crypto = require("crypto");
const { ok, api, q, drainQueue } = require("../helpers");
const { dayOffset } = require("../clock");
const { freshOrg, person, run } = require("./lib/org");

const ORG = "org_fleet_w1126f03";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1126-Finance-03 (test)");
  const j = await api("POST", "/journeys", tok, { name: "New donor, first year", trigger: "first_gift", enabled: true,
    steps: [{ type: "thank", label: "Call to say thank you", offsetDays: 2 }] });
  const p = await person(tok, "Aurelio Fenwright", { phone: "617-555-0144" });
  const r = await api("POST", `/donors/${p}/gifts`, tok, { amount: 125, date: dayOffset(-4), idempotencyKey: crypto.randomUUID() });
  const gid = r.body && (r.body.gift ? r.body.gift.id : r.body.id);
  await drainQueue().catch(() => {});
  const st = async () => ({
    line: Number((await q("SELECT COUNT(*)::int AS n FROM interactions WHERE org_id=$1 AND donor_id=$2 AND type='gift'", [ORG, p]))[0].n),
    call: Number((await q("SELECT COUNT(*)::int AS n FROM tasks WHERE org_id=$1 AND donor_id=$2 AND title='Call to say thank you' AND voided_at IS NULL AND COALESCE(done,0)=0", [ORG, p]))[0].n),
  });
  const s0 = await st();
  ok("her only gift has its timeline line and its thank-you call (1 and 1)", j.status === 201 && !!gid && s0.line === 1 && s0.call === 1, s0);
  const d = await api("DELETE", `/gifts/${gid}`, tok);
  const s1 = await st();
  ok("deleting it leaves neither behind (0 and 0)", d.status === 200 && s1.line === 0 && s1.call === 0, { status: d.status, s1 });
  const un = await api("POST", `/gifts/${gid}/restore`, tok, {});
  await drainQueue().catch(() => {});
  const s2 = await st();
  ok("Undo puts both back (1 and 1)", un.status === 200 && s2.line === 1 && s2.call === 1, { status: un.status, s2 });
});
