// tests/lib/fix89Checks.js · FIX-89. EVERY DATE, NAME AND AMOUNT IN A SENTENCE COMES FROM THE RECORD.
//
//   callList      run by tests/insights.test.js (§CL). A stand-in model answers with a wrong date, a wrong amount and ** marks;
//                 none of it reaches a row, and every fact on a row is the person's own. The five plus the rest is everybody (§F5).
//   connection    run by tests/flows15.test.js (§6). Stripe took gifts, then their donor went to the Trash, then for good.
//   plans         run by tests/atlas16-every-path.test.js (§3). One canceled plan of somebody in the Trash, on four surfaces.
//   oneDay        run by tests/atlas16-every-path.test.js (§3). A charge due after 7 PM Eastern, and /status's last bar.
//   dates         run by tests/import-invariant.test.js (§C). "next Friday" set aside by name; a Date column not used is said.
//
// RED ON MAIN (74dda0970), each run there: §CL has no list (404); §F5 names nobody; the Stripe card reads "nothing has moved
// yet" once its donor is purged; recurring.csv has no canceled plan while the page has one; the donor's record says the next
// charge is a day later than the plan list; the sheet with an unused Date column says nothing about it.
"use strict";
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");
const { dayOffset, testNow } = require("../clock");
const ROOT = path.join(__dirname, "..", "..");
const freePort = () => new Promise(r => { const s = http.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });

async function callList({ ok, api, q, freshOrg }) {
  const ORG = "org_f89calls", tok = await freshOrg(ORG, "Call List (test)");
  await q(`UPDATE orgs SET ai_enabled=true WHERE id=$1`, [ORG]).catch(() => {});
  const P = {}, G = {};
  const person = async (key, name, gifts, more = {}) => {
    const id = P[key] = `${ORG}_${key}`;
    await q(`INSERT INTO donors (id,org_id,name,email,phone,notes,created_at,deceased,do_not_contact,do_not_call) VALUES ($1,$2,$3,$4,$5,$6,NOW() - INTERVAL '3000 days',$7,$8,$9)`,
      [id, ORG, name, `${key}@f89.test`, more.phone || null, more.notes || null, !!more.deceased, !!more.dnc, !!more.noCall]);
    G[key] = gifts;
    for (const [days, amount, thanked] of gifts) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,thanked_at,created_by) VALUES ($1,$2,$3,$4,$5,'one-time','check',$6,'system:test')`,
      [`g_${id}_${days}`, ORG, id, amount, dayOffset(-days), thanked ? new Date(testNow()).toISOString() : null]);
    if (more.talk) await q(`INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by) VALUES ($1,$2,$3,'call','spoke',$4,'system:test')`, [`i_${id}`, ORG, id, dayOffset(-more.talk)]);
  };
  await person("rufus", "Rufus Tallgrass", [[284, 325, false]], { phone: "555-0142" });
  await person("maud", "Maud Pellerin", [[875, 500, true], [725, 500, true], [575, 500, true], [425, 1200, true]], { talk: 200, notes: "PRIVATE-ON-LIST" });
  await person("hollis", "Hollis Marchetti", [[874, 400, true], [724, 400, true], [574, 400, true], [424, 900, true]], { phone: "555-0177" });
  await person("gone", "Gideon Passed", [[430, 5000, true], [800, 5000, true]], { deceased: true });
  await person("dnc", "Delphine Quiet", [[430, 6000, true], [800, 6000, true]], { dnc: true, notes: "PRIVATE-NOT-LISTED" });
  await person("nocall", "Norbert Mailonly", [[873, 3000, true], [723, 3000, true], [573, 3000, true], [423, 7000, true]], { noCall: true });
  await person("never", "Nerys Nogift", []);
  await require("../../shared/numbers/donorTotals").recomputeStoredTotals(q, ORG, Object.values(P));

  let list = null;
  for (let i = 0; i < 40; i++) { list = await api("GET", "/insights/call-list", tok); if (list.status !== 200 || !list.body.preparing) break; await new Promise(r => setTimeout(r, 1000)); }
  const rows = (list.body && list.body.rows) || [], named = k => rows.find(r => r.donorId === P[k]);
  ok("§CL the Call List is Steward's own: a row a person, with one reason, their last gift, last contact and phone", list.status === 200 && rows.length >= 3 && rows.every(r => r.name && r.reason && r.lastGift && r.lastContact), { status: list.status, rows });
  const lastOf = k => G[k].slice().sort((a, b) => a[0] - b[0])[0];
  ok("§CL every last gift is that person's newest gift, amount and day", rows.length > 0 && Object.keys(P).filter(named).every(k => { const [d, a] = lastOf(k), g = named(k).lastGift; return g.cents === a * 100 && g.date === dayOffset(-d); }), rows.map(r => [r.name, r.lastGift]));
  ok("§CL last contact is the one logged, or says none is; a phone number is the record's, or says there is none",
    !!named("maud") && named("maud").lastContact.date === dayOffset(-200) && named("maud").phone === null && /No phone/.test(named("maud").phoneWords) && !!named("rufus") && named("rufus").lastContact.words === "No contact logged" && named("rufus").phone === "555-0142", [named("maud"), named("rufus")]);
  ok("§CL nobody who has died, asked not to be contacted or is marked do not call is on it, and the do not call is said", rows.length > 0 && !["gone", "dnc", "nocall", "never"].some(named) && /do not call/.test(list.body.sentence), [rows.map(r => r.name), list.body && list.body.sentence]);
  ok("§CL whoever waits for a thank-you is on it to be thanked, never asked", !!named("rufus") && named("rufus").kind === "thank" && !/\bask (?:for(?! nothing)|them|if)\b/i.test(named("rufus").words), named("rufus"));
  const a = (list.body && list.body.account) || {};
  ok("§CL it says how many are on it and out of how many, and the parts add up to everybody", new RegExp(`^${rows.length} (person|people) on this list, out of ${a.total}\\.`).test((list.body || {}).sentence || "") && a.five + a.done + a.aside + a.more + a.rest === a.total, [a, (list.body || {}).sentence]);

  // The model: a clean sentence on row 1, a wrong date and ** marks on row 2, a wrong amount on row 3, and a row nobody has.
  let sent = "";
  const clean = "Say hello and ask how the family is keeping.";
  const mock = http.createServer((req, res) => { let b = ""; req.on("data", d => { b += d; }); req.on("end", () => { sent += b;
    res.writeHead(200, { "Content-Type": "application/json" });
    const lines = [{ row: 2, sentence: "**Rufus Tallgrass** gave on March 3, so call soon." }, { row: 3, sentence: "Thank them for the $9,999 gift." }, { row: 1, sentence: clean }, { row: 99, sentence: "Call Nobody Atall." }];
    res.end(JSON.stringify({ id: "msg_t", type: "message", role: "assistant", model: "x", stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu_1", name: "call_lines", input: { lines } }], usage: { input_tokens: 1, output_tokens: 1 } })); }); });
  await new Promise(r => mock.listen(0, r));
  const port = await freePort();
  const child = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: ["ignore", "ignore", "ignore"], env: { ...process.env, PORT: String(port), ANTHROPIC_API_KEY: "sk-ant-test-dummy", ANTHROPIC_BASE_URL: `http://localhost:${mock.address().port}`,
    DISABLE_BACKGROUND_TICKS: "1", TEST_MODE: "1", JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: "re_dummy_local", SENTRY_DSN: "" } });
  const B = `http://localhost:${port}`, H = { "Content-Type": "application/json", Authorization: "Bearer " + tok };
  try {
    let up = false;
    for (let i = 0; i < 180 && !up; i++) { await new Promise(r => setTimeout(r, 500)); up = await fetch(B + "/health").then(r => r.ok).catch(() => false); }
    const post = async () => { const r = await fetch(B + "/insights/call-list/words", { method: "POST", headers: H, body: "{}" }); return r.json().catch(() => ({})); };
    const w = up ? await post() : {}, words = w.words || {}, all = JSON.stringify(words);
    ok("§CL a model's wrong date, wrong amount and ** marks reach no row, and its clean sentence does", w.ai === "on" && Object.keys(words).length === 1 && Object.values(words)[0] === clean && !/\*\*|March|9,999|Nobody/.test(all), w);
    ok("§CL the model is sent no note, no phone number, and nobody who isn't on the list", sent.length > 0 && !/PRIVATE-|555-01|Gideon|Delphine|Norbert|Nerys/.test(sent), sent.slice(0, 1200));
    const n0 = sent.length;
    await q(`UPDATE orgs SET ai_enabled=false WHERE id=$1`, [ORG]);
    const off = up ? await post() : {};
    ok("§CL with AI off the model is not asked, and each row keeps Steward's own sentence", off.ai === "off" && Object.keys(off.words || {}).length === 0 && sent.length === n0 && rows.length > 0 && rows.every(r => /^[A-Z][^*\u2014\u2013]+\.$/.test(r.words)), off);
  } finally { child.kill(); mock.close(); }

  // §F5 Home's five: open, done, aside, waiting and the rest are everybody, and the rest are named.
  const five = (await api("GET", "/home/five", tok)).body || {}, f = five.account || {};
  const total = Number((await q(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND deleted_at IS NULL`, [ORG]))[0].n);
  ok("§F5 the five, who is done, set aside and waiting, and who isn't counted add up to everybody", f.total === total && f.five + f.done + f.aside + f.more + f.rest === total, f);
  const homeOrder = (five.open || []).map(r => r.donorId), listOrder = rows.map(r => r.donorId).filter(id => homeOrder.includes(id));
  ok("§CL whoever is on both is in the same order on the Call List as in Home's five", listOrder.length > 0 && JSON.stringify(listOrder) === JSON.stringify(homeOrder.filter(id => listOrder.includes(id))), { home: (five.open || []).map(r => [r.name, r.stakeCents]), list: rows.map(r => r.name) });
  ok("§F5 whoever isn't counted is named with why, never left out in silence", f.rest > 0 && ["Gideon Passed (has died)", "Delphine Quiet (is marked do not contact)", "Nerys Nogift (has no gift on file)"].every(s => (five.restSentence || "").includes(s)), five.restSentence);
}

// The Stripe card after everybody whose gifts came through it is gone: `card()` reads it, `del()` trashes them, `purge()` empties the Trash.
async function connection({ ok, card, del, purge }) {
  const NOTHING = /nothing has (?:moved|come through)/i;
  await del();
  const t = JSON.stringify(await card());
  ok("§6 FIX-89 with its donor in the Trash, the Stripe card never says nothing has moved or come through", t.length > 2 && !NOTHING.test(t), (t.match(/[^"]*nothing has[^"]*/gi) || []));
  await purge();
  const p = JSON.stringify(await card());
  ok("§6 FIX-89 ...nor once the Trash is emptied, when no gift row is left to read", p.length > 2 && !NOTHING.test(p), (p.match(/[^"]*nothing has[^"]*/gi) || []));
}

// One canceled offline plan whose person is then deleted: the list, the month's change, Atlas and recurring.csv.
async function plans({ ok, api, q, tok, orgId, donorId, today, csvRows, askAtlas }) {
  const roster = async () => (((await api("GET", "/recurring/roster", tok)).body || {}).subs || []).filter(s => s.displayStatus === "canceled").length;
  const n0 = await roster(), m0 = (await api("GET", "/recurring/movement", tok)).body.waterfall;
  const mk = await api("POST", `/donors/${donorId}/offline-plans`, tok, { amount: 15, frequency: "monthly", startDate: today, method: "check" });
  await api("POST", `/offline-plans/${mk.body.id}/cancel`, tok, { confirmed: true });
  await q(`UPDATE donors SET deleted_at=NOW() WHERE id=$1 AND org_id=$2`, [donorId, orgId]);
  const listed = await roster(), m1 = (await api("GET", "/recurring/movement", tok)).body.waterfall;
  const inFile = (await csvRows()).filter(l => /,canceled,/.test(l)), said = (await askAtlas("How many recurring gifts have been canceled?")).lines.join(" ");
  ok("§3 FIX-89 a canceled plan of somebody in the Trash is on the page and in recurring.csv, the same count", listed === n0 + 1 && inFile.length === listed, { n0, listed, inFile });
  ok("§3 FIX-89 ...Atlas says that count, and how many are in the Trash", new RegExp(`\\b${listed}\\b`).test(said) && /in the Trash/.test(said), said);
  ok("§3 FIX-89 ...and Change this month still leaves it out of the money, and says so", m1.net === m0.net && !!m1.inTrash && m1.inTrash.count === 1 && /in the Trash/.test(m1.inTrash.sentence), m1);
  await q(`UPDATE donors SET deleted_at=NULL WHERE id=$1 AND org_id=$2`, [donorId, orgId]);
}

// 01:30 UTC on the 24th is the evening of the 23rd in New York.
async function oneDay({ ok, api, q, tok, orgId, donorId, askAtlas }) {
  // The fleet read one gift as Mar 14 in Search and Atlas and Mar 15 elsewhere; the gift's row says Mar 15. Not reproduced on
  // main, so this passes there too: it is the pin that keeps the two of them on the row's own day.
  const gday = dayOffset(-40), DD = await import("../../shared/displayDate.js");
  await api("POST", `/donors/${donorId}/gifts`, tok, { amount: 325, date: gday, type: "cash", paymentMethod: "Check" });
  const found = JSON.stringify((await api("GET", "/search?q=" + encodeURIComponent("Isolde Trashworth"), tok)).body || {}), told = (await askAtlas("Tell me about Isolde Trashworth")).lines.join(" ");
  ok("§3 FIX-89 Search and Atlas give a gift the day on its row", !found.includes(dayOffset(-41)) && told.includes(DD.displayDate(gday).replace(/, \d{4}$/, "")), { gday, found: found.slice(0, 600), told });
  const OT = require("../../shared/numbers/orgTime"), at = `${dayOffset(31)}T01:30:00Z`, day = dayOffset(30);
  const [org] = await q(`SELECT timezone FROM orgs WHERE id=$1`, [orgId]);
  const want = OT.orgDayOf(at, org), id = `rs_f89_${orgId}`;
  await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,amount,interval,status,current_period_end,created_at) VALUES ($1,$2,$3,$4,20,'month','active',$5,NOW())`, [id, orgId, donorId, `sub_f89_${orgId}`, at]);
  const st = (await api("GET", `/donors/${donorId}/rail`, tok)).body || {}, said = JSON.stringify(st);
  ok("§3 FIX-89 a charge due at 8:30 PM Eastern is that day on the donor's record, never the next", want === day && !!st.recurring && st.recurring.nextCharge === day, { want, recurring: st.recurring, st: said.slice(0, 500) });
  await q(`DELETE FROM recurring_subscriptions WHERE id=$1`, [id]);
  const s = (await api("GET", "/status/summary")).body || {};
  const SH = require("../../server/admin/statusHeading");
  ok("§3 FIX-89 /status ends on today in Eastern time, the page's clock, at any hour: 9 PM on the 23rd is not the 24th",
    s.lastDay === OT.orgToday({ timezone: "America/New_York" }) && !!SH.dayOf && SH.dayOf("2026-12-24T02:00:00Z") === "2026-12-23", { lastDay: s.lastDay });
}

async function dates({ ok }) {
  const SR = await import("../../shared/sheetRead.js");
  const read = t => SR.understand({ fileName: "gifts.csv", sheets: [{ name: "Sheet1", grid: SR.gridFromText(t) }], answers: {} }, { today: "2026-12-24" });
  const a = read("Name,Email,Amount,Date\nAda Fenwick,ada@f89.test,50,2026-03-01\nBo Larch,bo@f89.test,60,2026-04-02\nCass Elder,cass@f89.test,70,2026-05-03\nDell Moss,dell@f89.test,80,next Friday\nEdie Rowan,edie@f89.test,90,\n");
  const aside = JSON.stringify(a.aside || a.setAside || []);
  ok("§C FIX-89 a gift dated \"next Friday\" is set aside by name with what it said; a blank date stays undated", /Dell Moss/.test(aside) && /next Friday/.test(aside) && !/Edie Rowan/.test(aside) && ((a.counts || {}).undatedGifts || 0) === 1, { aside, counts: a.counts });
  // Fleet: one sheet whose only date is words. The column was read as nothing, and the gift landed undated in silence.
  const one = read("Name,Email,Amount,Date\nDell Moss,dell@f89.test,80,next Friday\n"), oneAside = JSON.stringify(one.aside || one.setAside || []);
  ok("§C FIX-89 ...and when it is the only row in the file, it is still set aside by name", /Dell Moss/.test(oneAside) && /next Friday/.test(oneAside), { oneAside, counts: one.counts });
  const two = read("Name,Email,Amount,Gift Date,Date\nAda Fenwick,ada@f89.test,50,2026-03-01,2026-02-01\nBo Larch,bo@f89.test,60,2026-04-02,2026-02-02\n");
  ok("§C FIX-89 a column called Date that isn't the gift's date is said on the check page", (two.dateLines || []).some(l => /Date/.test(l.sentence || l)), two.dateLines);
}

module.exports = { callList, connection, plans, oneDay, dates };
