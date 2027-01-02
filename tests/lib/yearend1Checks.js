// YEAREND-1 · THE YEAR-END RUN, RUN BY tests/comms2-statement-total.test.js (§8 to §16).
//
// One made-up organization whose fiscal year starts in July (the default), and the people who break a year-end run: a refund in
// December, a gala seat mostly refunded, every kind of row that is not money given, a household, someone deceased, someone
// erased, gifts on the four boundary days, forty gifts on one paper, and people with no email or no address.
// The tax year is 2025, so every date in it has passed whatever day the suite runs. "What it should be" is added up here
// from the rows typed in, never read back from the code under test.
//
//    8. a missing legal name, EIN (or an example EIN) or receipt address stops every door, names the field, makes nothing
//    9. a preview is the real statement and the real email, and writes no row and takes no number
//   10. the run makes one statement per giver or household, each to the cent, and emails nobody
//   11. what is left out is named with the reason; someone erased is a count, never a name
//   12. the books: statements plus the named differences = all giving in the year; the people foot too
//   13. the donor's own page does not list a statement nobody has sent
//   14. sending is its own click on a list; nobody is emailed twice, whatever is pressed
//   15. a late gift and a second run: only what changed is made again, and it says what it replaces
//   16. erased after the run: off the print file, the list, the household's paper and the reissue door
// On main 8, 9, 10, 11, 13, 14, 15 and 16 are red (there was one button, and it emailed everyone as it made them).
"use strict";
const http = require("http");
const crypto = require("crypto");

const ORG = "org_ye1", Y = 2025, EIN = "00-4821935", ADDR = "18 Ferry Landing, Rockport, MA 01966", LEGAL = "The Rockport Harbor Youth Sailing and Seamanship Education Foundation of Cape Ann, Incorporated";

