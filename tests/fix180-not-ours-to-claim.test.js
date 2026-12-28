// tests/fix180-not-ours-to-claim.test.js · FIX-180. The build's one new suite. It guards what donors are told about tax.
//
// A gift straight from an IRA, from a donor-advised fund or through a workplace giving program is never called
// tax-deductible: not in the preview, the email, the statement, the receipt or a letter. It stays on all of them, at the
// amount given, with a sentence that says why. Made-up people, one organization, a spreadsheet and a workplace report
// brought in through the real import. What each figure should be is typed here by hand.
//
//   §1 the rule itself: which gifts, whose name is Ira, a query that leaves a column out
//   §2 one person per kind of gift: the preview, the email, the stored paper and its PDF agree to the cent
//   §3 a household, a gala seat beside an IRA gift, refunds, a gift marked not deductible by hand
//   §4 the gift's own receipt, and the letters
//   §5 a paper made before this build: it draws its old words, and neither "Email it" nor the list sends it
//
// PROVEN ABLE TO FAIL: on main §1 to §5 are red. Planted one at a time, each red: the rule ignores the method (§1, §2);
// 0 returned before what was received is worked out (§2, §3: "goods or services worth $5,000.00"); the rule 
// gift_type (§1: Ira Stone); external_id dropped from the statement's query (§2: every statement is refused).
"use strict";
const http = require("http");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, SINK_PORT, waitFor, mailTypesOn } = require("./helpers");

const ORG = "org_f180", Y = 2025, PW = "loadtest1234";
const IRA_WHY = "We haven't counted it as tax-deductible, because money given straight from an IRA is usually left out of your taxable income already, and the same gift can't also be deducted.";
const FUND_WHY = "We haven't counted it as tax-deductible, because the tax receipt comes from the organization that runs the fund.";
const WORK_WHY = "We haven't counted it as tax-deductible, because the tax receipt comes from the organization that runs the program.";
const ASK = "If you're not sure how to report it, please ask your tax adviser.";
const c = v => Math.round(Number(v || 0) * 100), usd = n => "$" + (n / 100).toLocaleString("en-US", { minimumFractionDigits: 2 });
const flat = s => String(s || "").replace(/<[^>]+>/g, " ").replace(/&#39;|&#x27;|&apos;/g, "'").replace(/\s+/g, " ").replace(/ ([.,:])/g, "$1").replace(/tax- deductible/g, "tax-deductible");
const snapOf = r => (typeof r.snapshot === "string" ? JSON.parse(r.snapshot) : r.snapshot);

async function pdfText(buf) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise;
  let out = "";
  for (let i = 1; i <= doc.numPages; i++) out += (await (await doc.getPage(i)).getTextContent()).items.map(t => t.str).join(" ") + " ";
  return flat(out);
}
async function clear() {
  const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 4; pass++) {
    for (const t of ["receipts", "gifts", "donors", "users", ...all]) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) break;
  }
}

