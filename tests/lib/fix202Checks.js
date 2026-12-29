// tests/lib/fix202Checks.js · FIX-202. THE STATEMENTS PAGE NAMES EVERY STATEMENT THAT IS OUT OF DATE, AND WHY.
// Run by tests/comms2-statement-total.test.js (§17). FIX202=1 runs only this part. Every change is made after the statements
// are, on somebody whose statement has not gone out, was emailed, was marked as mailed, and was made from a profile.
"use strict";
const ORG = "org_f202", Y = 2025;
async function fix202Checks({ ok, q, api, login, waitFor, PW, pdfRuns }) {
  const clear = async () => { const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
    for (let i = 0; i < 4; i++) { for (const t of ["receipts", "gifts", "donors", "users", ...all]) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {}); if (await q("DELETE FROM orgs WHERE id=$1", [ORG]).then(() => true).catch(() => false)) break; } };
  await clear();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,legal_name,ein,receipts_enabled,receipt_address) VALUES ($1,'Harbor Lights','f202',1,'active','team','America/New_York','Harbor Lights Inc.','00-5193820',true,'7 Lantern Row, Gloucester, MA 01930')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Dana','admin')`, [`u_${ORG}`, ORG, `dana@${ORG}.local`, PW]);
  const gift = (id, d, amt, date) => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'cash','Check','system:test','test')`, [id, ORG, d, amt, date]);
  const kinds = ["none", "late", "part", "full", "day", "moved", "goods"], ways = ["un", "em", "ma", "pr"], ids = [];
  for (const k of kinds) for (const w of ways) { const id = `f202_${k}_${w}`; ids.push(id);
    await q(`INSERT INTO donors (id,org_id,name,email,stage,address,city,state,zip,created_by,created_by_name) VALUES ($1,$2,$1,$3,'active',$4,'Salem','MA','01970','system:test','test')`, [id, ORG, `${id}@f202.test`, `${id} Quay`]);
    await gift(`g_${id}`, id, 100, `${Y}-03-10`); if (k !== "full") await gift(`h_${id}`, id, 50, `${Y}-05-10`); }
  const tok = await login(`dana@${ORG}.local`), get = async p => (await api("GET", p, tok)).body;
  const runIt = async (b = {}) => { const r = await api("POST", "/receipts/year-end-run", tok, { year: Y, ...b }); let v = null;
    await waitFor(async () => { v = await get(`/receipts/year-end/runs/${r.body.runId}`); return v.run && v.run.status === "done"; }, { timeout: 60000 }); return v; };
  await runIt();
  for (const id of ids) if (id.endsWith("_pr")) await api("POST", `/donors/${id}/year-end-statement`, tok, { year: Y, send: false });
  await q(`UPDATE receipts SET sent_at=NOW(), sent_to=donor_id||'@f202.test' WHERE org_id=$1 AND donor_id LIKE '%\\_em' AND voided_at IS NULL`, [ORG]);
  await q(`UPDATE receipts SET mailed_at=NOW() WHERE org_id=$1 AND donor_id LIKE '%\\_ma' AND voided_at IS NULL`, [ORG]);
  const ready = () => get(`/receipts/year-end/ready?year=${Y}`), stand = () => q(`SELECT id, donor_id, amount::text AS amount, sent_at, mailed_at FROM receipts WHERE org_id=$1 AND voided_at IS NULL ORDER BY id`, [ORG]);
  const r0 = await ready();
  ok("17a. nothing is out of date when nothing changed", (r0.outOfDateTotal || 0) === 0 && /^Made\./.test(r0.builtSentence), r0.builtSentence);
  const first = new Map((await q(`SELECT donor_id, receipt_number FROM receipts WHERE org_id=$1 AND voided_at IS NULL`, [ORG])).map(r => [r.donor_id, r.receipt_number]));
  const before = JSON.stringify(await stand());
  for (const w of ways) {
    await gift(`l_${w}`, `f202_late_${w}`, 250, `${Y}-12-31`);
    await api("POST", `/gifts/g_f202_part_${w}/refund`, tok, { amount: 40, reason: "asked", date: `${Y}-12-30` });
    await api("POST", `/gifts/g_f202_full_${w}/refund`, tok, { amount: 100, reason: "asked", date: `${Y}-12-30` });
    await api("PUT", `/gifts/g_f202_day_${w}`, tok, { date: `${Y}-06-01` });
    await q(`UPDATE gifts SET donor_id=$2 WHERE id=$1`, [`g_f202_moved_${w}`, `f202_none_${w}`]);
    await q(`UPDATE gifts SET deductible_amount=70, quid_pro_quo_value=30, quid_pro_quo_desc='dinner' WHERE id=$1`, [`g_f202_goods_${w}`]);
  }
  const r1 = await ready(), rows = new Map((r1.outOfDate || []).map(o => [o.donorId, o]));
  const says = { late: "A $250.00 gift dated December 31, 2025 isn't on it.", part: "$40.00 was refunded on December 30, 2025, and it isn't on it.", full: "Nothing is left to state for 2025. Making the statements again withdraws this one, and no new one is made.",
    day: "It lists a $100.00 gift on March 10, 2025. On file, the $100.00 gift is dated June 1, 2025.", moved: "It lists a $100.00 gift on March 10, 2025 that isn't on file for 2025 now.",
    none: "A $100.00 gift dated March 10, 2025 isn't on it.", goods: "The tax-deductible part of the $100.00 gift on March 10, 2025 is $70.00 now. The statement says $100.00." };
  const had = { un: null, em: "emailed", ma: "mailed", pr: null };
  for (const k of kinds) { const wrong = ways.filter(w => { const o = rows.get(`f202_${k}_${w}`); return !o || o.why.join(" ") !== says[k] + (k === "full" && had[w] ? " Tell them not to use it." : "") || o.had !== had[w]; });
    ok(`17b. ${k}: named with its reason, and whether it has gone out, all four ways`, !wrong.length, wrong.map(w => `${w}: ${JSON.stringify(rows.get(`f202_${k}_${w}`) || "not named")}`).join(" ").slice(0, 300)); }
  ok("17c. looking changed no statement: none made, voided or sent", JSON.stringify(await stand()) === before);
  // The sentence adds up: right + out of date + none yet is everyone who gets one, and the rest are named apart.
  ok("17c. the sentence adds up, and the heading is the rows", r1.built + r1.again + r1.none === r1.statements && r1.again + r1.left + r1.other + r1.hand === r1.outOfDateTotal && r1.outOfDateTotal === (r1.outOfDate || []).length
    && r1.builtSentence === `${r1.built} of ${r1.statements} are right. ${r1.again} are out of date. ${r1.left} more are for people with nothing left to state. 14 of these have already gone out. Make the statements again to put them right.`, [r1.builtSentence, r1.built, r1.again, r1.none, r1.left, r1.outOfDateTotal]);
  const p2 = await get(`/receipts/year-end/out-of-date?year=${Y}&page=2&size=10`);
  ok("17c. the rest of the list comes by page, in the same order", p2.total === r1.outOfDateTotal && JSON.stringify(p2.rows) === JSON.stringify((r1.outOfDate || []).slice(10, 20)) && (r1.outOfDate || []).findIndex(o => !o.had) === 14, { t: p2.total });
  const day = (await stand()).find(x => x.donor_id === "f202_day_un"), mail = await api("POST", `/receipts/${day.id}/email`, tok, {});
  ok("17d. one whose gift changed its day can't be emailed as it is", mail.status === 409 && /out of date/.test(mail.text), `${mail.status} ${mail.text.slice(0, 160)}`);
  const v1 = await get(`/receipts/year-end/runs/${r1.lastRun.id}`);
  ok("17e. one already mailed isn't said to be held back", v1.stale === 7 && v1.staleSent === 14, `held back ${v1.stale}, already gone ${v1.staleSent}`);
  const plan = (await api("POST", "/send-plans", tok, { kind: "year_end", ids: [r1.lastRun.id] })).body || {}, held = n => ((plan.refused || []).find(x => x.name === `f202_${n}`) || {}).why || "";
  ok("17e. the send list gives the same reason, and what became of it", held("day_un") === `${says.day} Make the statements again, then send.` && held("full_un") === says.full && !(plan.recipients || []).some(x => /f202_/.test(x.name) && !/f202_\w+_pr/.test(x.name))
    && held("day_em").startsWith(`${says.day} It was emailed to f202_day_em@f202.test on `) && held("day_em").endsWith("Make the statements again to get a corrected one.") && /It was marked as mailed on /.test(held("late_ma")) && /Tell them not to use it\.$/.test(held("full_em")), [held("day_un"), held("day_em"), held("full_em"), plan.recipients]);
  await runIt({ over: 300 });
  const r2 = await ready();
  ok("17f. a run for a few leaves the rest named", (r2.outOfDateTotal || 0) >= 20, `${r2.outOfDateTotal}`);
  const kept = new Map((await stand()).map(x => [x.donor_id, x.id])), wasRight = [...kept].filter(([d]) => !(r2.outOfDate || []).some(o => o.donorId === d));
  await q(`INSERT INTO groups (id,org_id,name,kind,created_by,created_by_name) VALUES ('grp_f202',$1,'Nobody yet','manual','system:test','test')`, [ORG]).catch(() => {});
  const g1 = await runIt({ again: true, group: "grp_f202", campaign: "none", over: 5000 });   // the list's button: whatever is picked in the boxes
  const now = new Map((await stand()).map(x => [x.donor_id, x.id]));
  ok("17g. the list's button is for everyone, whatever is picked, and the right ones keep their numbers", g1.run.filtered === false && wasRight.length > 0 && wasRight.every(([d, id]) => now.get(d) === id), { f: g1.run.filtered, n: wasRight.length });
  const list = await get(`/receipts/year-end/runs/${g1.run.id}/statements?list=corrects&size=100`), rowsAre = (list.rows || []).map(x => x.name).sort();
  const want = kinds.filter(k => k !== "full").flatMap(k => [`f202_${k}_em`, `f202_${k}_ma`]).sort();
  ok("17g. it says how many correct one the donor already has, and names them", g1.corrects === want.length && JSON.stringify(rowsAre) === JSON.stringify(want), { n: g1.corrects, rowsAre });
  const r3 = await ready(), L = (await get(`/receipts/year-end/runs?year=${Y}`)).ledger, took = L.made.find(m => m.key === "withdrawn");
  ok("17g. made again: none is out of date", (r3.outOfDateTotal || 0) === 0 && /^Made\./.test(r3.builtSentence), r3.builtSentence);
  ok("17h. a statement that went out and was withdrawn is said, with who has it", took && took.n === 4 && (took.rows || []).length === 2 && took.named === 2 && /2 of them had already gone out, and no new one was made: tell those people not to use it\.$/.test(took.sentence) && L.foots, JSON.stringify(took));
  const [{ n }] = await q(`SELECT COUNT(*)::int AS n FROM receipts WHERE org_id=$1 AND voided_at IS NULL AND (sent_at IS NOT NULL OR mailed_at IS NOT NULL)`, [ORG]);
  ok("17i. making them again sent and mailed nothing", n === 0, `${n} say they have gone`);
  // Twice more for the late givers, so an emailed one has an unsent one between it and the newest.
  for (const w of ways) await gift(`m_${w}`, `f202_late_${w}`, 5, `${Y}-12-30`);
  await runIt();
  const paper = async id => { const [r] = await q(`SELECT snapshot, pdf_data FROM receipts WHERE org_id=$1 AND donor_id=$2 AND voided_at IS NULL`, [ORG, id]);
    return { said: r.snapshot.replaces || "", pdf: pdfRuns(Buffer.from(r.pdf_data, "base64")).join(" ") }; };
  const un = await paper("f202_late_un"), pr = await paper("f202_late_pr"), em = await paper("f202_late_em"), ma = await paper("f202_late_ma");
  ok("17j. a statement doesn't say it replaces one that never went out", [un, pr].every(x => !x.said && /Giving Summary/.test(x.pdf) && !/replaces our earlier/.test(x.pdf)), [un.said, pr.said]);
  ok("17k. one that did go out is named, by its own number, however many were made between", [[em, "em"], [ma, "ma"]].every(([x, w]) => x.pdf.includes("replaces our earlier") && x.said.includes(`#${first.get(`f202_late_${w}`)},`)), [em.said, ma.said, first.get("f202_late_em")]);

  // ── a household, and somebody who has died ──
  const person = (id, name, extra = {}) => q(`INSERT INTO donors (id,org_id,name,email,stage,address,city,state,zip,household_id,created_by,created_by_name) VALUES ($1,$2,$3,$4,'active',$5,'Salem','MA','01970',$6,'system:test','test')`, [id, ORG, name, `${id}@f202.test`, extra.address || `${id} Quay`, extra.house || null]);
  for (const h of ["swap", "back", "off"]) { await q(`INSERT INTO households (id,org_id,name,primary_donor_id) VALUES ($1,$2,$3,$4)`, [`hh_${h}`, ORG, `The ${h} Household`, `${h}_a`]);
    await person(`${h}_a`, `Ada ${h}`, { house: `hh_${h}`, address: `${h} Lane` }); await person(`${h}_b`, `Ben ${h}`, { house: `hh_${h}`, address: `${h} Lane` });
    await gift(`${h}_1`, `${h}_a`, 100, `${Y}-03-10`); await gift(`${h}_2`, `${h}_b`, 60, `${Y}-04-10`); }
  await person("f202_dead", "Dell Fixture"); await gift("dead_1", "f202_dead", 80, `${Y}-03-10`);
  await runIt({ again: true });
  ok("17l. a household's right statement isn't called out of date", ((await ready()).outOfDateTotal || 0) === 0);
  await q(`UPDATE donors SET deceased=true WHERE id='f202_dead'`); await api("POST", "/donors/f202_dead/year-end-statement", tok, { year: Y });
  await q(`UPDATE donors SET name='Ada Renamed' WHERE id='swap_a'`);
  ok("17l. nor one whose giver has a new name, or one made for a family", ((await ready()).outOfDateTotal || 0) === 0, (await ready()).outOfDate);
  await q(`UPDATE gifts SET donor_id='swap_b' WHERE id='swap_1'`); await q(`UPDATE gifts SET donor_id='swap_a' WHERE id='swap_2'`);   // the spouses' gifts change places: no total moves
  await api("POST", "/gifts/back_2/refund", tok, { amount: 60, reason: "asked", date: `${Y}-12-30` });
  await q(`UPDATE donors SET household_id=NULL, address='1 Elsewhere' WHERE id='off_b'`);
  await gift("dead_2", "f202_dead", 20, `${Y}-05-10`);
  const r5 = await ready(), row = n => (r5.outOfDate || []).find(o => o.name === n) || { why: [] };
  ok("17m. spouses' gifts that changed places are named, giver by giver", row("The swap Household").why.join(" ") === "It lists the $100.00 gift on March 10, 2025 as Ada swap's. On file, it is Ben swap's. It lists the $60.00 gift on April 10, 2025 as Ben swap's. On file, it is Ada Renamed's.", row("The swap Household"));
  ok("17m. all of one spouse's money refunded is said as a refund, not as a gift that isn't on file", row("The back Household").why.join(" ") === "$60.00 was refunded on December 30, 2025, and it isn't on it.", row("The back Household"));
  ok("17m. a spouse who left the household is named as being on it", row("The off Household").why.join(" ") === "It has Ben off's gifts on it, and they aren't on this statement now.", row("The off Household"));
  ok("17n. somebody who has died: made again from their profile, which is what it says", row("Dell Fixture").hand === true && row("Dell Fixture").why.join(" ") === "A $20.00 gift dated May 10, 2025 isn't on it. Make it again from their profile." && / 1 more is one a run leaves alone: its line says what to do\./.test(r5.builtSentence), [row("Dell Fixture"), r5.builtSentence]);
  await runIt({ again: true });
  const r6 = await ready();
  ok("17n. a run puts the households right and leaves that one named, with no word that a run would help", r6.outOfDateTotal === 1 && r6.outOfDate[0].name === "Dell Fixture" && !/Make the statements again/.test(r6.builtSentence), [r6.outOfDate, r6.builtSentence]);
  await api("POST", "/donors/f202_dead/year-end-statement", tok, { year: Y });
  ok("17n. and from their profile it is put right", (await ready()).outOfDateTotal === 0);

  // ── one with volunteer hours keeps them, and its number, when the list's button is pressed ──
  await q(`INSERT INTO volunteer_shifts (id,org_id,person_id,date,hours,role) VALUES ('vs_f202',$1,'swap_a',$2,4.5,'Sail repair')`, [ORG, `${Y}-01-02`]);
  await runIt({ includeHours: true });
  const h0 = await stand(); await runIt({ again: true });
  ok("17o. making them again keeps the volunteer hours the last run had, so nothing right is made again", JSON.stringify(await stand()) === JSON.stringify(h0));

  // ── the comparison alone ──
  const { whyNot } = require("../../server/receipts/statementOutOfDate");
  const F = (date, c, ded = c, x = {}) => ({ kind: "gift", date, amountCents: c, deductibleCents: ded, ...x }), S = (date, a, ded = a, x = {}) => ({ kind: "gift", date, amount: a, deductibleAmount: ded, ...x });
  const say = (lines, paper, p = {}) => { const t = lines.reduce((n, l) => n + l.amountCents, 0), d = lines.reduce((n, l) => n + l.deductibleCents, 0);
    return whyNot({ lines, totalCents: t, deductibleCents: d }, { amount: paper.reduce((n, l) => n + l.amount, 0), deductible_amount: paper.reduce((n, l) => n + l.deductibleAmount, 0), lines: paper, ...p }, Y); };
  const two = say([F("2025-06-01", 10000), F("2025-07-01", 10000)], [S("March 1, 2025", 100), S("April 1, 2025", 100)]);
  ok("17p. two gifts that could each be the other are named apart, never paired by a guess", two.length === 4 && two.filter(x => / isn't on it\.$/.test(x)).length === 2 && two.filter(x => / that isn't on file for 2025 now\.$/.test(x)).length === 2, two);
  const cross = say([F("2025-03-01", 5000)], [S("March 1, 2025", 100), S("April 1, 2025", 50)]);
  ok("17p. nor one that has the day of one and the amount of another", cross.length === 3 && !cross.some(x => /On file, /.test(x)), cross);
  const twins = say([F("2025-03-01", 10000, 7000), F("2025-03-01", 10000, 8000)], [S("March 1, 2025", 100), S("March 1, 2025", 100)]);
  ok("17p. two alike with something else changed: one true sentence for both", JSON.stringify(twins) === JSON.stringify(["What it says about the $100.00 gifts on March 1, 2025 isn't what is on file now."]), twins);
  ok("17p. an old one with no lines, or lines that don't say what they are, is asked only for its totals", !say([F("2025-03-01", 10000)], [], { amount: 100, deductible_amount: 100 }).length && !say([F("2025-06-01", 10000)], [{ date: "March 1, 2025", amount: 100, deductibleAmount: 100 }]).length
    && say([F("2025-03-01", 10000)], [], { amount: 90, deductible_amount: 90 }).length === 1);
  const ira = say([F("2025-05-01", 500000, 0, { elsewhere: "ira" })], [S("May 1, 2025", 5000, 0)]);
  ok("17p. a gift that isn't counted, with no reason given on the paper", JSON.stringify(ira) === JSON.stringify(["What it says about how the $5,000.00 gift on May 1, 2025 was given isn't right now."]), ira);
  await clear();
}
module.exports = { fix202Checks };