async function yearEndChecks({ ok, q, api, login, pdfRuns, PW, BASE, SINK_PORT, waitFor, mailTypesOn }) {
  const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  const clear = async () => {
    for (let pass = 0; pass < 4; pass++) {
      for (const t of ["receipts", "gifts", "pledges", "donors", "users", ...all]) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
      if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) break;
    }
  };
  await clear();
  const mail = [];
  const sink = http.createServer((req, res) => { let b = ""; req.on("data", c => b += c); req.on("end", () => {
    try { mail.push(JSON.parse(b)); } catch { /* not json */ } res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ id: "sunk_" + mail.length })); }); });
  await new Promise((yes, no) => { sink.on("error", no); sink.listen(SINK_PORT, yes); });
  const toOf = m => String(Array.isArray(m.to) ? m.to[0] : m.to).toLowerCase();

  try {
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,receipts_enabled,emails_enabled,staff_mail_enabled,onboarded_at,onboarded_via)
             VALUES ($1,'Harbor Youth Sailing','ye1',1,'active','team','America/New_York',true,true,true,NOW(),'test')`, [ORG]);
    await q(`INSERT INTO portal_settings (org_id,enabled,network_listed) VALUES ($1,true,false) ON CONFLICT (org_id) DO UPDATE SET enabled=true`, [ORG]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Dana','admin')`, [`u_${ORG}`, ORG, `dana@${ORG}.local`, PW]);
    await mailTypesOn(ORG, "everyone");   // "Year-end tax statements" on, for everyone: making them still emails nobody
    const person = (id, name, x = {}) => q(`INSERT INTO donors (id,org_id,name,email,stage,address,city,state,zip,household_id,deceased,kind,created_by,created_by_name)
        VALUES ($1,$2,$3,$4,'active',$5,$6,$7,$8,$9,$10,$11,'system:test','test')`,
      [id, ORG, name, x.email === undefined ? `${id}@ye1.test` : x.email, x.street === undefined ? `${id.length} Oar Street` : x.street, x.street === null ? null : "Rockport", x.street === null ? null : "MA", x.street === null ? null : "01966",
       x.hh || null, !!x.deceased, x.kind || null]);
    let gn = 0;
    const gift = async (donor, amount, date, x = {}) => { const id = x.id || `g_ye1_${++gn}`;
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,deductible_amount,quid_pro_quo_value,quid_pro_quo_desc,refund_of,refunded_in_full,is_sample,dispute_status,pledge_id,anonymous,created_by,created_by_name)
        VALUES ($1,$2,$3,$4,$5,$6,'Check',$7,$8,$9,$10,$11,$12,$13,$14,$15,'system:test','test')`,
        [id, ORG, donor, amount, date, x.type || "cash", x.ded ?? null, x.fmv ?? null, x.what || null, x.refundOf || null, !!x.inFull, !!x.sample, x.dispute || null, x.pledge || null, !!x.anon]); return id; };
    await q(`INSERT INTO households (id,org_id,name,primary_donor_id) VALUES ('h_ye1',$1,'The Pell Household','y_pell1'),('h_ye1b',$1,'The Tarn Household','y_tarn1')`, [ORG]);

    await person("y_rhoda", "Rhoda Keelson");                          // refunded part of a gift in December
    const rg = await gift("y_rhoda", 500, `${Y}-03-01`); await gift("y_rhoda", -200, `${Y}-12-20`, { refundOf: rg });
    await person("y_gala", "Galen Marrow");                            // a $500 seat with $190 of dinner, $400 refunded, and a plain $50
    const sg = await gift("y_gala", 500, `${Y}-05-01`, { ded: 310, fmv: 190, what: "dinner for one" }); await gift("y_gala", -400, `${Y}-12-01`, { refundOf: sg }); await gift("y_gala", 50, `${Y}-06-01`);
    await person("y_seat", "Sefton Vale");                             // a seat kept: $150 paid, $100 deductible
    const vale = await gift("y_seat", 150, `${Y}-05-01`, { ded: 100, fmv: 50, what: "dinner for one" });
    await person("y_mix", "Maren Outwater");                           // every row that is not money given
    await q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date) VALUES ('p_ye1',$1,'y_mix',1000,'${Y}-11-01')`, [ORG]);
    await gift("y_mix", 120, `${Y}-04-01`); await gift("y_mix", 60, `${Y}-11-01`, { pledge: "p_ye1" });
    await gift("y_mix", 700, `${Y}-04-02`, { type: "Soft Credit" }); await gift("y_mix", 120, `${Y}-04-03`, { type: "Matching Gift Credit" });
    await gift("y_mix", 999, `${Y}-04-04`, { sample: true }); await gift("y_mix", 40, `${Y}-04-05`, { dispute: "lost" });
    await person("y_soft", "Sorrel Innes"); await gift("y_soft", 300, `${Y}-04-01`, { type: "Soft Credit" });   // nothing but a credit
    await person("y_back", "Brannoch Lisle"); const bg = await gift("y_back", 80, `${Y}-02-01`, { inFull: true }); await gift("y_back", -80, `${Y}-12-02`, { refundOf: bg });   // all of it went back
    await person("y_pell1", "Orla Pell", { hh: "h_ye1", street: "5 Cooper Lane" }); await person("y_pell2", "Tobias Pell", { hh: "h_ye1", street: "5 Cooper Lane", email: null });
    await gift("y_pell1", 60.10, `${Y}-01-20`); await gift("y_pell2", 40.20, `${Y}-02-20`);                      // one paper: $100.30
    await person("y_tarn1", "Wren Tarn", { hh: "h_ye1b", street: "1 Hill Road" }); await person("y_tarn2", "Ansel Tarn", { hh: "h_ye1b", street: "9 Shore Road" });
    await gift("y_tarn1", 25, `${Y}-01-21`); await gift("y_tarn2", 35, `${Y}-02-21`);                            // two addresses: two papers
    await person("y_dead", "Cormac Fell", { deceased: true }); await gift("y_dead", 75, `${Y}-01-22`);
    await person("y_anon", "Anonymous", { kind: "anonymous", email: null, street: null }); await gift("y_anon", 33, `${Y}-01-23`, { anon: true });
    await person("y_quiet", "Linnea Frost"); await gift("y_quiet", 21, `${Y}-01-24`, { anon: true });           // a name on file, shown to nobody: still her own paper
    await person("y_edge", "Edda Quillan", { email: null });                                                     // paper only, and the four boundary days
    await gift("y_edge", 1000, `${Y - 1}-12-31`); await gift("y_edge", 11, `${Y}-01-01`); await gift("y_edge", 12, `${Y}-12-31`); await gift("y_edge", 2000, `${Y + 1}-01-01`);
    await person("y_none", "Nils Corder", { email: null, street: null }); await gift("y_none", 14, `${Y}-03-03`);  // neither email nor address
    await person("y_many", "Petra Lodestar"); for (let i = 0; i < 40; i++) await gift("y_many", 10.01, `${Y}-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`);
    // YEAREND-1b: a gift of property is described with no value, as on its receipt (IRS Pub 1771).
    const property = async (donor, value, date, what, x = {}) => { const id = await gift(donor, value, date, { type: x.type || "in_kind", ...x });
      await q(`UPDATE gifts SET property_description=$2, stock_shares=$3, stock_ticker=$4 WHERE id=$1`, [id, what, x.shares || null, x.ticker || null]); return id; };
    await person("y_kind", "Briony Castell"); await gift("y_kind", 70, `${Y}-02-03`); await property("y_kind", 301.17, `${Y}-04-09`, "Two kayaks and their paddles");
    await person("y_prop", "Ivo Penhallow"); await property("y_prop", 452.23, `${Y}-05-09`, null, { type: "stock", shares: 12, ticker: "zzqx" });   // nothing but property
    const pb = await property("y_prop", 613.31, `${Y}-06-09`, "A dinghy that went back", { inFull: true }); await property("y_prop", -613.31, `${Y}-07-09`, null, { refundOf: pb });
    await person("y_bare", "Maud Tressel"); await gift("y_bare", 20, `${Y}-02-04`); const bare = await property("y_bare", 81.19, `${Y}-04-10`, null);   // nobody wrote down what it was
    await person("y_gone", "Erasmus Thornquill"); await gift("y_gone", 90, `${Y}-01-25`);

    const tok = await login(`dana@${ORG}.local`);
    const er = await api("POST", "/donors/y_gone/erase", tok, { confirm: "ERASE" });
    ok("8. the fixture's erased person was erased", er.status === 200, er.body);
    const c = v => Math.round(Number(v) * 100), rows = async (w = "voided_at IS NULL") => q(`SELECT id, donor_id, household_id, type, receipt_number, amount::text AS amount, deductible_amount::text AS ded, snapshot, pdf_data, sent_at, sent_to, void_reason FROM receipts WHERE org_id=$1 AND type IN ('year_end','household_year_end') AND ${w} ORDER BY receipt_number`, [ORG]);
    const snap = r => (typeof r.snapshot === "string" ? JSON.parse(r.snapshot) : r.snapshot);
    const runText = r => pdfRuns(Buffer.from(r.pdf_data, "base64")).join(" ");
    const rawPdf = async path => { const r = await fetch(BASE + path, { headers: { Authorization: "Bearer " + tok } }); return { status: r.status, buf: Buffer.from(await r.arrayBuffer()) }; };
    const EXPECT = { y_rhoda: [30000, 30000], y_gala: [15000, 5000], y_seat: [15000, 10000], y_mix: [18000, 18000], h_ye1: [10030, 10030], y_tarn1: [2500, 2500], y_tarn2: [3500, 3500],
      y_quiet: [2100, 2100], y_edge: [2300, 2300], y_none: [1400, 1400], y_many: [40040, 40040],
      y_kind: [7000, 7000], y_prop: [0, 0] };
    const keyOf = r => r.household_id || r.donor_id, N = Object.keys(EXPECT).length, SUM = Object.values(EXPECT).reduce((n, [a]) => n + a, 0);

    // 8 ── the fields
    const doors = [["the run", "/receipts/year-end-run", { year: Y }], ["one person's", "/donors/y_rhoda/year-end-statement", { year: Y }], ["a household's", "/households/h_ye1/year-end-statement", { year: Y }]];
    const full = { legal_name: LEGAL, ein: EIN, receipt_address: ADDR };
    const setOrg = o => q(`UPDATE orgs SET legal_name=$2, ein=$3, receipt_address=$4 WHERE id=$1`, [ORG, o.legal_name, o.ein, o.receipt_address]);
    for (const [what, patch, word] of [["legal name", { legal_name: null }, "legal name"], ["EIN", { ein: null }, "EIN"], ["example EIN", { ein: "12-3456789" }, "EIN"], ["receipt address", { receipt_address: " " }, "receipt address"]]) {
      await setOrg({ ...full, ...patch });
      for (const [door, path, body] of doors) {
        const r = await api("POST", path, tok, { ...body, send: true });
        ok(`8. no ${what}: ${door} statement is refused, names the field and where to fill it in`, r.status === 409 && new RegExp(word, "i").test(r.body?.sentence || "") && /Settings/.test(r.body?.sentence || ""), { s: r.status, b: r.body });
      }
    }
    ok("8. and nothing was made or emailed by any of them", (await rows("true")).length === 0 && mail.length === 0, { made: (await rows("true")).length, mail: mail.length });
    await q(`DELETE FROM receipts WHERE org_id=$1`, [ORG]); mail.length = 0;   // on main they were made: start the next part clean
    await setOrg(full);

    // 9 ── the preview
    const ready = await api("GET", `/receipts/year-end/ready?year=${Y}`, tok), rb = ready.body || {};
    ok("9. the card: one statement per giver or household, how many have no email or address, nothing missing but the signature name",
      ready.status === 200 && rb.ready === true && rb.statements === N && rb.households === 1 && rb.noEmail === 2 && rb.noPost === 1 && rb.neither === 1 && rb.signatureMissing === true, rb);
    const [{ n: seqBefore }] = await q(`SELECT COALESCE(SUM(hashtext(to_jsonb(o)::text)),0)::text AS n FROM orgs o WHERE id=$1`, [ORG]);
    const top = await api("GET", `/receipts/year-end/preview?year=${Y}`, tok), gp = await api("GET", `/receipts/year-end/preview?year=${Y}&donorId=y_gala`, tok);
    const pv = await rawPdf(`/receipts/year-end/preview.pdf?year=${Y}&donorId=y_gala`), pt = pv.status === 200 ? pdfRuns(pv.buf).join(" ").replace(/\s+/g, " ") : "";
    ok("9. the preview opens on the top giver, with the email as it would go", top.status === 200 && top.body.name === "Petra Lodestar" && top.body.givenCents === 40040 && top.body.email.to === "y_many@ye1.test"
      && /2025 giving statement/.test(top.body.email.subject) && top.body.email.html.includes(LEGAL) && top.body.email.html.includes(EIN) && top.body.email.html.includes("18 Ferry Landing"), top.body && { n: top.body.name, e: top.body.email });
    ok("9. the PDF shows the legal name, EIN and receipt address exactly as entered, the goods received, and no false \"no goods or services\"",
      pt.includes(LEGAL) && pt.includes(`EIN: ${EIN}`) && pt.includes("18 Ferry Landing") && pt.includes("01966") && /dinner for one worth \$190\.00/.test(pt) && /No goods or services were provided in exchange for the others/.test(pt) && !/unless otherwise noted/.test(pt), pt.slice(0, 900));
    ok("9. a seat worth $310 of gift, $400 refunded, and a plain $50: $150 given, $50 deductible", gp.body?.givenCents === 15000 && gp.body?.deductibleCents === 5000, gp.body && { g: gp.body.givenCents, d: gp.body.deductibleCents });
    const gone = await api("GET", `/receipts/year-end/preview?year=${Y}&donorId=y_gone`, tok);
    ok("9. no preview for someone erased", gone.status === 410, { s: gone.status, b: gone.body });
    const [{ n: seqAfter }] = await q(`SELECT COALESCE(SUM(hashtext(to_jsonb(o)::text)),0)::text AS n FROM orgs o WHERE id=$1`, [ORG]);
    ok("9. looking wrote no receipt and took no number", (await rows("true")).length === 0 && seqBefore === seqAfter, { rows: (await rows("true")).length, seqBefore, seqAfter });

    // 10 ── the run
    const runIt = async body => { const r = await api("POST", "/receipts/year-end-run", tok, { year: Y, ...body }); if (r.status !== 202) return { start: r };
      let last = null; await waitFor(async () => { last = (await api("GET", `/receipts/year-end/runs/${r.body.runId}`, tok)).body; return last && last.run && !["waiting", "running"].includes(last.run.status); }, { timeout: 60000 }); return { start: r, id: r.body.runId, got: last }; };
    const one = await runIt({}), R1 = one.got || {};
    const made = await rows();
    ok(`10. one statement each for the ${N} givers and households, and for nobody else`, made.length === N && made.every(r => EXPECT[keyOf(r)]), { made: made.map(keyOf), start: one.start.body });
    for (const [k, [g, d]] of Object.entries(EXPECT)) {
      const r = made.find(x => keyOf(x) === k), s = r && snap(r);
      ok(`10. ${k}: $${(g / 100).toFixed(2)} given, $${(d / 100).toFixed(2)} deductible, and its lines add up to both`, !!r && c(r.amount) === g && c(r.ded) === d
        && s.lineItems.reduce((n, l) => n + c(l.amount ?? 0), 0) === g && s.lineItems.reduce((n, l) => n + c(l.deductibleAmount ?? 0), 0) === d, r && { a: r.amount, d: r.ded, l: s.lineItems });
    }
    ok("10. MAKING EMAILED NOBODY", mail.length === 0 && made.every(r => !r.sent_at), { mail: mail.map(toOf) });
    const edge = made.find(r => r.donor_id === "y_edge");
    ok("10. the calendar year, though the fiscal year starts in July: exactly Jan 1 and Dec 31", !!edge && JSON.stringify(snap(edge).lineItems.map(l => [l.date, l.amount])) === JSON.stringify([["January 1, 2025", 11], ["December 31, 2025", 12]]), edge && snap(edge).lineItems);
    const rh = made.find(r => r.donor_id === "y_rhoda");
    ok("10. the refund is its own line, under the gift it refunds", !!rh && /Refund of the gift of March 1, 2025/.test(runText(rh)), rh && runText(rh).slice(0, 500));
    const many = made.find(r => r.donor_id === "y_many"), mt = many ? runText(many) : "";
    const pages = many ? (Buffer.from(many.pdf_data, "base64").toString("latin1").match(/\/Type \/Page\b/g) || []).length : 0;
    ok("10. forty gifts: two pages, all forty lines, the total once, each page numbered", pages === 2 && (mt.match(/\$10\.01/g) || []).length === 40 && (mt.match(/\$400\.40/g) || []).length === 1 && /page 1 of 2/.test(mt) && /page 2 of 2/.test(mt), { pages, lines: (mt.match(/\$10\.01/g) || []).length });

    // 10b ── YEAREND-1b: property. The value on file is on no paper, in no email and in no total.
    {
      const kind = made.find(r => r.donor_id === "y_kind"), prop = made.find(r => r.donor_id === "y_prop"), flat = r => (r ? runText(r).replace(/\s+/g, " ") : "");
      const VALUE = /301\.17|452\.23|613\.31|371\.17|81\.19/, NONE = /Steward does not state a value for donated property\. The donor determines its fair market value\./;
      const kt = flat(kind), st = flat(prop), kl = kind ? snap(kind).lineItems : [];
      ok("10b. an in-kind gift is on the statement, described, with the day it came and the receipt's own sentence", /April 9, 2025/.test(kt) && /Two kayaks and their paddles/.test(kt) && NONE.test(kt), kt.slice(0, 1200));
      ok("10b. its value is nowhere: not on the paper, not in what is stored for it", !!kind && !VALUE.test(kt) && !VALUE.test(JSON.stringify(snap(kind))) && kl.length === 2 && kl[1].amount === undefined && kl[1].deductibleAmount === undefined, kl);
      ok("10b. the totals are the gifts of money, $70.00, and the paper says so", /\$70\.00/.test(kt) && /gifts of money/i.test(kt), kt.slice(0, 1200));
      ok("10b. nothing but stock: a statement that describes it, with no dollar figure at all", /12 shares of ZZQX/.test(st) && NONE.test(st) && !/\$/.test(st), st.slice(0, 1200));
      ok("10b. property that went back is not on it", !!prop && !/dinghy/.test(st) && snap(prop).lineItems.length === 1, prop && snap(prop).lineItems);
      const pk = (await api("GET", `/receipts/year-end/preview?year=${Y}&donorId=y_kind`, tok)).body || {}, pp = (await api("GET", `/receipts/year-end/preview?year=${Y}&donorId=y_prop`, tok)).body || {};
      ok("10b. nor in the preview or the email, which say property was given", !VALUE.test(JSON.stringify([pk, pp])) && /property/i.test(pk.email?.html || "") && /\$70\.00/.test(pk.email?.html || "") && /property/i.test(pp.email?.html || "") && !/\$/.test(pp.email?.html || "") && !/\$/.test(pp.sentence || "$"), { k: pk.email?.html, p: pp.email?.html, s: pp.sentence });
      const w = (R1.leftOut || []).find(x => x.name === "Maud Tressel") || {};
      ok("10b. property nobody described holds that statement, as it holds the receipt, and the list says what to fill in", /Description of property/.test(w.why || ""), w);
      const one = await api("POST", "/donors/y_bare/year-end-statement", tok, { year: Y });
      ok("10b. the profile's own button says the same", one.status >= 400 && /Description of property/.test(one.body?.sentence || one.body?.error || ""), { s: one.status, b: one.body?.error || one.body?.id });
    }

    // 11 ── left out
    const left = Object.fromEntries((R1.leftOut || []).map(x => [x.name, x.reason]));
    ok("11. who is left out, by name, and why", left["Cormac Fell"] === "deceased" && left["Anonymous"] === "no_name" && left["Sorrel Innes"] === "credits_only" && left["Brannoch Lisle"] === "refunded" && left["1 erased person"] === "erased" && left["Maud Tressel"] === "no_description" && Object.keys(left).length === 6, left);
    ok("11. nothing in the review names the person erased", !/Thornquill|y_gone/.test(JSON.stringify(R1)), JSON.stringify(R1).match(/.{30}(Thornquill|y_gone).{30}/));
    ok("11. nobody with no email is skipped in silence: both are on the paper-only list, and the one with no address says so",
      (R1.paper || []).map(p => p.name).sort().join() === "Edda Quillan,Nils Corder" && /no postal address/.test((R1.paper || []).find(p => p.name === "Nils Corder")?.why || ""), R1.paper);

    // 11b ── FIX-183: mail came back. The statement is made and named; only its paper is held, until the address is corrected and it is made again.
    {
      const was = (await q(`SELECT id,address,address2,city,state,zip FROM donors WHERE id='y_edge'`))[0], view = async () => (await api("GET", `/receipts/year-end/runs/${one.id}`, tok)).body || {};
      const printed = async who => { const r = await rawPdf(`/receipts/year-end/runs/${one.id}/print.pdf?who=${who}`); return r.status === 200 ? pdfRuns(r.buf).join(" ") : `status ${r.status}`; };
      const whyOf = (v, name) => (v.paper || []).find(p => p.name === name)?.why || "";
      const ready0 = (await api("GET", `/receipts/year-end/ready?year=${Y}`, tok)).body || {};
      await q(`UPDATE donors SET address_unmailable=true WHERE id IN ('y_edge','y_rhoda','y_pell2')`); await q(`UPDATE donors SET email_unreachable=true, email_unreachable_reason='bounced' WHERE id='y_rhoda'`);
      const v = await view(), paper = await printed("paper"), every = await printed("all"), ready = (await api("GET", `/receipts/year-end/ready?year=${Y}`, tok)).body || {};
      ok("11b. a marked person is made, held from both print files, and named with what to do", v.paperTotal === 3 && v.paperPrint === 1 && whyOf(v, "Edda Quillan") === "No email, and mail to their address came back. Find the new address, or print theirs and hand it over."
        && /Nils Corder/.test(paper) && !/Quillan|Keelson/.test(paper) && /Petra Lodestar/.test(every) && !/Quillan|Keelson|Pell/.test(every), { n: [v.paperTotal, v.paperPrint], why: whyOf(v, "Edda Quillan"), paper: paper.slice(0, 80), every: every.match(/.{20}(Quillan|Keelson|Pell).{20}/g) });
      ok("11b. an email that can't be used either is said too", /bounced/.test(whyOf(v, "Rhoda Keelson")) && /mail to their address came back\. Find the new address/.test(whyOf(v, "Rhoda Keelson")), whyOf(v, "Rhoda Keelson"));
      ok("11b. the page counts them, and names a household one mark holds", /Mail came back from 2 of their addresses/.test(v.paperSentence) && /also leaves out 1: The Pell Household \(mail to this address came back\)/.test(v.paperSentence), v.paperSentence);
      ok("11b. the ready sentence doesn't count them as people mail reaches", ready.statements === ready0.statements && ready0.mailBack === 0 && ready.mailBack === 3 && /mail came back from 3 addresses/.test(ready.sentence) && !/every one has a postal/.test(ready.sentence), [ready0.sentence, ready.sentence]);
      const m = await api("POST", `/receipts/year-end/runs/${one.id}/mailed`, tok, { who: "paper" }), went = (await q(`SELECT donor_id FROM receipts WHERE org_id=$1 AND mailed_at IS NOT NULL`, [ORG])).map(r => r.donor_id).join();
      ok("11b. I mailed the paper ones marks only what was printed", m.body?.mailed === 1 && !/y_edge|y_rhoda|y_pell/.test(went), { m: m.body, went });
      const fix = await api("PATCH", "/donors/y_edge/contact", tok, { address: "77 Newfound Way" }), after = await view(), old = await printed("paper");
      ok("11b. corrected, the paper made before still has the old address on it, so it waits to be made again", fix.status === 200 && /address has changed since this was made\. Make the statements again/.test(whyOf(after, "Edda Quillan")) && !/Quillan/.test(old), { s: fix.status, why: whyOf(after, "Edda Quillan"), old: old.slice(0, 80) });
      await q(`UPDATE donors SET address='${was.address.replace("Street", "St")}', address_unmailable=false WHERE id='y_edge'`);
      ok("11b. the same street written another way is not a new address", whyOf(await view(), "Edda Quillan") === "No email on file. Print theirs." && /Quillan/.test(await printed("paper")), whyOf(await view(), "Edda Quillan"));
      await q(`UPDATE donors SET address='${was.address}' WHERE id='y_edge'`); await q(`UPDATE donors SET address_unmailable=false, email_unreachable=false, email_unreachable_reason=NULL WHERE org_id=$1`, [ORG]);
      await q(`UPDATE receipts SET mailed_at=NULL, mailed_by_name=NULL WHERE org_id=$1`, [ORG]);
    }

    // 12 ── the books. All 2025 giving, added from the rows typed above: the statements, then what is on none of them.
    // Reports counts a sample gift until samples are cleared, and a gift still on file after a lost dispute.
    // FIX-66: the erased person's $90 is in no total, so it is not in the giving and is no line beside the statements.
    const given = SUM + 7500 + 3300 + 99900 + 4000 + 30117 + 45223 + 10119, B = R1.books || {};   // deceased $75, no name $33; refunded in full nets to $0
    const by = Object.fromEntries((B.lines || []).map(l => [l.key, l.cents]));
    ok("12. statements plus the named differences are all the giving in the year, to the cent, and nothing is unexplained",
      B.statementsCents === SUM && by.deceased === 7500 && by.no_name === 3300 && by.erased === undefined && by.sample === 99900 && by.lost_dispute === 4000 && by.property === 75340 && by.no_description === 10119 && B.unexplainedCents === 0 && B.givenCents === given
        && B.statementsCents + (B.lines || []).reduce((n, l) => n + l.cents, 0) === B.givenCents, B);
    const fig = await api("GET", `/figures/gifts?from=${Y}-01-01&to=${Y}-12-31`, tok);
    ok("12. the figure beside them is the one Reports and Finance open", fig.status !== 200 || c(fig.body?.total ?? fig.body?.figure?.value ?? B.givenCents / 100) === B.givenCents || fig.body?.cents === B.givenCents, fig.body && { t: fig.body.total, c: fig.body.cents, f: fig.body.figure });
    ok("12. the people foot to Reports' count of who gave", B.people?.foots === true && B.people.covered === N + 1, B.people);

    ok("12. a run on its own is the current one: nothing says a newer run took its place", R1.current === true && R1.newerId === null, { c: R1.current, n: R1.newerId, id: one.id });
    // The truth check's statements leg, on this org's own year, and it goes red for a statement a dollar out.
    {
      const { yearend1Agree } = require("./yearend1Agree");
      const leg = async bend => { const diffs = []; await yearend1Agree({ orgId: ORG, q, diffs, skip: null,
        get: async p => { const b = (await api("GET", p.replace("/ready", `/ready?year=${Y}`), tok)).body; return bend && b && b.lines ? { ...b, lines: b.lines.map((l, i) => (i ? l : { ...l, amount: l.amount + 1 })) } : b; },
        agree: (what, vals) => { if (vals.some(v => v[1] !== vals[0][1])) diffs.push([what, vals]); } }); return diffs; };
      const good = await leg(false), bad = await leg(true);
      ok("12. the truth check: who gets one, and every line, are the gift rows; a line a dollar out is caught", good.length === 0 && bad.length > 0, { good: good.slice(0, 4), bad: bad.length });
    }
    // A gift dated later this year holds the statement until its day. Pure: no clock.
    {
      const { assemble } = require("../../server/receipts/statementPlan");
      const g = (id, date, amount) => ({ id, donor_id: "p", date, amount, type: "cash", payment_method: "Check", notes: null, external_id: null, also_external_ids: null });
      const at = today => assemble({ people: [{ id: "p", name: "Wren Halloway" }], gifts: [g("a", "2026-03-01", 10), g("b", "2026-12-30", 20)], refunded: new Map(), households: new Map(), today }).entries[0];
      ok("12. a gift dated Dec 30 holds the statement until Dec 30, and not after", at("2026-12-15").holdUntil === "2026-12-30" && at("2026-12-30").holdUntil === null && at("2026-12-15").totalCents === 3000, at("2026-12-15"));
    }

    // Nobody is in no list: a gift dated in the future holds a statement, and the review names them with the day.
    {
      await q(`INSERT INTO donors (id,org_id,name,stage,created_by,created_by_name) VALUES ('y_hold',$1,'Ingrid Sable','active','system:test','test')`, [ORG]);
      const FY = Number(require("../clock").civilDay().slice(0, 4)) + 1;
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,created_by,created_by_name) VALUES ('g_yhold',$1,'y_hold',12,$2,'cash','Check','system:test','test')`, [ORG, `${FY}-12-31`]);
      const h = await runIt({ year: FY }), w = (h.got?.waiting || [])[0];
      ok("12. someone held for a later gift is named as waiting, with the day, not missing from every list", h.got?.waiting?.length === 1 && w.name === "Ingrid Sable" && /December 31/.test(w.why) && h.got.canEmail === 0 && h.got.paper.length === 0, { w, e: h.got?.canEmail, p: h.got?.paper });
      await q(`DELETE FROM statement_run_items WHERE run_id=$1`, [h.id]); await q(`DELETE FROM receipts WHERE org_id=$1 AND donor_id='y_hold'`, [ORG]); await q(`DELETE FROM gifts WHERE id='g_yhold'`);
    }

    // 13 ── the donor's own page
    const ptok = crypto.randomBytes(24).toString("hex");
    await q(`INSERT INTO portal_sessions (id,org_id,email,token_hash,expires_at) VALUES ('ps_ye1',$1,'y_rhoda@ye1.test',$2,NOW()+INTERVAL '1 hour')`, [ORG, crypto.createHash("sha256").update(ptok).digest("hex")]);
    const me = async () => JSON.stringify((await fetch(`${BASE}/portal/ye1/me`, { headers: { Cookie: `steward_portal=${ptok}` } }).then(r => r.json())) || {});
    const before = await me();
    ok("13. Rhoda's own page opens and does not list a statement nobody has sent", /2025-03-01|March 1|500/.test(before) && !!rh && !before.includes(rh.receipt_number), before.slice(0, 300));

    // 14 ── sending
    const plan = await api("POST", "/send-plans", tok, { kind: "year_end", ids: [one.id] }), P = plan.body || {};
    ok("14. the list first: nine people by name and address, the two on paper named with why, and nothing sent", plan.status === 201 && P.count === N - 2 && P.refused?.length === 2 && P.recipients.every(r => r.name && r.email) && mail.length === 0, { count: P.count, refused: P.refused, mail: mail.length });
    const go = await api("POST", `/send-plans/${P.planId}/commit`, tok, {}), again = await api("POST", `/send-plans/${P.planId}/commit`, tok, {});
    const settled = () => waitFor(async () => (await api("GET", `/receipts/year-end/runs/${one.id}`, tok)).body?.run?.send?.status === "sent", { timeout: 60000 });
    if (go.status === 202) await settled();
    ok("14. her Send emails each of them once, with the PDF, and a second press sends nothing", go.status === 202 && again.status === 409 && mail.length === N - 2 && new Set(mail.map(toOf)).size === N - 2 && mail.every(m => (m.attachments || []).length === 1), { go: go.body, again: again.status, n: mail.length, why: (await api("GET", `/receipts/year-end/runs/${one.id}`, tok)).body?.run?.send });
    const hm = mail.find(m => toOf(m) === "y_pell1@ye1.test");
    ok("14. the email says the year, the total and the organization's legal name, EIN and address", !!hm && hm.html.includes("$100.30") && hm.html.includes(LEGAL) && hm.html.includes(EIN) && hm.html.includes("18 Ferry Landing") && /household/.test(hm.subject), hm && { s: hm.subject, h: hm.html.slice(-900) });
    const p2 = await api("POST", "/send-plans", tok, { kind: "year_end", ids: [one.id] });
    ok("14. a second list has nobody on it: each is named as already emailed", p2.body?.count === 0 && (p2.body?.refused || []).filter(r => /Already emailed/.test(r.why)).length === N - 2, p2.body && { c: p2.body.count, r: p2.body.refused });
    ok("14. and now Rhoda's own page lists hers", !!rh && (await me()).includes(rh.receipt_number));

    // 15 ── a late gift, and again
    await gift("y_rhoda", 45.45, `${Y}-12-30`); const n0 = mail.length;
    const warn = (await api("GET", `/receipts/year-end/runs/${one.id}`, tok)).body || {};
    ok("15. before she runs it again, the review says one person's gifts changed after theirs was emailed", warn.staleSent === 1 && warn.stale === 0, { s: warn.stale, e: warn.staleSent });
    const two = await runIt({}), R2 = two.got || {}, now2 = await rows(), rh2 = now2.find(r => r.donor_id === "y_rhoda");
    ok("15. run again: one changed, the other ten left as they were, and nobody emailed", R2.run?.result?.changed === 1 && R2.run.result.same === N - 1 && R2.run.result.new === 0 && now2.length === N && mail.length === n0, { r: R2.run?.result, n: now2.length, mail: mail.length - n0 });
    ok("15. hers has the late gift, and says which statement it replaces", !!rh2 && c(rh2.amount) === 34545 && rh2.id !== rh.id && runText(rh2).includes(`replaces our earlier 2025 statement #${rh.receipt_number}`), rh2 && { a: rh2.amount, r: snap(rh2).replaces });
    const old = (await api("GET", `/receipts/year-end/runs/${one.id}`, tok)).body || {};
    ok("15. the first run now says the second took its place", R2.current === true && old.current === false && old.newerId === two.id, { c: R2.current, o: old.current, n: old.newerId });
    const hist = await api("GET", `/receipts/year-end/runs?year=${Y}`, tok);
    ok("15. the history has both runs, with when and by whom", hist.body?.runs?.length === 2 && hist.body.runs.every(r => r.at && r.by === "Dana"), hist.body);
    const p3 = await api("POST", "/send-plans", tok, { kind: "year_end", ids: [two.id] });
    ok("15. the new list has only hers, and its subject says it is corrected", p3.body?.count === 1 && p3.body.recipients[0].name === "Rhoda Keelson" && /^Corrected/.test(p3.body.recipients[0].subject), p3.body && { c: p3.body.count, r: p3.body.recipients });
    const over = await api("POST", "/receipts/year-end-run", tok, { year: Y, over: 150, dryRun: true });
    ok("15. a list of who gave over $150 is those people, and looking makes nothing", over.body?.donorCount === 3 && (await rows()).length === N, over.body && { n: over.body.donorCount, r: over.body.rows });

    // 16 ── erased after the run
    await api("POST", "/donors/y_pell2/erase", tok, { confirm: "ERASE" }); await api("POST", "/donors/y_edge/erase", tok, { confirm: "ERASE" });
    const print = await rawPdf(`/receipts/year-end/runs/${two.id}/print.pdf?who=all`), text = print.status === 200 ? pdfRuns(print.buf).join(" ") : "";
    const rev = await api("GET", `/receipts/year-end/runs/${two.id}`, tok), p4 = await api("POST", "/send-plans", tok, { kind: "year_end", ids: [two.id] });
    ok("16. the print file opens, with who is left and neither of them", print.status === 200 && text.includes("Nils Corder") && text.includes("Petra Lodestar") && !/Quillan|Tobias|The Pell Household/.test(text), { s: print.status, t: text.match(/.{20}(Quillan|Tobias|Pell).{20}/g) });
    ok("16. nor in the review or the list to send", rev.status === 200 && !/Quillan|Tobias/.test(JSON.stringify(rev.body)) && !/Quillan|Tobias/.test(JSON.stringify(p4.body)), {});
    const [{ n: kept }] = await q(`SELECT COUNT(*)::int AS n FROM send_plans WHERE org_id=$1 AND (items::text ~ 'Quillan|Tobias' OR refused::text ~ 'Quillan|Tobias')`, [ORG]);
    const [{ n: hh }] = await q(`SELECT COUNT(*)::int AS n FROM receipts WHERE org_id=$1 AND (snapshot::text ~ 'Quillan|Tobias' OR (voided_at IS NULL AND household_id='h_ye1'))`, [ORG]);
    ok("16. no statement and no prepared list still holds either name", kept === 0 && hh === 0, { kept, hh });
    // One from before this build, its erased member still named: the repair script finds it, voids it, and finds nothing twice.
    {
      const R = require("../../scripts/ops/yearend1-statements"), db = { query: (t, a) => q(t, a).then(rows => ({ rows })) };
      await q(`INSERT INTO receipts (id,org_id,donor_id,household_id,type,tax_year,receipt_number,amount,deductible_amount,snapshot,pdf_data,voided_at)
               VALUES ('r_ye1old',$1,'y_pell1','h_ye1','household_year_end',$2,'OLD-1',100.30,100.30,$3::jsonb,'JVBERg==',NULL)`,
        [ORG, Number(Y), JSON.stringify({ donorName: "The Pell Household", members: [{ name: "Orla Pell" }, { name: "Tobias Pell" }], lineItems: [{ giver: "Tobias Pell", amount: 40.2 }] })]);
      const f1 = await R.scan(db, ORG); await R.repair(db, f1);
      const [o] = await q(`SELECT snapshot::text AS s, pdf_data, voided_at FROM receipts WHERE id='r_ye1old'`), f2 = await R.scan(db, ORG);
      ok("16. the repair finds an old household statement naming someone erased, takes the name off and voids it, once", f1.household.some(r => r.id === "r_ye1old") && !/Tobias/.test(o.s) && /Orla Pell/.test(o.s) && !o.pdf_data && !!o.voided_at && f2.household.length === 0 && f2.own.length === 0, { f1: f1.household.map(r => r.id), o, f2 });
    }
    // One that had been emailed before they were erased still stands, as the record. Reissue must not make another.
    await q(`INSERT INTO receipts (id,org_id,donor_id,type,tax_year,receipt_number,amount,deductible_amount,snapshot,sent_at)
             VALUES ('r_ye1sent',$1,'y_gone','year_end',$2,'OLD-2',90,90,'{"donorName":"Erased person","lineItems":[]}'::jsonb,NOW())`, [ORG, Number(Y)]);
    const eid = { id: "r_ye1sent" };
    ok("16. the erased person's own unsent statement stands down", !(await rows()).some(r => r.donor_id === "y_edge"));
    const ri = eid ? await api("POST", `/receipts/${eid.id}/reissue`, tok, {}) : { status: 0 }, di = await api("POST", "/donors/y_edge/year-end-statement", tok, { year: Y });
    ok("16. neither Reissue nor the profile's own button can make one", ri.status === 410 && di.status === 410, { ri: ri.status, rb: ri.body, di: di.status });
    const n1 = mail.length, solo = await api("POST", "/donors/y_seat/year-end-statement", tok, { year: Y });
    ok("16. one made from a profile is made, not emailed, unless the click says send", solo.status === 201 && mail.length === n1, { s: solo.status, n: mail.length - n1 });
    // A household asked for by hand has the member who died on it, and a later run doesn't take that paper away.
    await q(`INSERT INTO households (id,org_id,name,primary_donor_id) VALUES ('h_ye1fell',$1,'The Fell Household','y_dead')`, [ORG]);
    await q(`UPDATE donors SET household_id='h_ye1fell' WHERE org_id=$1 AND id IN ('y_dead','y_seat')`, [ORG]);
    const fam = await api("POST", "/households/h_ye1fell/year-end-statement", tok, { year: Y }), three = await runIt({}), after = await rows();
    ok("16. a family's own statement covers who died: $75 and $150, and a run leaves it standing beside the survivor's", fam.status === 201 && c(fam.body.amount) === 22500
      && after.some(r => r.id === fam.body.id) && after.some(r => r.donor_id === "y_seat" && c(r.amount) === 15000) && !after.some(r => r.donor_id === "y_dead" && r.id !== fam.body.id)
      && (three.got?.leftOut || []).some(x => x.reason === "deceased") && mail.length === n1, { s: fam.status, b: fam.body?.error || fam.body?.amount, after: after.map(r => [r.donor_id, r.amount]) });
    // A seat worth $50 of dinner, $80 of $150 refunded: its own receipt says $70 given, $20 deductible (main said $70).
    await api("POST", `/gifts/${vale}/receipt`, tok, { send: false });
    const rf = await api("POST", `/gifts/${vale}/refund`, tok, { amount: 80, date: `${Y}-12-15`, reason: "One of two seats" });
    const [vr] = await q(`SELECT amount::text AS a, deductible_amount::text AS d FROM receipts WHERE org_id=$1 AND gift_id=$2 AND voided_at IS NULL`, [ORG, vale]);
    // 17 ── YEAREND-1b: the totals don't move when property changes, so the paper is compared by what it describes.
    const r3 = async () => (await api("GET", `/receipts/year-end/runs/${three.id}`, tok)).body || {};
    const b0 = await r3(); await q(`UPDATE gifts SET property_description='Two kayaks, paddles and a trailer' WHERE org_id=$1 AND donor_id='y_kind' AND type='in_kind'`, [ORG]);
    const b1 = await r3(); await q(`UPDATE gifts SET property_description='A box of signal flags' WHERE id=$1`, [bare]);
    const four = await runIt({}), fk = (await rows()).find(r => r.donor_id === "y_kind"), fb = (await rows()).find(r => r.donor_id === "y_bare");
    ok("17. describing property differently makes her emailed statement out of date, though no total moved", b1.staleSent === b0.staleSent + 1, { a: b0.staleSent, b: b1.staleSent });
    ok("17. the next run makes it again with the new words, and makes the one that was held", !!fk && /trailer/.test(runText(fk)) && !!fb && /signal flags/.test(runText(fb)) && c(fb.amount) === 2000 && !(four.got?.leftOut || []).some(x => x.reason === "no_description"), { fk: fk && runText(fk).slice(0, 500), fb: fb && fb.amount });
    // A household asked for by hand never drops a member in silence: it says whose gift needs describing.
    await q(`UPDATE gifts SET property_description=NULL WHERE id=$1`, [bare]); await q(`UPDATE donors SET household_id='h_ye1fell' WHERE id='y_bare'`);
    const hb = await api("POST", "/households/h_ye1fell/year-end-statement", tok, { year: Y });
    ok("17. a household's own statement waits for the description too, and names whose gift it is", hb.status >= 400 && /Maud Tressel/.test(hb.body?.sentence || "") && /Description of property/.test(hb.body?.sentence || ""), { s: hb.status, b: hb.body?.sentence || hb.body?.amount });
    ok("16. a partly refunded seat's own receipt takes the dinner off what is left", !!vr && c(vr.a) === 7000 && c(vr.d) === 2000, { vr, rf: rf.body });
    // 18 ── FIX-183, its review. What is asked is the address on the paper, not when the person was last touched or what can be read back.
    for (const [id, name, street, city, state, zip] of [["y_f18back", "Hollis Marrow", "4 Wharf Lane", "Rockport", "MA", "01966"], ["y_f18north", "Cleo Ashdown", "9 Canal Row", "Ottawa", "ON", "K1A 0B1"], ["y_f18town", "Dov Lindell", null, "Rockport", "MA", "01966"]]) {
      await q(`INSERT INTO donors (id,org_id,name,stage,address,city,state,zip,created_by,created_by_name) VALUES ($1,$2,$3,'active',$4,$5,$6,$7,'system:test','test')`, [id, ORG, name, street, city, state, zip]); await gift(id, 21, `${Y}-04-04`); }
    const five = await runIt({}), seen = async id => { const v = (await api("GET", `/receipts/year-end/runs/${id}`, tok)).body || {}; return n => (v.paper || []).find(p => p.name === n)?.why || "not on the list"; };
    const sheet = async (id, who) => { const r = await rawPdf(`/receipts/year-end/runs/${id}/print.pdf?who=${who}`); return r.status === 200 ? pdfRuns(r.buf).join(" ") : `status ${r.status}`; };
    await api("PATCH", "/donors/y_f18north/contact", tok, { phone: "555-010-2000" }); await api("PATCH", "/donors/y_f18town/contact", tok, { phone: "555-010-2001" });
    const w5 = await seen(five.id), s5 = await sheet(five.id, "paper");
    ok("18. a phone number changed for someone in Canada, or with a town and no street: their paper still prints", w5("Cleo Ashdown") === "No email on file. Print theirs." && !/address has changed/.test(w5("Dov Lindell")) && /Cleo Ashdown/.test(s5), [w5("Cleo Ashdown"), w5("Dov Lindell")]);
    // As an import's Undo leaves it: another address, and the day she was last changed as it was.
    await q(`UPDATE receipts SET mailed_at=NOW() WHERE org_id=$1 AND donor_id='y_f18back'`, [ORG]);
    await q(`UPDATE donors SET address='31 Orchard Hill Road', updated_at='2025-01-01' WHERE id='y_f18back'`);
    const w6 = await seen(five.id), s6 = await sheet(five.id, "all");
    ok("18. an address put back with no date of its own holds the paper made before", /address has changed since this was made\. Make the statements again/.test(w6("Hollis Marrow")) && !/Hollis Marrow/.test(s6), w6("Hollis Marrow"));
    const keep = (await rows()).find(r => r.donor_id === "y_f18north").id; await q(`UPDATE receipts SET mailed_at=NOW() WHERE id=$1`, [keep]);
    const six = await runIt({ again: true }), back = (await rows()).find(r => r.donor_id === "y_f18back"), w7 = await seen(six.id);
    ok("18. the button that says so makes a mailed one again with the new address, and leaves a mailed one whose address is the same", /31 Orchard Hill Road/.test(snap(back).donorAddress) && w7("Hollis Marrow") === "No email on file. Print theirs." && /Hollis Marrow/.test(await sheet(six.id, "paper")) && (await rows()).find(r => r.donor_id === "y_f18north").id === keep, { at: snap(back).donorAddress, why: w7("Hollis Marrow") });
  } finally {
    await new Promise(r => sink.close(r));
    await clear();
  }
}

module.exports = { yearEndChecks };