(async () => {
  console.log("fix180-not-ours-to-claim (FIX-180)");
  await clear();
  const mail = [];
  const sink = http.createServer((req, res) => { let b = ""; req.on("data", x => b += x); req.on("end", () => {
    try { mail.push(JSON.parse(b)); } catch { /* not json */ } res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ id: "sunk_" + mail.length })); }); });
  await new Promise((yes, no) => { sink.on("error", no); sink.listen(SINK_PORT, yes); });

  // ── §1 the rule ──────────────────────────────────────────────────────────
  console.log("\n§1 whose tax receipt it is");
  let RULE = {};
  try { RULE = require("../shared/numbers/deductibleElsewhere"); } catch { /* red on main */ }
  const D = require("../shared/numbers/deductible");
  const way = g => { try { return RULE.deductibleElsewhere({ type: "cash", payment_method: null, notes: null, external_id: null, also_external_ids: null, ...g }); } catch (e) { return e.message; } };
  const WAYS = [["a method QCD", { payment_method: "QCD" }, "ira"], ["QCDs", { payment_method: "QCDs" }, "ira"], ["an account named in full", { payment_method: "Individual Retirement Account" }, "ira"], ["DAFpay", { payment_method: "DAFpay" }, "daf"],
    ["the file's own Q.C.D.", { payment_method: "Other", notes: "Method in your file: Q.C.D." }, "ira"], ["typed, then matched to a workplace report", { payment_method: "Check", also_external_ids: ["file:benevity:TX1"] }, "work"], ["typed, then matched to a fund's list", { payment_method: "Check", external_id: "ch_1", also_external_ids: ["ch_2", "file:grant:made-up-fund:77"] }, "daf"], ["matched to a card payment", { payment_method: "Check", also_external_ids: ["file:ch_9"] }, null],
    ["IRA QCD", { payment_method: "IRA QCD" }, "ira"], ["an RMD", { payment_method: "RMD" }, "ira"],
    ["Steward's own word", { payment_method: "Qualified charitable distribution" }, "ira"], ["a retirement distribution", { payment_method: "Retirement Dist" }, "ira"],
    ["DAF", { payment_method: "DAF" }, "daf"], ["donor advised, no hyphen", { payment_method: "Donor Advised Fund" }, "daf"], ["the type daf", { type: "DAF" }, "daf"], ["the type qcd", { type: "qcd" }, "ira"],
    ["the file's own method", { payment_method: "Other", notes: "Spring. Method in your file: QCD - Fidelity. Thanked" }, "ira"],
    ["a workplace report's key", { payment_method: "Check", external_id: "benevity:TX1:match" }, "work"], ["a fund's grant key", { payment_method: "Check", external_id: "grant:made-up-fund:77" }, "daf"],
    ["a check in memory of Ira Stone", { payment_method: "Check", notes: "In memory of Ira Stone Sr", gift_type: "ira" }, null], ["a word that only holds the letters", { payment_method: "Miranda Transfer" }, null],
    ["payroll, which nobody can tell", { payment_method: "Payroll" }, null], ["an ordinary card", { payment_method: "Card" }, null]];
  for (const [what, g, want] of WAYS) ok(`§1 ${what}: ${want || "ours to state"}`, way(g) === want, way(g));
  for (const col of ["type", "payment_method", "notes", "external_id", "also_external_ids"]) {
    const g = { amount: 10, type: "cash", payment_method: "Check", notes: null, external_id: null, also_external_ids: null }; delete g[col];
    let threw = null; try { D.giftDeductibleCents(g); } catch (e) { threw = e.message; }
    ok(`§1 a row read without ${col} is refused, not called deductible`, !!threw && threw.includes(col), threw);
  }

  // ── the organization, its file and its workplace report ──────────────────
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,receipts_enabled,emails_enabled,staff_mail_enabled,onboarded_at,onboarded_via,legal_name,ein,receipt_address,receipt_signature_name)
           VALUES ($1,'Tern Island Trust','f180',1,'active','team','America/New_York',true,true,true,NOW(),'test','Tern Island Trust Inc.','00-5193820','7 Lantern Row, Gloucester, MA 01930','Dana Reed')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_f180',$1,'dana@f180.local',$2,'Dana','admin')`, [ORG, bcrypt.hashSync(PW, 4)]);
  await mailTypesOn(ORG, "everyone");
  const tok = await login("dana@f180.local", PW);
  const SR = await import("../shared/sheetRead.js");
  const bringIn = async (fileName, text) => {
    const r = await api("POST", "/sheet-import/commit", tok, { fileName, sheets: [{ name: "Gifts", grid: SR.gridFromText(text) }], answers: {}, background: true, previewOrgId: ORG });
    let job = r.body || {};
    if (job.importId) await waitFor(async () => { job = (await api("GET", `/sheet-import/jobs/${encodeURIComponent(r.body.importId)}`, tok)).body || {}; return job.status !== "running"; }, { timeout: 60000 });
    return job.status;
  };
  const row = (n, amount, date, method, note = "") => `${n} Fixture,${n.toLowerCase()}@f180.test,1 Oar St,Rockport,MA,01966,"${amount}",${date},${method},${note}`;
  await bringIn("gifts.csv", ["Name,Email,Address,City,State,Zip,Amount,Date,Payment Method,Notes",
    row("Ada", "5,000.00", `${Y}-05-01`, "QCD"), row("Bo", "5,000.00", `${Y}-05-01`, "QCD"), row("Bo", "100.00", `${Y}-06-01`, "Check"), row("Cy", "2,000.00", `${Y}-05-01`, "DAF"),
    row("Di", "3,000.00", `${Y}-05-01`, "IRA QCD"), row("Stone", "250.00", `${Y}-05-01`, "Check", "In memory of Ira Stone Sr"), row("Pat", "80.00", `${Y}-05-01`, "Check")].join("\n") + "\n");
  // Typed by hand first: the report brings the same gift, Steward asks, and Dana answers "Same gift".
  await q(`INSERT INTO donors (id,org_id,name,email,stage,created_by,created_by_name) VALUES ('d_f180_ott',$1,'Ottilie Brandreth','ottilie.brandreth@example.test','active','system:test','test')`, [ORG]);
  const byHand = await api("POST", "/donors/d_f180_ott/gifts", tok, { amount: "50", date: "2026-08-03", paymentMethod: "Check", type: "cash" });
  await bringIn("workplace.csv", require("fs").readFileSync(require("path").join(__dirname, "fixtures/import/reports/workplace-giving.csv"), "utf8"));
  const asked = (((await api("GET", "/giving-sources/duplicates", tok)).body || {}).questions || []).filter(x => x.donorId === "d_f180_ott");
  const answered = asked[0] ? await api("POST", `/giving-sources/duplicates/${asked[0].id}/same-gift`, tok, {}) : {};
  const [kept] = await q(`SELECT external_id, also_external_ids FROM gifts WHERE org_id=$1 AND donor_id='d_f180_ott' AND also_external_ids IS NOT NULL`, [ORG]);
  ok("§2 fixture: the typed $50 is the report's gift now, and keeps the report's key beside its own", asked.length === 1 && answered.status === 200 && kept && !kept.external_id && /^file:benevity:/.test(kept.also_external_ids[0]), { typed: byHand.status, asked: asked.length, answered: answered.body, kept });
  const hand = async (id, name, x = {}) => q(`INSERT INTO donors (id,org_id,name,email,stage,address,city,state,zip,household_id,created_by,created_by_name) VALUES ($1,$2,$3,$4,'active','9 Oar St','Rockport','MA','01966',$5,'system:test','test')`,
    [id, ORG, name, `${id}@f180.test`, x.hh || null]);
  const gift = (id, donor, amount, date, method, x = {}) => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,quid_pro_quo_value,quid_pro_quo_desc,deductible_amount,refund_of,created_by,created_by_name)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'system:test','test')`, [id, ORG, donor, amount, date, x.of ? "refund" : "cash", method, x.fmv ?? null, x.fmv ? "a dinner" : null, x.ded ?? null, x.of || null]);
  await hand("d_f180_fay", "Fay Typed");
  const typed = await api("POST", "/donors/d_f180_fay/gifts", tok, { amount: "1500", date: `${Y}-07-01`, paymentMethod: "DAF", type: "cash" });
  await hand("d_f180_jo", "Jo Dinner"); await gift("g_f180_jo", "d_f180_jo", 1000, `${Y}-04-01`, "Qualified charitable distribution", { fmv: 190, ded: 810 });
  await hand("d_f180_kay", "Kay Refund"); await gift("g_f180_kay", "d_f180_kay", 1000, `${Y}-04-01`, "Qualified charitable distribution"); await gift("g_f180_kayr", "d_f180_kay", -400, `${Y}-06-01`, null, { of: "g_f180_kay" });
  await hand("d_f180_lou", "Lou Mixed"); await gift("g_f180_lou1", "d_f180_lou", 500, `${Y}-04-01`, "Card", { fmv: 190, ded: 310 }); await gift("g_f180_lou2", "d_f180_lou", 700, `${Y}-05-01`, "Qualified charitable distribution");
  await hand("d_f180_moe", "Moe Zeroed"); await gift("g_f180_moe", "d_f180_moe", 900, `${Y}-04-01`, "QCD", { ded: 0 });   // somebody wrote "nothing is deductible" on it: that is not goods received
  await hand("d_f180_sal", "Sal Seat"); await gift("g_f180_sal", "d_f180_sal", 150, `${Y}-04-01`, "Card", { fmv: 50, ded: 100 });
  await hand("d_f180_una", "Una Late"); await gift("g_f180_una0", "d_f180_una", 1000, `${Y - 1}-04-01`, "QCD"); await gift("g_f180_unar", "d_f180_una", -400, `${Y}-02-01`, null, { of: "g_f180_una0" }); await gift("g_f180_una1", "d_f180_una", 500, `${Y}-03-01`, "Check");
  await q(`INSERT INTO households (id,org_id,name,primary_donor_id) VALUES ('h_f180',$1,'The Vane Household',NULL)`, [ORG]);
  await hand("d_f180_vi", "Vi Vane", { hh: "h_f180" }); await hand("d_f180_wes", "Wes Vane", { hh: "h_f180" });
  await gift("g_f180_vi", "d_f180_vi", 600, `${Y}-04-01`, "QCD"); await gift("g_f180_wes", "d_f180_wes", 75, `${Y}-04-02`, "Check");
  ok("§2 fixture: the typed fund gift is on file", typed.status === 201 || typed.status === 200, typed.body);

  const people = Object.fromEntries((await q(`SELECT id, name FROM donors WHERE org_id=$1`, [ORG])).map(d => [d.name, d.id]));
  const work = await q(`SELECT g.id, g.donor_id, d.name, g.amount::text AS amount, g.external_id, left(g.date::text,4) AS y FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND g.external_id LIKE 'benevity:%' AND g.amount > 0`, [ORG]);
  const giver = work.find(g => !/:match$/.test(g.external_id) && g.donor_id !== "d_f180_ott" && !/anonymous/i.test(g.name)), match = work.find(g => /:match$/.test(g.external_id));
  ok("§2 fixture: the workplace report is on file, a person's gift and the company's match", !!giver && !!match, work.length);

  // ── §2 and §3 every paper, to the cent ───────────────────────────────────
  console.log("\n§2 the preview, the email, the paper and its PDF");
  const WAY = { ira: (n) => `${usd(n)} came straight from an IRA. ${IRA_WHY}`, daf: n => `${usd(n)} came from a donor-advised fund. ${FUND_WHY}`, work: n => `${usd(n)} came through a workplace giving program. ${WORK_WHY}` };
  const STAFF = { ira: "came straight from an IRA", daf: "came from a donor-advised fund", work: "came through a workplace giving program" };
  const NOTE = { ira: "Straight from an IRA, not counted as tax-deductible here", daf: "From a donor-advised fund, not counted as tax-deductible here", work: "Through a workplace giving program, not counted as tax-deductible here" };
  // name: [given, deductible, way, dollars that way]
  const WANT = { "Ada Fixture": [500000, 0, "ira", 500000], "Bo Fixture": [510000, 10000, "ira", 500000], "Cy Fixture": [200000, 0, "daf", 200000], "Di Fixture": [300000, 0, "ira", 300000], "Fay Typed": [150000, 0, "daf", 150000],
    "Jo Dinner": [100000, 0, "ira", 100000], "Kay Refund": [60000, 0, "ira", 60000], "Lou Mixed": [120000, 31000, "ira", 70000], "Moe Zeroed": [90000, 0, "ira", 90000], "The Vane Household": [67500, 7500, "ira", 60000] };
  const read = async (id, year) => {
    const p = (await api("GET", `/receipts/year-end/preview?year=${year}&donorId=${encodeURIComponent(id)}`, tok)).body || {};
    const r = await fetch(`${process.env.BASE || "http://localhost:5601"}/receipts/year-end/preview.pdf?year=${year}&donorId=${encodeURIComponent(id)}`, { headers: { Authorization: "Bearer " + tok } });
    return { p, html: flat(p.email && p.email.html), pdf: r.status === 200 ? await pdfText(Buffer.from(await r.arrayBuffer())) : `PDF ${r.status}` };
  };
  const check = async (label, id, [given, ded, w, n], year = Y) => {
    const { p, html, pdf } = await read(id, year), all = [p.sentence, html, pdf].join(" | ");
    ok(`§2 ${label}: ${usd(given)} given, ${usd(ded)} deductible, the lines add up to both`, p.givenCents === given && p.deductibleCents === ded
      && (p.lines || []).reduce((s, l) => s + c(l.amount), 0) === given && (p.lines || []).reduce((s, l) => s + c(l.deductibleAmount), 0) === ded, { g: p.givenCents, d: p.deductibleCents, e: p.error });
    ok(`§2 ${label}: no paper says all of it, or calls the money goods`, html.length > 100 && !/all of it/i.test(all) && !all.includes(`worth ${usd(n)}`) && !/the rest is the value/.test(all) && !/The difference is/.test(all), all.slice(0, 700));
    ok(`§2 ${label}: the email and the PDF say why, and whom to ask, once each`, [html, pdf].every(t => t.split(WAY[w](n)).length === 2 && t.split(ASK).length === 2), { html: html.slice(0, 700), pdf: pdf.slice(300, 1500) });
    ok(`§2 ${label}: the email states the deductible part only when there is one`, ded ? html.includes(`${usd(ded)} of it is tax-deductible.`) : !/of it is tax-deductible/.test(html), html.slice(0, 500));
    ok(`§2 ${label}: beside the gift, and the two totals`, pdf.includes(NOTE[w]) && pdf.includes(`Total given in ${year} ${usd(given)}`) && pdf.includes(`Total tax-deductible contributions ${usd(ded)}`), pdf.slice(300, 1500));
    const staff = ded ? `${p.name} gave ${usd(given)} in ${year}, ${usd(ded)} of it tax-deductible. ${usd(n)} ${STAFF[w]}, which isn't counted. Nothing is saved or sent by looking.`
      : `${p.name} gave ${usd(given)} in ${year}. None of it is counted as tax-deductible: ${usd(n)} ${STAFF[w]}. Nothing is saved or sent by looking.`;
    ok(`§2 ${label}: what staff read`, p.sentence === staff, { got: p.sentence, want: staff });
    return { p, html, pdf };
  };
  const seen = {};
  for (const [name, want] of Object.entries(WANT)) seen[name] = await check(name, name === "The Vane Household" ? "d_f180_vi" : people[name], want);
  if (giver) { const own = work.filter(g => g.donor_id === giver.donor_id && g.y === giver.y).reduce((s, g) => s + c(g.amount), 0); await check("a workplace gift", giver.donor_id, [own, 0, "work", own], Number(giver.y)); }
  await check("typed by hand, then matched to the report", "d_f180_ott", [10000, 0, "work", 10000], 2026);
  if (match) { const own = work.filter(g => g.donor_id === match.donor_id && g.y === match.y).reduce((s, g) => s + c(g.amount), 0); await check("the company's match", match.donor_id, [own, 0, "work", own], Number(match.y)); }

  for (const [name, given] of [["Stone Fixture", 25000], ["Pat Fixture", 8000]]) {
    const { p, html, pdf } = await read(people[name], Y);
    ok(`§2 ${name}: an ordinary gift, all of it still deductible, in the words it always had`, p.deductibleCents === given && html.includes(`you gave ${usd(given)} in 1 gift. All of it is tax-deductible.`)
      && p.sentence === `${name} gave ${usd(given)} in ${Y}, all of it tax-deductible. Nothing is saved or sent by looking.` && !pdf.includes("not counted") && !pdf.includes(ASK) && !JSON.stringify(p.lines).includes("elsewhere"), { s: p.sentence, html: html.slice(0, 300) });
  }

  console.log("\n§3 seats, refunds, a household");
  const seat = await read("d_f180_sal", Y);
  ok("§3 a seat with nothing else: the words are the ones it always had", seat.html.includes("$100.00 of it is tax-deductible: the rest is the value of goods or services you received, shown beside each gift.")
    && seat.pdf.includes("The difference is the value of goods or services you received, shown beside each gift."), seat.html.slice(0, 400));
  const lou = seen["Lou Mixed"], GOODS = "The value of goods or services you received is not deductible and is shown beside each gift.";
  ok("§3 a gala seat beside an IRA gift: $190.00 of dinner once, and the goods sentence in the email and on the paper, each in its own words", lou.html.includes(GOODS) && lou.pdf.includes(`${ASK} The value of goods or services you received is not counted either, and is shown beside each gift.`) && lou.pdf.split("$190.00").length === 2 && !/worth \$700\.00/.test(lou.pdf), lou.pdf.slice(300, 1500));
  ok("§3 the IRA gift that bought a dinner says what was received", seen["Jo Dinner"].pdf.includes("a dinner worth $190.00") && !seen["Jo Dinner"].html.includes(GOODS), seen["Jo Dinner"].pdf.slice(300, 1300));
  ok("§3 the refund under an IRA gift is $0 of deductible, never below", (seen["Kay Refund"].p.lines || []).map(l => c(l.deductibleAmount)).join() === "0,0", seen["Kay Refund"].p.lines);
  ok("§3 a gift marked $0 deductible by hand is not goods received", !/goods or services worth/.test(seen["Moe Zeroed"].pdf) && seen["Moe Zeroed"].pdf.includes("No goods or services were provided in exchange for these contributions."), seen["Moe Zeroed"].pdf.slice(300, 1300));
  ok("§3 the household's paper names both givers, and only one line is left out", (seen["The Vane Household"].p.lines || []).filter(l => l.elsewhere).length === 1 && /Vi Vane gave \$600\.00; Wes Vane gave \$75\.00/.test(seen["The Vane Household"].pdf), seen["The Vane Household"].p.lines);
  const una = await read("d_f180_una", Y);
  ok("§3 this year's refund of last year's IRA gift takes nothing off this year's deductible $500, and no paper blames goods or says $500 of $100", una.p.givenCents === 10000 && una.p.deductibleCents === 50000
    && !/goods or services you received/.test(una.html + una.pdf) && !/\$500\.00 of it/.test(una.html + una.p.sentence) && !/All of it/.test(una.html), { s: una.p.sentence, html: una.html.slice(0, 400), g: una.p.givenCents, d: una.p.deductibleCents });

  // ── §4 the receipt and the letters ───────────────────────────────────────
  console.log("\n§4 the gift's own receipt, and the letters");
  const giftsOf = async id => q(`SELECT id, date::text AS date, amount::text AS amount FROM gifts WHERE org_id=$1 AND donor_id=$2 ORDER BY date`, [ORG, id]);
  const receipt = async gid => { const r = await api("POST", `/gifts/${gid}/receipt`, tok, { send: false }); const [x] = await q(`SELECT * FROM receipts WHERE org_id=$1 AND gift_id=$2 AND voided_at IS NULL`, [ORG, gid]); return { s: r.status, row: x, pdf: x ? await pdfText(Buffer.from(x.pdf_data, "base64")) : "" }; };
  const ada = (await giftsOf(people["Ada Fixture"]))[0], ar = await receipt(ada.id), jr = await receipt("g_f180_jo"), sr = await receipt("g_f180_sal"), kr = await receipt("g_f180_kay");
  ok("§4 an IRA gift's receipt: the amount, no goods, the reason and whom to ask, and $0.00 stored as deductible",
    ar.row && c(ar.row.deductible_amount) === 0 && c(ar.row.amount) === 500000 && ar.pdf.includes(`No goods or services were provided in exchange for this contribution. This gift came straight from an IRA. ${IRA_WHY} ${ASK}`), { s: ar.s, pdf: ar.pdf });
  ok("§4 one that bought a dinner says so, and claims nothing", jr.row && c(jr.row.deductible_amount) === 0 && /provided: a dinner \(estimated fair market value \$190\.00\)\. This gift came straight from an IRA\./.test(jr.pdf) && !/is tax-deductible|deductible amount is/.test(jr.pdf), jr.pdf);
  ok("§4 one partly refunded: what remains, $0.00 deductible", kr.row && c(kr.row.amount) === 60000 && c(kr.row.deductible_amount) === 0, kr.row && kr.row.deductible_amount);
  ok("§4 an ordinary seat's receipt is as it was", sr.row && c(sr.row.deductible_amount) === 10000 && sr.pdf.includes("Only the amount of your contribution in excess of that value, $100.00, is tax-deductible.") && !sr.pdf.includes(ASK), sr.pdf);

  const letter = async (ids, templateId) => (((await api("POST", "/acknowledgments/letters/preview", tok, { giftIds: ids, templateId })).body || {}).letters || [])[0] || {};
  const bo = await letter((await giftsOf(people["Bo Fixture"])).map(g => g.id));
  ok("§4 a letter for both of Bo's gifts", (bo.text || "").includes(`May 1, ${Y}: your gift of $5,000.00, which came straight from an IRA, so we haven't counted it as tax-deductible.`)
    && bo.text.includes("your gift of $100.00, all of it deductible: $100.00.") && bo.text.includes("In all you gave $5,100.00, and the deductible amount of these 2 gifts is $100.00."), bo.text);
  const jl = await letter(["g_f180_jo"]);
  ok("§4 a letter for one that bought something", (jl.text || "").includes("You received goods or services valued at $190.00. This gift came straight from an IRA, so we haven't counted it as tax-deductible.") && !/deductible amount is/.test(jl.text), jl.text);
  await q(`INSERT INTO ack_letter_templates (id,org_id,name,body) VALUES ('t_f180',$1,'Tax letter','Dear {{salutation}}, the deductible amount of your gift is {{deductible_amount}}.')`, [ORG]);
  const tl = await letter([ada.id], "t_f180");
  ok("§4 her own tax letter that states the amount says why it is $0.00", /deductible amount of your gift is \$0\.00\./.test(tl.text || "") && tl.text.includes("This gift came straight from an IRA, so we haven't counted it as tax-deductible."), tl.text);
  await q(`INSERT INTO campaigns (id,org_id,name) VALUES ('c_f180',$1,'Boathouse')`, [ORG]);
  await q(`UPDATE gifts SET campaign_id='c_f180' WHERE org_id=$1 AND donor_id = ANY($2::text[])`, [ORG, [people["Bo Fixture"]]]);
  const NOTCOUNTED = "Gifts from an IRA, a donor-advised fund or a workplace giving program aren't counted in it.";
  const gl = (await api("POST", "/letters/giving/preview", tok, { campaignId: "c_f180", from: `${Y}-01-01`, to: `${Y}-12-31` })).body || {};
  ok("§4 the letters list: $100.00 deductible, and what isn't counted", c(gl.deductible) === 10000 && (gl.deductibleSentence || "").endsWith(`$100.00 in all. ${NOTCOUNTED}`), gl.deductibleSentence);
  await q(`UPDATE gifts SET campaign_id='c_f180' WHERE org_id=$1 AND donor_id=$2`, [ORG, people["Pat Fixture"]]); await q(`UPDATE gifts SET campaign_id=NULL WHERE org_id=$1 AND donor_id=$2`, [ORG, people["Bo Fixture"]]);
  const gp = (await api("POST", "/letters/giving/preview", tok, { campaignId: "c_f180", from: `${Y}-01-01`, to: `${Y}-12-31` })).body || {};
  ok("§4 with ordinary gifts only, the list says what it always said", (gp.deductibleSentence || "").endsWith("$80.00 in all."), gp.deductibleSentence);
  const word = await fetch(`${process.env.BASE || "http://localhost:5601"}/acknowledgments/templates/docx/preview`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + tok },
    body: JSON.stringify({ layout: { body: [{ type: "paragraph", runs: [{ text: "Dear {{first_name}}, {{deductible_amount}} of your gift is deductible." }] }] } }) });
  const wt = word.status === 200 ? await pdfText(Buffer.from(await word.arrayBuffer())) : `HTTP ${word.status} ${await word.text()}`;
  ok("§4 the made-up donor in a Word letter's preview still reads $110.00", /\$110\.00/.test(wt), wt.slice(0, 300));

  // ── §5 a paper made before this build ────────────────────────────────────
  console.log("\n§5 a paper from before");
  const run = await api("POST", "/receipts/year-end-run", tok, { year: Y });
  const runId = run.body && run.body.runId; let R = {};
  await waitFor(async () => { R = (await api("GET", `/receipts/year-end/runs/${runId}`, tok)).body || {}; return R.run && !["waiting", "running"].includes(R.run.status); }, { timeout: 60000 });
  const paperOf = async key => (await q(`SELECT * FROM receipts WHERE org_id=$1 AND (donor_id=$2 OR household_id=$2) AND type IN ('year_end','household_year_end') AND voided_at IS NULL`, [ORG, key]))[0];
  const bp = await paperOf(people["Bo Fixture"]);
  ok("§5 the stored paper says what the preview said", bp && c(bp.amount) === 510000 && c(bp.deductible_amount) === 10000 && snapOf(bp).lineItems[0].elsewhere === "ira", bp && bp.deductible_amount);
  // As it was stored before: nothing said about where the money came from, and all of it claimed.
  const before = async (r, ded) => { const s = snapOf(r); for (const l of s.lineItems) { delete l.elsewhere; l.deductibleAmount = l.amount; } s.totalDeductible = ded; await q(`UPDATE receipts SET snapshot=$2, deductible_amount=$3 WHERE id=$1`, [r.id, JSON.stringify(s), ded]); return s; };
  const oldSnap = await before(bp, 5100);
  const oldText = await pdfText(await require("../server/receipts/receiptPdf").renderReceiptPdf(oldSnap));
  ok("§5 the old paper draws the words it had", oldText.includes("Total tax-deductible contributions $5,100.00") && !oldText.includes("not counted") && !oldText.includes("Total given in"), oldText.slice(200, 900));
  const send = id => api("POST", `/receipts/${id}/email`, tok, {});
  const no = await send(bp.id), STALE = "This statement is out of date. Make it again, then send it.";
  ok("§5 \"Email it\" on the old paper is refused, says what to do, and nothing goes", no.status === 409 && (no.body?.sentence || "").endsWith(STALE) && mail.length === 0, { s: no.status, b: no.body, mail: mail.length });
  const vane = await paperOf("h_f180"); await before(vane, 675);
  const hn = await send(vane.id);
  ok("§5 a household's old paper too", hn.status === 409 && (hn.body?.sentence || "").endsWith(STALE), hn.body);
  // The same two totals, for the other reason: a fund's gift that somebody corrects to an IRA's.
  const cy = await paperOf(people["Cy Fixture"]); await q(`UPDATE gifts SET payment_method='QCD', type='cash' WHERE org_id=$1 AND donor_id=$2`, [ORG, people["Cy Fixture"]]);
  const cn = await send(cy.id);
  ok("§5 a paper that gives the wrong reason is out of date though its totals match", cn.status === 409 && (cn.body?.sentence || "").endsWith(STALE), cn.body);
  const plan = (await api("POST", "/send-plans", tok, { kind: "year_end", ids: [runId] })).body || {};
  const why = n => ((plan.refused || []).find(r => r.name === n) || {}).why || "";
  ok("§5 the list holds all three back and says to make them again", ["Bo Fixture", "The Vane Household", "Cy Fixture"].every(n => /Make the statements again/.test(why(n))) && !(plan.recipients || []).some(r => /Bo|Vane|Cy /.test(r.name)), plan.refused);
  const card = (await api("GET", `/receipts/year-end/ready?year=${Y}`, tok)).body || {};
  ok("§5 and the card doesn't count them as made", card.built === card.statements - 3, { built: card.built, statements: card.statements });
  const again = await api("POST", `/donors/${people["Bo Fixture"]}/year-end-statement`, tok, { year: Y }), sent = again.body && again.body.id ? await send(again.body.id) : {};
  ok("§5 made again, it goes, and says $100.00", sent.status === 200 && mail.length === 1 && flat(mail[0].html).includes("$100.00 of it is tax-deductible."), { again: again.status, sent: sent.body, mail: mail.length });
  const pat = await paperOf(people["Pat Fixture"]), ps = await send(pat.id);
  ok("§5 an ordinary paper nobody changed still goes on one click", ps.status === 200 && mail.length === 2, ps.body);
  const jd = await paperOf("d_f180_vi"); ok("§5 nobody in the household has a second paper", !jd || jd.type === "household_year_end", jd && jd.type);
  await q(`UPDATE donors SET deceased=true WHERE id='d_f180_wes'`);
  const fam = await api("POST", "/households/h_f180/year-end-statement", tok, { year: Y }), famSent = fam.body && fam.body.id ? await send(fam.body.id) : {};
  ok("§5 one a family asked for, with someone who has died on it, is not called out of date", famSent.status === 200, { fam: fam.status, sent: famSent.body });

  await clear();
  await new Promise(r => sink.close(r));
  await closeDb();
  summary();
})().catch(async e => { console.error(e); try { await clear(); await closeDb(); } catch {} process.exit(1); });
