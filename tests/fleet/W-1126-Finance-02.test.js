// fleet: "Import undo removes the people it created even though its own timeline line exists (that line isn't activity), and Delete this pledge works on a written-off pledge or says why not" (the lead for 26 Nov, as FRESH-3's brief quotes it)
// fixed by: FRESH-3
// inputs: an import of one new person with one gift; that gift deleted by hand; then the import's Undo. And Delete on a written-off pledge that has a payment (made-up data in the test's own org)
//
// GATE-1 backfill. The import's Undo still takes out the person it made after her gift was deleted by hand: the gift's
// own timeline line is not activity of hers. And a written-off pledge with a payment is never deleted silently: the
// delete answers 409 with its own sentence, and the pledge stays.
"use strict";
const crypto = require("crypto");
const { ok, api } = require("../helpers");
const { dayOffset, civilDay } = require("../clock");
const { freshOrg, person, run, wait } = require("./lib/org");

run(async () => {
  const tok = await freshOrg("org_fleet_w1126f02", "Fleet W-1126-Finance-02 (test)");
  const runId = "imp_fleet_w1126f02";
  const email = "marisela.quarrington@fleet.invalid";
  const imp = await api("POST", "/donors/import-combined", tok, { donors: [{ name: "Marisela Quarrington", email }],
    gifts: [{ donorIndex: 0, amount: 40, date: dayOffset(-60), type: "cash", paymentMethod: "check", externalId: runId }], importId: runId });
  const rec = await api("POST", "/imports", tok, { id: runId, name: "fleet-w1126f02.csv", sourceFilename: "fleet-w1126f02.csv", shape: "gift_file_with_donors", rowsIn: 1, donorsCreated: 1, giftsCreated: 1, dollars: 40 });
  const find = async () => { const s = await api("GET", `/donors?search=${encodeURIComponent(email)}`, tok); return (Array.isArray(s.body) ? s.body : s.body.donors || s.body.rows || []).find(d => d.email === email); };
  const who = await find();
  ok("the import made her, with her gift", imp.status === 200 && (rec.status === 200 || rec.status === 201) && !!who, [imp.status, rec.status]);
  const gifts = (((await api("GET", `/donors/${who.id}`, tok)).body) || {}).gifts || [];
  const del = await api("DELETE", `/gifts/${gifts[0] && gifts[0].id}`, tok);
  ok("her gift is deleted by hand", gifts.length === 1 && del.status === 200, [gifts.length, del.status]);
  const undo = await api("POST", `/imports/${runId}/reverse`, tok);
  let gone = false;
  for (let i = 0; i < 20 && !gone; i++) { gone = !(await find()); if (!gone) await wait(500); }
  ok("the import's Undo still takes out the person it made", (undo.status === 200 || undo.status === 202) && gone, [undo.status, undo.body && (undo.body.sentence || undo.body.message)]);

  const dell = await person(tok, "Thaddeus Wyndcombe");
  const pl = (await api("POST", `/donors/${dell}/pledges`, tok, { amount: 1200, dueDate: dayOffset(10) })).body || {};
  await api("POST", `/donors/${dell}/gifts`, tok, { amount: 120, date: civilDay(), pledgeId: pl.id, idempotencyKey: crypto.randomUUID() });
  await api("PUT", `/pledges/${pl.id}`, tok, { status: "written_off", confirmed: true });
  const pd = await api("DELETE", `/pledges/${pl.id}`, tok);
  const still = (((await api("GET", `/donors/${dell}/pledges`, tok)).body) || []).some(p => p.id === pl.id);
  ok("Delete on the written-off pledge with a payment says why not (409, its own sentence), and the pledge stays",
    pd.status === 409 && /can't be deleted/.test((pd.body && pd.body.sentence) || "") && still, { status: pd.status, body: pd.body, still });
});
