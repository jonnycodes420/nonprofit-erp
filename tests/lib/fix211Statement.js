// tests/lib/fix211Statement.js · FIX-211 item 6. A HOUSEHOLD'S STATEMENT SAYS WHO ISN'T ON IT, AND WHY.
// Run by tests/comms2-statement-total.test.js (§18). FIX211=1 runs only this part. Staff are told; the paper is as it was.
"use strict";
const ORG = "org_f211s", Y = 2025;
async function fix211Statement({ ok, q, api, login, waitFor, PW, pdfRuns }) {
  const clear = async () => { const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
    for (let i = 0; i < 4; i++) { for (const t of ["receipts", "gifts", "donors", "users", ...all]) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {}); if (await q("DELETE FROM orgs WHERE id=$1", [ORG]).then(() => true).catch(() => false)) break; } };
  await clear();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,legal_name,ein,receipts_enabled,receipt_address) VALUES ($1,'Harbor Lights','f211s',1,'active','team','America/New_York','Harbor Lights Inc.','00-5193820',true,'7 Lantern Row, Gloucester, MA 01930')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Dana','admin')`, [`u_${ORG}`, ORG, `dana@${ORG}.local`, PW]);
  const gift = (id, d, amt, date, of = null, type = "cash") => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,refund_of,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$7,'Check',$6,'system:test','test')`, [`f2s_${id}`, ORG, `f2s_${d}`, amt, date, of && `f2s_${of}`, type]);
  const house = async (h, name, people) => { await q(`INSERT INTO households (id,org_id,name,primary_donor_id) VALUES ($1,$2,$3,$4)`, [`f2s_${h}`, ORG, name, `f2s_${people[0][0]}`]);
    for (const [id, who] of people) await q(`INSERT INTO donors (id,org_id,name,email,stage,address,city,state,zip,household_id,created_by,created_by_name) VALUES ($1,$2,$3,$4,'active',$5,'Salem','MA','01970',$6,'system:test','test')`, [`f2s_${id}`, ORG, who, `${id}@f2s.test`, `${h} Quay`, `f2s_${h}`]); };
  const old = `${Y - 1}-06-01`, now = `${Y}-03-01`, back = `${Y}-04-01`;
  // The Larks: Bo gave. Ann had only a refund. Cy is in the Trash with one too. Di's year is a soft credit. Ed has nothing this year.
  await house("lark", "The Lark household", [["ann", "Ann Lark"], ["bo", "Bo Lark"], ["cy", "Cy Lark"], ["di", "Di Lark"], ["ed", "Ed Lark"]]);
  await gift("a0", "ann", 100, old); await gift("a1", "ann", -40, back, "a0"); await gift("b1", "bo", 60, now); await gift("c0", "cy", 100, old); await gift("c1", "cy", -10, back, "c0");
  await gift("d1", "di", 25, now, null, "soft credit"); await gift("e0", "ed", 10, old); await q(`UPDATE donors SET deleted_at=NOW() WHERE id='f2s_cy'`);
  // The Moores: each of the ways a year can come to nothing, beside Mo, who gave.
  await house("moore", "The Moore household", [["mo", "Mo Moore"], ["dee", "Dee Moore"], ["eq", "Eq Moore"], ["full", "Full Moore"], ["both", "Both Moore"], ["loose", "Loose Moore"], ["mix", "Mix Moore"]]);
  await gift("m1", "mo", 500, now);
  await gift("dee0", "dee", 300, old); await gift("dee1", "dee", 50, now); await gift("dee2", "dee", -200, back, "dee0");
  await gift("eq0", "eq", 300, old); await gift("eq1", "eq", 50, now); await gift("eq2", "eq", -50, back, "eq0");
  await gift("full1", "full", 50, now); await gift("full2", "full", -50, back, "full1");
  await gift("both0", "both", 300, old); await gift("both1", "both", 50, now); await gift("both2", "both", -50, back, "both1"); await gift("both3", "both", -20, back, "both0");
  await gift("loose1", "loose", 50, now); await gift("loose2", "loose", -50, back);           // a file's refund, tied to no gift
  await gift("mix0", "mix", 300, old); await gift("mix1", "mix", 80, now); await gift("mix2", "mix", -30, back, "mix1"); await gift("mix3", "mix", -60, back, "mix0");
  // The Reeds: nobody has anything to state, though both have rows this year.
  await house("reed", "The Reed household", [["ro", "Ro Reed"], ["sy", "Sy Reed"]]);
  await gift("r0", "ro", 100, old); await gift("r1", "ro", -40, back, "r0"); await gift("s0", "sy", 300, old); await gift("s1", "sy", 50, now); await gift("s2", "sy", -200, back, "s0");
  await house("bare", "The Bare household", [["x1", "Xan Bare"], ["x2", "Yan Bare"]]);
  const tok = await login(`dana@${ORG}.local`), make = h => api("POST", `/households/f2s_${h}/year-end-statement`, tok, { year: Y }), look = h => api("GET", `/households/f2s_${h}/year-end-statement/preview?year=${Y}`, tok);
  const ONLY = "Only a refund of an earlier year's gift this year, so nothing was given to state.", OVER = "Refunds of earlier gifts came to more than they gave this year, so nothing is left to state.",
    ALL = "Everything they gave this year was refunded, so nothing is left to state.", SOME = "Refunds this year came to as much as they gave or more, so nothing is left to state.", CREDIT = "Only soft or matching credits. Those are recognition, not money they gave.";
  const lark = await make("lark"), says = b => ((b || {}).notOn || []).map(x => x.sentence);
  ok("18a. the household's statement says who isn't on it, and why", lark.status === 201 && JSON.stringify(says(lark.body)) === JSON.stringify([`Ann Lark isn't on it. ${ONLY}`, `Di Lark isn't on it. ${CREDIT}`]), says(lark.body));
  const p1 = (await look("lark")).body;
  ok("18a. the preview says the same, and the total is Bo's $60", Array.isArray(p1.notOn) && JSON.stringify(p1.notOn) === JSON.stringify(lark.body.notOn) && p1.totalCents === 6000 && Number(lark.body.amount) === 60, p1);
  const [row] = await q(`SELECT snapshot::text AS s, pdf_data FROM receipts WHERE id=$1`, [lark.body.id]), paper = row.s + pdfRuns(Buffer.from(row.pdf_data, "base64")).join(" ");
  ok("18b. the paper names nobody who isn't on it", /Bo Lark/.test(paper) && !/Ann Lark|Cy Lark|Di Lark|isn't on it|notOn|earlier year/.test(paper), paper.slice(0, 200));
  const moore = says((await make("moore")).body), want = { Dee: OVER, Eq: SOME, Full: ALL, Both: ALL, Loose: ALL, Mix: SOME };
  for (const [n, s] of Object.entries(want)) ok(`18c. ${n}: the reason is true`, moore.includes(`${n} Moore isn't on it. ${s}`), moore.filter(x => x.startsWith(n)));
  ok("18c. nobody else is named", moore.length === 6 && !moore.some(x => /^Mo /.test(x)), moore.length);
  const own = await api("POST", `/donors/f2s_dee/year-end-statement`, tok, { year: Y });
  ok("18d. her own statement gives the same reason", own.status === 400 && own.body.sentence === OVER, own.body);
  const reed = await make("reed"), bare = await make("bare");
  ok("18e. when nobody has anything to state, it says why for each", reed.status === 400 && reed.body.sentence === `Nobody in The Reed household has anything to state for ${Y}. Ro Reed: ${ONLY} Sy Reed: ${OVER}` && JSON.stringify(says((await look("reed")).body)) === JSON.stringify([`Ro Reed isn't on it. ${ONLY}`, `Sy Reed isn't on it. ${OVER}`]), reed.body);
  ok("18e. with no rows at all it says what it did", bare.status === 400 && bare.body.sentence === `No gifts found for ${Y} from anyone in The Bare household.`, bare.body);
  const r = await api("POST", "/receipts/year-end-run", tok, { year: Y }); let v = null;
  await waitFor(async () => { v = (await api("GET", `/receipts/year-end/runs/${r.body.runId}`, tok)).body; return v.run && v.run.status === "done"; }, { timeout: 60000 });
  ok("18f. the run's list of who is left out says it in the same words", (v.leftOut.find(x => x.name === "Dee Moore") || {}).why === OVER && (v.leftOut.find(x => x.name === "Mix Moore") || {}).why === SOME, v.leftOut.map(x => [x.name, x.why]));
  await clear();
}
module.exports = { fix211Statement };
