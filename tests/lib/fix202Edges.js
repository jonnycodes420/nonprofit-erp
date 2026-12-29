// tests/lib/fix202Edges.js · FIX-202, the money review's cases (round 1). Part of §17 of tests/comms2-statement-total.test.js.
// Each is its own small organization: what the page, the send list, the review and the year's sum say has to be the same thing.
"use strict";
const Y = 2025;
async function fix202Edges({ ok, q, api, login, waitFor, PW }) {
  const clear = async O => { const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
    for (let i = 0; i < 4; i++) { for (const t of ["receipts", "gifts", "donors", "users", ...all]) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [O]).catch(() => {}); if (await q("DELETE FROM orgs WHERE id=$1", [O]).then(() => true).catch(() => false)) break; } };
  const org = async k => {
    const O = `org_f202${k}`, by = `'system:test','test'`;
    await clear(O);
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,legal_name,ein,receipts_enabled,receipt_address) VALUES ($1,'Harbor Lights',$2,1,'active','team','America/New_York','Harbor Lights Inc.','00-5193820',true,'7 Lantern Row, Gloucester, MA 01930')`, [O, `f202${k}`]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Dana','admin')`, [`u_${O}`, O, `dana@${O}.local`, PW]);
    const tok = await login(`dana@${O}.local`), get = async p => (await api("GET", p, tok)).body;
    const o = { O, tok, get, end: () => clear(O),
      person: (id, name, x = {}) => q(`INSERT INTO donors (id,org_id,name,email,stage,address,city,state,zip,household_id,created_by,created_by_name) VALUES ($1,$2,$3,$4,'active',$5,'Salem','MA','01970',$6,${by})`, [id, O, name, `${id}@f202.test`, x.at || `${id} Quay`, x.house || null]),
      house: (id, name, first) => q(`INSERT INTO households (id,org_id,name,primary_donor_id) VALUES ($1,$2,$3,$4)`, [id, O, name, first]),
      gift: (id, d, amt, date, property = null) => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,property_description,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,${by})`, [id, O, d, amt, date, property ? "in-kind" : "cash", property ? "In-Kind" : "Check", property]),
      refund: (id, amount) => api("POST", `/gifts/${id}/refund`, tok, { amount, reason: "asked", date: `${Y}-12-30` }),
      emailed: d => q(`UPDATE receipts SET sent_at='${Y}-12-20T15:00Z', sent_to='x@f202.test' WHERE org_id=$1 AND voided_at IS NULL AND ($2::text IS NULL OR donor_id=$2)`, [O, d || null]),
      run: async (b = {}) => { const r = await api("POST", "/receipts/year-end-run", tok, { year: Y, ...b }); if (!r.body.runId) return { refused: r.status, ...r.body }; let v = null;
        await waitFor(async () => { v = await get(`/receipts/year-end/runs/${r.body.runId}`); return v.run && v.run.status === "done"; }, { timeout: 60000 }); return v; },
      ready: () => get(`/receipts/year-end/ready?year=${Y}`), year: async () => (await get(`/receipts/year-end/runs?year=${Y}`)).ledger, review: id => get(`/receipts/year-end/runs/${id}`),
      list: async id => new Map(((await api("POST", "/send-plans", tok, { kind: "year_end", ids: [id] })).body.refused || []).map(x => [x.name, x.why])),
      stand: () => q(`SELECT donor_id, type, receipt_number AS n, snapshot FROM receipts WHERE org_id=$1 AND voided_at IS NULL ORDER BY receipt_number`, [O]) };
    return o;
  };
  const why = (r, name) => ((r.outOfDate || []).find(o => o.name === name) || { why: ["not named"] }).why.join(" ");

  let o = await org("a");   // 1. property on a household's, and its giver's new name
  await o.house("f2h1", "The One Household", "f2a1"); await o.person("f2a1", "Ada One", { house: "f2h1", at: "1 Lane" }); await o.person("f2b1", "Ben One", { house: "f2h1", at: "1 Lane" });
  await o.gift("f2a1g", "f2a1", 100, `${Y}-03-10`); await o.gift("f2b1g", "f2b1", 50, `${Y}-04-10`); await o.gift("f2b1p", "f2b1", 300, `${Y}-05-10`, "A piano");
  await o.run(); await q(`UPDATE donors SET name='Ben Renamed' WHERE id='f2b1'`);
  let r = await o.ready();
  ok("17q. a household's with property on it stays right when its giver has a new name", r.outOfDateTotal === 0 && r.built === 1, r.outOfDate);
  await q(`UPDATE gifts SET donor_id='f2a1' WHERE id='f2b1p'`); r = await o.ready();
  ok("17q. and isn't right when the property is the other spouse's", why(r, "The One Household") === "What it says about a gift of property isn't what is on file now.", r.outOfDate);
  await o.end();

  o = await org("b");   // 2. nobody left at all
  ok("17r. with nothing to make and nothing to withdraw, the button is refused", (await o.run({ again: true })).refused === 409);
  await o.person("f2s", "Solo Giver"); await o.gift("f2sg", "f2s", 100, `${Y}-03-10`); await o.run(); await o.emailed(); await o.refund("f2sg", 100);
  ok("17r. nor does a plain run start for nobody", (await o.run()).refused === 409);
  r = await o.ready(); const v2 = await o.run({ again: true }), L2 = await o.year();
  ok("17r. when nobody has anything left to state, the button does what it says: withdraws it", r.left === 1 && !v2.refused && v2.run.result.withdrawn === 1 && (await o.stand()).length === 0 && (await o.ready()).outOfDateTotal === 0, { v2, s: r.builtSentence });
  ok("17r. and the year's sum adds up and says who still has it", L2.foots && /1 of them had already gone out, and no new one was made: tell that person not to use it\.$/.test((L2.made.find(m => m.key === "withdrawn") || {}).sentence), L2.made);
  await o.end();

  o = await org("c");   // 3. the donor has the one before it
  await o.person("f2c1", "Cara Chain"); await o.gift("f2c1g", "f2c1", 100, `${Y}-03-10`); await o.person("f2c2", "Other Giver"); await o.gift("f2c2g", "f2c2", 70, `${Y}-03-10`);
  await o.run(); await o.emailed("f2c1"); await o.gift("f2c1h", "f2c1", 20, `${Y}-12-28`); const v3 = await o.run({ again: true }); await o.refund("f2c1g", 100); await o.refund("f2c1h", 20);
  r = await o.ready(); const still = `They still have an earlier one, emailed on December 20, ${Y}: tell them not to use it.`, list3 = await o.list(v3.run.id);
  ok("17s. a newer one that never went out: the page says they still have the earlier one", why(r, "Cara Chain").endsWith(still), r.outOfDate);
  ok("17s. the send list says so too", String(list3.get("Cara Chain")).endsWith(still), [...list3]);
  await o.run({ again: true }); const w3 = (await o.year()).made.find(m => m.key === "withdrawn") || {};
  ok("17s. and the year's sum names them after it is withdrawn", /For 1 of them, an earlier one had gone out, and no new one was made: tell that person not to use it\.$/.test(w3.sentence) && (w3.rows || []).some(x => x.name === "Cara Chain") && w3.named === 1, w3);
  await o.end();

  o = await org("d");   // 4. no gift changed: somebody died, and two addresses that now match
  await o.person("f2e1", "Eve Gone"); await o.gift("f2e1g", "f2e1", 100, `${Y}-03-10`); await o.person("f2e2", "Finn Gone"); await o.gift("f2e2g", "f2e2", 90, `${Y}-03-10`);
  await o.house("f2h8", "The Eight Household", "f2a8"); await o.person("f2a8", "Ann Eight", { house: "f2h8", at: "8 Lane" }); await o.person("f2b8", "Bo Eight", { house: "f2h8", at: "9 Lane" }); await o.gift("f2a8g", "f2a8", 80, `${Y}-03-10`); await o.gift("f2b8g", "f2b8", 60, `${Y}-04-10`);
  const v4 = await o.run(); await o.emailed("f2e1"); await o.emailed("f2a8");
  await q(`UPDATE donors SET deceased=true WHERE id IN ('f2e1','f2e2')`); await q(`UPDATE donors SET address='8 Lane' WHERE id='f2b8'`);
  r = await o.ready(); const w4 = await o.review(v4.run.id), L4 = await o.year();
  ok("17t. when no gift changed, the review doesn't say one did", r.outOfDateTotal === 0 && w4.stale === 0 && w4.staleSent === 0, { stale: w4.stale, sent: w4.staleSent });
  ok("17t. nor does the year's sum", !/gifts changed since/.test((L4.files.find(f => f.key === "print") || {}).sentence) && L4.foots, L4.files);
  await o.gift("f2e1h", "f2e1", 5, `${Y}-06-10`); await o.refund("f2e2g", 90); r = await o.ready();
  ok("17t. one who has died with nothing left: true of one a run made while they were alive", why(r, "Finn Gone") === `Nothing is left to state for ${Y}. A run leaves it on file, since it is for someone who has died.`, r.outOfDate);
  ok("17t. and the review doesn't ask for a run that would leave it alone", (await o.review(v4.run.id)).staleSent === 0);
  await o.end();

  o = await org("e");   // 5. the right ones stay as they are
  await o.person("f2t1", "Tess Late"); await o.gift("f2t1g", "f2t1", 100, `${Y}-03-10`); await o.person("f2t2", "Tee Right"); await o.gift("f2t2g", "f2t2", 50, `${Y}-03-10`); await o.person("f2t3", "Una Unsent"); await o.gift("f2t3g", "f2t3", 40, `${Y}-03-10`);
  await q(`INSERT INTO volunteer_shifts (id,org_id,person_id,date,hours,role) VALUES ('f2vs2',$1,'f2t2',$2,4.5,'Sail repair'),('f2vs3',$1,'f2t3',$2,3,'Sail repair')`, [o.O, `${Y}-01-02`]);
  await o.run({ includeHours: true }); await o.run({ over: 45 });   // Una keeps hers with hours; the two others' now have none
  await o.emailed("f2t2"); await o.gift("f2t1h", "f2t1", 5, `${Y}-06-10`); let b = await o.stand(); const no = (l, d) => l.find(x => x.donor_id === d).n, hrs = (l, d) => !!l.find(x => x.donor_id === d).snapshot.hoursGiven;
  await o.run({ again: true }); let a = await o.stand();
  ok("17u. each right one keeps its number and its own choice about volunteer hours", no(a, "f2t2") === no(b, "f2t2") && no(a, "f2t3") === no(b, "f2t3") && hrs(a, "f2t3") && !hrs(a, "f2t2") && no(a, "f2t1") !== no(b, "f2t1"), [b, a].map(l => l.map(x => x.donor_id + x.n)));
  await q(`UPDATE orgs SET receipt_address='9 New Row, Salem, MA 01970' WHERE id=$1`, [o.O]); await o.gift("f2t1i", "f2t1", 5, `${Y}-07-10`); b = await o.stand(); const v5 = await o.run({ again: true }); a = await o.stand();
  ok("17u. the organization's new address doesn't renumber a right one that has gone out", no(a, "f2t2") === no(b, "f2t2") && v5.corrects === 0, { b: no(b, "f2t2"), a: no(a, "f2t2"), c: v5.corrects });
  ok("17u. and one that hasn't gone out picks it up", a.find(x => x.donor_id === "f2t3").snapshot.orgAddress === "9 New Row, Salem, MA 01970" && hrs(a, "f2t3"));
  await q(`UPDATE receipts SET snapshot = jsonb_set(snapshot, '{orgEin}', '""') WHERE org_id=$1 AND donor_id='f2t2' AND voided_at IS NULL`, [o.O]); await o.run({ again: true }); a = await o.stand();
  ok("17u. one with no EIN on it is still made again, gone out or not", a.find(x => x.donor_id === "f2t2").snapshot.orgEin === "00-5193820");
  await o.end();

  o = await org("f");   // 6. a household's, when one of them has died
  await o.house("f2h6", "The Six Household", "f2a6"); for (const x of ["f2a6", "f2b6"]) { await o.person(x, x === "f2a6" ? "Amy Six" : "Ben Six", { house: "f2h6", at: "6 Lane" }); await o.gift(`${x}g`, x, 100, `${Y}-03-10`); }
  await o.run(); await q(`UPDATE donors SET deceased=true WHERE id='f2b6'`); await o.gift("f2b6h", "f2b6", 20, `${Y}-06-10`); r = await o.ready();
  ok("17v. a household's says which button puts it right", why(r, "The Six Household") === `A $20.00 gift dated June 10, ${Y} isn't on it. Make the household's statement again from a member's profile.`, r.outOfDate);
  await api("POST", "/households/f2h6/year-end-statement", o.tok, { year: Y });
  ok("17v. and that button does", why(await o.ready(), "The Six Household") === "not named");
  await o.end();
}
module.exports = { fix202Edges };
