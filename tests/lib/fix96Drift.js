// tests/lib/fix96Drift.js · FIX-96, §7 of tests/scale2-same-numbers.test.js. A DONORS LIST THAT WORKED DRIFT OUT ITSELF HAS THE
// ORGANIZATION'S ANSWERS KEPT, SO THE NEXT LOOK DOES NOT (server/donors/driftAsk.js).
//
// Red without the ask: nobody's answer is ever kept, because the list itself saves none (LIST-2).
"use strict";
const { until } = require("./raceHold");

async function listAsksForDrift({ ok, q, tok, ORG, day, raw }) {
  console.log("\n§7 · the Donors list asks for Drift to be kept");
  await q(`UPDATE orgs SET run_background_work=TRUE WHERE id=$1`, [ORG]);
  for (let p = 0; p < 12; p++) {
    await q(`INSERT INTO donors (id,org_id,name,email,person_types,total_giving,gift_count) VALUES ($1,$2,$3,$4,'["donor"]'::jsonb,400,4)`, [`ask${p}`, ORG, `Asked ${p}`, `ask${p}@example.org`]);
    for (let i = 0; i < 4; i++) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method) VALUES ($1,$2,$3,100,$4,'cash','Check')`, [`g_ask${p}_${i}`, ORG, `ask${p}`, day(-200 - 90 * i)]);
  }
  const kept = async () => (await q(`SELECT COUNT(*)::int AS n FROM donor_drift WHERE org_id=$1 AND computed_for=$2`, [ORG, day(0)]))[0].n;
  const list = async () => { const r = await raw("/donors?limit=50&offset=0&role=donor", tok); return new Map(JSON.parse(r.body).donors.map(d => [d.id, JSON.stringify(d.drift)])); };
  const before = await kept(), first = await list();
  const filled = await until(async () => (await kept()) >= 12, 20000);
  const second = await list();
  ok("§7 a list that had to work Drift out for everybody on it gets the organization's answers kept", before === 0 && filled, { before, kept: await kept() });
  ok("§7 and the next look, which reads the kept ones, says the same of each person", first.size >= 12 && [...first.values()].some(v => /drifting/.test(v)) && [...first].every(([k, v]) => second.get(k) === v),
    { people: first.size, off: [...first].filter(([k, v]) => second.get(k) !== v).slice(0, 2) });
}

module.exports = { listAsksForDrift };
