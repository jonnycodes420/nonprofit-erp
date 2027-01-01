// tests/lib/fix202Edges.js · FIX-202, the money review's cases (round 1), and FIX-262's (17w, 17x). Part of §17 of tests/comms2-statement-total.test.js.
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

  await fix262(org, why, { ok, q, api, waitFor });
}

// ── FIX-262: a run withdraws only what the page said it would, and never a paper because its person is in the Trash ──
async function fix262(org, why, { ok, q, api, waitFor }) {
  const T = require("../../server/donors/personTrash"), who = { id: "system:test", name: "test" };
  const toTrash = (o, ids) => T.trashPeople(o.O, ids, who, { why: { kind: "import_undo", importId: "x" } }), back = (o, ids) => T.bringPeopleBack(o.O, ids);
  // Press it, and compare what the page said with what went, paper by paper.
  const press = async (o, b = { again: true }) => {
    const r = await o.ready(), was = await q(`SELECT id, donor_id FROM receipts WHERE org_id=$1 AND voided_at IS NULL`, [o.O]), v = await o.run(b);
    const gone = (await q(`SELECT id, donor_id FROM receipts WHERE org_id=$1 AND void_reason LIKE 'Withdrawn by%'`, [o.O])).filter(x => was.some(w => w.id === x.id));
    const said = (r.outOfDate || []).filter(x => x.nothingLeft && !x.hand).map(x => x.receiptId).sort();
    return { r, v, gone: gone.map(x => x.donor_id).sort(), agrees: r.left === gone.length && JSON.stringify(said) === JSON.stringify(gone.map(x => x.id).sort()), L: await o.year() };
  };
  const line = (L, key) => (L.lines.find(l => l.key === key) || { sentence: "" }), named = (r, n) => (r.outOfDate || []).some(x => x.name === n), num = async (o, d) => ((await o.stand()).find(x => x.donor_id === d) || {}).n;

  let o = await org("g");   // people in the Trash with their gifts, and two a file brought in and took back
  for (const [k, n, c] of [["f2ga", "Ann Whitlow", 100], ["f2gb", "Bea Carrow", 250], ["f2gc", "Cal Dunmore", 80], ["f2ge", "Eli Garland", 40]]) { await o.person(k, n); await o.gift(`${k}g`, k, c, `${Y}-05-10`); }
  const file = rows => ({ fileName: "autumn.csv", sheets: [{ name: "Sheet1", grid: [["Name", "Email", "Gift Amount", "Gift Date"], ...rows] }], answers: {} });
  const GUS = ["Gus Ives", "gus@f262.invalid", "500", `${Y}-06-01`], HOPE = ["Hope Jarrow", "hope@f262.invalid", "300", `${Y}-06-02`];
  const bring = async (f, gifts) => { const u = (await api("POST", "/sheet-import/understand", o.tok, f)).body, im = await api("POST", "/sheet-import/commit", o.tok, { ...f, fileKey: u.fileKey });
    await waitFor(async () => (await q(`SELECT COUNT(*)::int n FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND d.name = ANY($2) AND d.deleted_at IS NULL`, [o.O, ["Gus Ives", "Hope Jarrow"]]))[0].n === gifts, { timeout: 30000 }); return im.body; };
  const im = await bring(file([GUS, HOPE]), 2), idOf = async n => (await q(`SELECT id FROM donors WHERE org_id=$1 AND name=$2`, [o.O, n]))[0].id;
  await o.run(); const gus = await idOf("Gus Ives"), hope = await idOf("Hope Jarrow"); await o.emailed("f2gb"); await o.emailed(gus);
  const nGus = await num(o, gus), nBea = await num(o, "f2gb"), nCal = await num(o, "f2gc");
  await api("POST", `/imports/${im.importId}/reverse`, o.tok, {}); await waitFor(async () => (await q(`SELECT COUNT(*)::int n FROM donors WHERE org_id=$1 AND deleted_at IS NOT NULL`, [o.O]))[0].n === 2, { timeout: 30000 });
  await toTrash(o, ["f2gb", "f2gc"]); await o.refund("f2geg", 40);
  const L0 = await o.year(), p1 = await press(o, {});
  ok("17w. a run withdraws the one the page counted, and nobody's in the Trash", p1.agrees && JSON.stringify(p1.gone) === JSON.stringify(["f2ge"]) && p1.r.left === 1, { said: p1.r.left, gone: p1.gone });
  ok("17w. the year's list says a run leaves those in the Trash, before and after, and it does", [L0, p1.L].every(L => L.foots && line(L, "trashed").n === 4 && line(L, "trashed").sentence === "for people now in the Trash. A run leaves them as they are.") && line(L0, "nothing").n === 1 && !line(p1.L, "nothing").n, [L0.lines, p1.L.lines]);
  ok("17w. nobody is told not to use a statement that is right", !/not to use it/.test((p1.L.made.find(m => m.key === "withdrawn") || {}).sentence), p1.L.made);
  await back(o, ["f2gb", "f2gc"]); await api("PUT", "/gifts/f2gcg", o.tok, { amount: 90, date: `${Y}-05-10` });
  const p2 = await press(o);
  ok("17w. back from the Trash: the same statement is right, and one whose gift changed is named and made again", !named(p2.r, "Bea Carrow") && why(p2.r, "Cal Dunmore").startsWith("It lists a $80.00 gift on ") && p2.agrees && !p2.gone.length && await num(o, "f2gb") === nBea && ![undefined, nCal].includes(await num(o, "f2gc")), [p2.r.outOfDate, p2.gone]);
  await back(o, [hope]); await bring(file([GUS]), 1);
  const p3 = await press(o);
  ok("17w. their file brought in again: the statement they have is right", !named(p3.r, "Gus Ives") && await num(o, await idOf("Gus Ives")) === nGus, p3.r.outOfDate);
  ok("17w. back without her gifts: hers is named and counted, then withdrawn", why(p3.r, "Hope Jarrow").startsWith("Nothing is left to state") && p3.r.left === 1 && p3.agrees && p3.gone[0] === hope, [p3.r.outOfDate, p3.gone]);
  await o.end();

  o = await org("h");   // somebody comes back, or gives, while a run is going (on the first statement it writes down)
  for (const [k, n] of [["f2ha", "Ann Whitlow"], ["f2hb", "Bea Carrow"], ["f2hc", "Cal Dunmore"], ["f2hd", "Dee Fallow"], ["f2he", "Eve Gann"]]) { await o.person(k, n); await o.gift(`${k}g`, k, 100, `${Y}-05-10`); }
  await o.run(); await q(`DELETE FROM gifts WHERE id='f2heg'`); await toTrash(o, ["f2hb", "f2he"]); await o.refund("f2hcg", 100); await o.refund("f2hdg", 100);
  await q(`CREATE OR REPLACE FUNCTION f262_mid() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW.org_id='${o.O}' THEN UPDATE donors SET deleted_at=NULL WHERE id IN ('f2hb','f2he');
    INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,created_by,created_by_name) VALUES ('f2hcz','${o.O}','f2hc',30,'${Y}-06-10','cash','Check','system:test','test') ON CONFLICT DO NOTHING; END IF; RETURN NEW; END $f$`);
  await q(`CREATE TRIGGER f262_mid AFTER INSERT ON statement_run_items FOR EACH ROW EXECUTE FUNCTION f262_mid()`);
  let p; try { p = await press(o); } finally { await q(`DROP TRIGGER IF EXISTS f262_mid ON statement_run_items`); await q(`DROP FUNCTION IF EXISTS f262_mid()`); }
  ok("17w. brought back, or given a gift, while the run was going: theirs stays", JSON.stringify(p.gone) === JSON.stringify(["f2hd"]) && !!(await num(o, "f2hb")) && !!(await num(o, "f2hc")), p.gone);
  ok("17w. brought back while it was going, with no gifts yet: the page didn't say theirs would go, so it stays", !!(await num(o, "f2he")) && p.r.left === 2, [p.r.left, p.gone]);
  await o.end();

  o = await org("i");   // households
  const pair = async (k, first, second) => { await o.house(`f2i${k}`, `The ${k} Household`, `f2i${k}a`); for (const [x, n] of [["a", first], ["b", second]]) { await o.person(`f2i${k}${x}`, n, { house: `f2i${k}`, at: `${k} Lane` }); await o.gift(`f2i${k}${x}g`, `f2i${k}${x}`, 100, `${Y}-03-10`); } };
  await pair("one", "Ada One", "Ben One"); await pair("two", "Ada Two", "Ben Two"); await pair("three", "Ada Three", "Ben Three"); await pair("four", "Ada Four", "Ben Four"); await pair("five", "Ada Five", "Ben Five"); await pair("six", "Ada Six", "Ben Six");
  await o.run();
  await q(`UPDATE donors SET household_id=NULL, address='9 Elsewhere' WHERE id='f2ionea'`); await o.refund("f2ionebg", 100);                     // one left, with gifts of their own; the other has nothing
  for (const x of ["a", "b"]) for (const h of ["two", "five"]) await o.refund(`f2i${h}${x}g`, 100);                                               // nobody on the paper has anything left ...
  await o.person("f2itwoc", "Cy Two", { house: "f2itwo", at: "two Lane" }); await o.gift("f2itwocg", "f2itwoc", 70, `${Y}-04-10`);                // ... and somebody new in the household does,
  await o.person("f2ifivec", "Cy Five", { house: "f2ifive", at: "five Lane" }); await o.gift("f2ifivecg", "f2ifivec", 70, `${Y}-04-10`, "A piano"); await q(`UPDATE gifts SET property_description=NULL WHERE id='f2ifivecg'`);   // or gave property nobody described
  await toTrash(o, ["f2ithreea", "f2ithreeb", "f2ifourb", "f2isixb"]); await o.refund("f2ifourag", 100);   // both in the Trash; one there and the other with nothing left; one there and the other with gifts
  const h = await press(o);
  ok("17w. households: what the page said is what the run withdrew", h.agrees && JSON.stringify(h.gone) === JSON.stringify(["f2ifivea", "f2ifoura", "f2itwoa"]) && h.L.foots, { said: (h.r.outOfDate || []).map(x => [x.name, x.why.join(" "), x.hand]), gone: h.gone });
  ok("17w. somebody who left with gifts of their own: said as out of date, and made again as theirs", why(h.r, "The one Household") !== "not named" && !/Nothing is left/.test(why(h.r, "The one Household")) && (await o.stand()).some(x => x.donor_id === "f2ionea" && x.type === "year_end"), h.r.outOfDate);
  ok("17w. both in the Trash: their household's stands, and nobody is told it is out of date", !named(h.r, "The three Household") && line(h.L, "trashed").n === 1 && line(h.L, "trashed").sentence === "for a person now in the Trash. A run leaves it as it is.", h.L.lines);
  ok("17w. and after it, nothing is left for a run to do", (await o.ready()).outOfDateTotal === 0, (await o.ready()).outOfDate);
  await o.end();

  o = await org("k");   // moved to another household, and somebody who has died with nothing left
  await o.house("f2kold", "The Alder Household", "f2ka"); await o.house("f2knew", "The Birch Household", "f2ka"); await o.house("f2kfam", "The Cedar Household", "f2kc"); await o.house("f2kwas", "The Dogwood Household", "f2kd");
  for (const [k, n, h] of [["f2ka", "Ada Alder", "f2kold"], ["f2kb", "Ben Alder", "f2kold"], ["f2kc", "Cy Cedar", "f2kfam"], ["f2kd", "Dot Dogwood", "f2kwas"], ["f2ke", "Ed Dogwood", "f2kwas"], ["f2kf", "Fay Elm", null]]) { await o.person(k, n, h ? { house: h, at: `${h} Lane` } : {}); await o.gift(`${k}g`, k, 100, `${Y}-03-10`); }
  await o.run();
  await q(`UPDATE donors SET household_id='f2knew' WHERE id IN ('f2ka','f2kb')`);                                                                   // a couple, together, with the same gifts
  await q(`UPDATE donors SET household_id='f2kfam', address='f2kfam Lane' WHERE id='f2kd'`); await o.refund("f2keg", 100); await o.gift("f2kcz", "f2kc", 20, `${Y}-03-04`);   // one into another family's, which has a gift of its own
  await q(`DELETE FROM gifts WHERE id='f2kfg'`); await q(`UPDATE donors SET deceased=true WHERE id='f2kf'`);
  const K0 = await o.year(), k = await press(o), kWhy = n => why(k.r, n), papers = await o.stand();
  ok("17w. a couple in another household now: their old one says where they are", kWhy("The Alder Household") === "Ada Alder is on the statement for The Birch Household now. Ben Alder is on the statement for The Birch Household now.", k.r.outOfDate);
  ok("17w. in another family's household now: the old one never names that family's gifts", kWhy("The Dogwood Household").endsWith("Dot Dogwood is on the statement for The Cedar Household now.") && /\$100\.00 was refunded on/.test(kWhy("The Dogwood Household")) && !/\$20\.00/.test(kWhy("The Dogwood Household")), k.r.outOfDate);
  ok("17w. and the run puts both right: each gift is on one statement", k.agrees && JSON.stringify(papers.map(x => { const s = typeof x.snapshot === "string" ? JSON.parse(x.snapshot) : x.snapshot; return s.donorName; }).sort()) === JSON.stringify(["The Birch Household", "The Cedar Household"]) && (await o.ready()).outOfDateTotal === 0, [papers.map(x => [x.donor_id, x.type]), (await o.ready()).outOfDate]);
  ok("17w. somebody who died with nothing left: the year's list says it goes, as the page does, and it does", JSON.stringify(k.gone) === JSON.stringify(["f2kf"]) && line(K0, "nothing").n === 1 && !line(K0, "deceased").n && K0.foots && k.L.foots, [K0.lines, k.gone]);
  await o.end();

  o = await org("l");   // the same moves, when the old statements had gone out
  for (const [h, n] of [["f2lone", "The Fern Household"], ["f2ltwo", "The Gorse Household"], ["f2lold", "The Hazel Household"], ["f2lnew", "The Iris Household"]]) await o.house(h, n, h === "f2lnew" ? "f2lolda" : `${h}a`);
  for (const [h, x, n] of [["f2lone", "a", "Ada Fern"], ["f2lone", "b", "Ben Fern"], ["f2ltwo", "a", "Ann Gorse"], ["f2ltwo", "b", "Bob Gorse"], ["f2lold", "a", "Amy Hazel"], ["f2lold", "b", "Bill Hazel"]]) { await o.person(h + x, n, { house: h, at: `${h} Lane` }); await o.gift(`${h}${x}g`, h + x, 100, `${Y}-03-10`); }
  await o.run(); await q(`UPDATE receipts SET sent_at=NOW() WHERE org_id=$1`, [o.O]);
  const paperOf = async h => (await q(`SELECT id, receipt_number AS n, replaces_id, snapshot::jsonb ->> 'replaces' AS says FROM receipts WHERE org_id=$1 AND household_id=$2 AND voided_at IS NULL`, [o.O, h]))[0] || {};
  const one = await paperOf("f2lone"), two = await paperOf("f2ltwo"), was = await paperOf("f2lold");
  await q(`UPDATE receipts SET created_at = (SELECT created_at FROM receipts WHERE id=$2) + INTERVAL '1 second' WHERE id=$1`, [one.id, two.id]);   // the one they came from is the newer
  await q(`UPDATE donors SET household_id='f2ltwo', address='f2ltwo Lane' WHERE id='f2loneb'`); await q(`UPDATE donors SET household_id='f2lnew' WHERE id IN ('f2lolda','f2loldb')`);
  await press(o); const two2 = await paperOf("f2ltwo"), now = await paperOf("f2lnew");
  ok("17w. somebody joins a household: its new statement names the one that household holds, not the one they came from", (two2.says || "").includes(`#${two.n},`) && two2.replaces_id === two.id, [one, two, two2]);
  ok("17w. a couple in another household, whose old one went out: a new one is made, and it names the old", (now.says || "").includes(`#${was.n},`) && now.replaces_id === was.id && !(await paperOf("f2lold")).id && (await o.ready()).outOfDateTotal === 0 && (await o.ready()).none === 0, [was, now]);
  await o.end();

  o = await org("m");   // FIX-262-F7: the household was deleted and its two people grouped again; another couple's was deleted and they are each on their own; a third's has somebody who died
  for (const [h, n] of [["f2mone", "The Juniper Household"], ["f2mtwo", "The Kelp Household"], ["f2mthr", "The Laurel Household"]]) { await o.house(h, n, `${h}a`); for (const x of ["a", "b"]) { await o.person(h + x, `${x === "a" ? "Ada" : "Ben"} ${n.split(" ")[1]}`, { house: h, at: `${h} Lane` }); await o.gift(`${h}${x}g`, h + x, 45, `${Y}-03-10`); } }
  await o.run(); await q(`UPDATE receipts SET sent_at=NOW() WHERE org_id=$1`, [o.O]);
  await q(`UPDATE donors SET household_id=NULL WHERE org_id=$1`, [o.O]); await q(`DELETE FROM households WHERE org_id=$1`, [o.O]); await o.house("f2mnew", "The Moss Household", "f2monea");
  await q(`UPDATE donors SET household_id='f2mnew', address='9 New Street' WHERE id IN ('f2monea','f2moneb')`); await q(`UPDATE donors SET address = id || ' Road' WHERE id IN ('f2mtwoa','f2mtwob')`); await q(`UPDATE donors SET deceased=true WHERE id='f2mthra'`);
  const last = (await o.ready()).lastRun.id, M0 = await o.year(), wait0 = (await api("GET", `/receipts/year-end/runs/${last}`, o.tok)).body, g = await press(o);
  ok("17w. their household deleted, and another made for the same two: the old statement is out of date, and says where they are", why(g.r, "The Juniper Household") === "Ada Juniper is on the statement for The Moss Household now. Ben Juniper is on the statement for The Moss Household now.", g.r.outOfDate);
  ok("17w. their household deleted, and each on their own: the same", why(g.r, "The Kelp Household") === "Ada Kelp gets a statement of their own now. Ben Kelp gets a statement of their own now.", g.r.outOfDate);
  ok("17w. their household deleted, and one of them has died: a run leaves it, so it isn't called out of date", !named(g.r, "The Laurel Household") && (await o.stand()).filter(x => x.type === "household_year_end").length === 2, g.r.outOfDate);
  ok("17w. no gift of theirs changed, and the year's list doesn't say one did", !/whose gifts changed since/.test((M0.files.find(f => f.key === "print") || {}).sentence) && g.agrees && !(await o.ready()).outOfDateTotal, [M0.files, wait0.run]);
  await o.end();

  o = await org("j");   // the books agree and the rows below cancel out
  await o.person("f2ja", "Ann Whitlow"); await o.person("f2jb", "Eli Garland"); await o.gift("f2jag", "f2ja", 100, `${Y}-03-01`); await o.gift("f2jbg", "f2jb", 40, `${Y}-03-02`); await o.refund("f2jbg", 40);
  const b = (await o.run()).books;
  ok("17x. when they match and the rows cancel out, it says so", b.sentence === `The statements add up to $100.00, exactly all the giving dated in ${Y}. These are counted in one and not the other, and they cancel out:` && b.footSentence === "Together they cancel out." && b.differenceCents === 0 && b.lines.length === 1 && b.lines[0].cents === 0, b);
  await o.gift("f2jbh", "f2jb", 5, `${Y}-03-03`); await o.gift("f2jbi", "f2jb", -9, `${Y}-03-04`);
  const b2 = (await o.review((await o.ready()).lastRun.id)).books;
  ok("17x. a real difference is still said as one", b2.differenceCents === -400 && /The difference, -\$4\.00, is:$/.test(b2.sentence) && /^The whole difference\. /.test(b2.footSentence), b2);
  await o.end();
}
module.exports = { fix202Edges };
