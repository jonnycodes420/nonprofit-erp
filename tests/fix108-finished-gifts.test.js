// tests/fix108-finished-gifts.test.js: FIX-108's one new suite. A GIFT NEVER READS AS FINISHED WHILE A PART OF IT IS MISSING.
//
// Guards money and donor data: Home's card and every figure behind it (shared/numbers/finishedGifts.js, GET /home/cards
// `finished`, the `finished-gifts` source).
//
//   §1 THE BRIEF'S SHAPES, with its numbers worked out by hand: one gift; a pantry's 8; $3M a year's 300; no gifts; all of
//      them on the day; a start inside the 30 days.
//   §2 THE LINE A RECEIPT IS ASKED AT: $249.99 and $250, $300 less $60, a foundation's, a donor-advised fund's, a credit row,
//      a voided receipt, a year-end statement not sent and sent; and foundations by vocabulary.js orgWordFor, name by name.
//   §3 WHAT AN ORG DOESN'T USE IS ASKED OF NO GIFT: receipts off, posting off, both off.
//   §4 THE DAY, on the org's calendar: 11:30 PM in New York is the next day in UTC.
//   §5 THE REASON AND THE STEP for each state, and who set a draft aside.
//   §6 MAKE THE RECEIPT: made once, no mail, the gift is finished, Undo (void) puts it back; and a gift thanked in an old
//      system stays thanked once it has one.
//   §7 ANOTHER ORGANIZATION'S GIFTS never appear, whatever is asked for.
//
// In every shape `card()` also holds: finished + to finish = total; total and older are Acknowledgments' line; every gift
// waiting there is one to finish here; and each number opens exactly its rows, to-finish ones with a reason.
//
// RED ON MAIN: there is no `finished`, and making a receipt turned an old thank-you into "not thanked" (§6).
// PLANTED: `needs_receipt` read as FALSE in giftsSql: the pantry reads "4 of 8 gifts are finished", and §2 and §5 go red.
"use strict";
const http = require("http");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, SINK_PORT } = require("./helpers");
const { dayOffset, testNow } = require("./clock");
const ORG = "org_fix108", OTHER = "org_fix108b", PASSWORD = "fixonehundredeight1", NY = "America/New_York", SYS = ["system:test", "test"];

let mails = 0;
const sink = http.createServer((req, res) => { if (req.method === "POST") mails++; req.resume(); req.on("end", () => { res.writeHead(200, { "Content-Type": "application/json" }); res.end('{"id":"sink"}'); }); });

async function wipe(org) {
  const all = (await q(`SELECT DISTINCT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of all) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [org]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [org]).then(() => true).catch(() => false)) break;
  }
}
async function freshOrg(org) {
  await wipe(org);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,receipts_enabled,ledger_posting_enabled,emails_enabled,onboarded_at,legal_name,ein,receipt_address)
           VALUES ($1,'Finished Gifts Test',$1,1,'active','team',$2,NOW(),true,true,true,NOW() - INTERVAL '400 days','Finished Gifts Test, Inc.','12-3456789','1 Test Way')`, [org, NY]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Wren Tester','admin'),($5,$2,$6,$4,'Pat Teammate','admin')`,
    ["u_" + org, org, org + "@test.local", bcrypt.hashSync(PASSWORD, 4), "u2_" + org, org + "2@test.local"]);
  await q(`INSERT INTO accounts (id,org_id,name,type) VALUES ($1,$2,'Checking','checking')`, ["a_" + org, org]).catch(() => {});
  await q(`INSERT INTO donors (id,org_id,name,kind,created_at,created_by,created_by_name) VALUES ($1,$2,'Orla Fenwick','person',NOW() - INTERVAL '400 days',$3,$4)`, ["d_" + org, org, ...SYS]);
  return login(org + "@test.local", PASSWORD);
}

let n = 0;
const at = (day, time) => `((${day})::date + TIME '${time}') AT TIME ZONE '${NY}'`;
const person = async (name, { org = ORG, kind = "person", ...more } = {}) => {
  const id = `d_fix108_${++n}`, cols = Object.keys(more);
  await q(`INSERT INTO donors (id,org_id,name,kind,created_at,created_by,created_by_name${cols.map(c => "," + c).join("")}) VALUES ($1,$2,$3,$4,NOW(),$5,$6${cols.map((_, i) => ",$" + (i + 7)).join("")})`, [id, org, name, kind, ...SYS, ...Object.values(more)]);
  return id;
};
// A gift `ago` days ago. thanked / receipt / posted: how many days after it came in, at `time`, or null for never.
async function give({ org = ORG, ago = 3, amount = 100, donor = "d_" + org, thanked = 0, receipt = null, posted = 0, time = "15:00", type = "check", method = "Check", legacy = false, sample = false }) {
  const id = `g_fix108_${++n}`, day = dayOffset(-ago);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,thanked_at,acknowledgement_sent,is_sample,deposit_ref,created_at,created_by,created_by_name)
           VALUES ($1,$2,$3,$4,$5,$6,$7,${thanked == null ? "NULL" : at(`'${day}'::date + ${thanked}`, time)},$8,$9,$10,${at(`'${day}'`, "09:00")},$11,$12)`, [id, org, donor, amount, day, type, method, legacy, sample, "slip " + id, ...SYS]);
  if (receipt != null) await q(`INSERT INTO receipts (id,org_id,donor_id,gift_id,type,receipt_number,amount,deductible_amount,snapshot,created_at) VALUES ($1,$2,$3,$4,'gift',$1,$5,$5,'{}',${at(`'${day}'::date + ${receipt}`, time)})`, ["r_" + id, org, donor, id, amount]);
  if (posted != null) await q(`INSERT INTO fin_transactions (id,org_id,date,description,amount,type,gift_id,source,created_at) VALUES ($1,$2,$3,'Gift',$4,'income',$5,'seed',${at(`'${day}'::date + ${posted}`, time)})`, ["ft_" + id, org, day, amount, id]);
  return id;
}
const clear = async (org = ORG) => { for (const t of ["thank_you_drafts", "receipts", "fin_transactions", "gifts"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [org]); };
const many = async (times, o) => { for (let i = 0; i < times; i++) await give(o); };

const wordsOf = ps => ps.map(p => (p.source ? p.value.toLocaleString("en-US") : p.text)).join("");
let tok;
async function rowsOf(source, t = tok) {
  const page = async k => (await api("GET", `/figures/${source.key}/rows?${new URLSearchParams({ ...source.params, pageSize: 200, page: k })}`, t)).body || {};
  const f = await page(1);
  for (let k = 2; (f.rows || []).length < f.totalRows && k < 9; k++) f.rows.push(...((await page(k)).rows || []));
  return f;
}
// The card as it stands, with what must always hold.
async function card(label, want = {}) {
  const f = ((await api("GET", "/home/cards", tok)).body || {}).finished || {}, c = (await api("GET", "/thank-yous/clock", tok)).body || {};
  const got = { head: f.headline && wordsOf(f.headline), line: f.line && wordsOf(f.line), toFinish: f.toFinish, older: f.older, rows: (f.rows || []).length };
  ok(label, Object.entries(want).every(([k, v]) => got[k] === v), { got, want });
  if (!f.headline) return f;
  const wide = { from: f.toFinishSource.params.from, to: f.toFinishSource.params.to }, opened = {};
  for (const part of ["all", "finished", "same-day", "to-finish"]) opened[part] = await rowsOf({ key: "finished-gifts", params: { part, ...wide } });
  const ids = p => (opened[p].rows || []).map(r => r.id);
  const waiting = ((await rowsOf({ key: "unthanked", params: { since: wide.from, to: wide.to } })).rows || []).map(r => r.id), open = new Set(ids("to-finish"));
  ok(`${label}: the numbers add up, agree with Acknowledgments, and open their rows`,
    f.finished + f.toFinish === f.total && f.total === c.total && f.older === c.older
      && ids("all").length === f.total && ids("finished").length === f.finished && ids("same-day").length === f.sameDay && open.size === f.toFinish
      && ids("same-day").every(x => ids("finished").includes(x)) && !ids("finished").some(x => open.has(x))
      && waiting.length === c.waitingGifts && waiting.every(x => open.has(x))
      && (await rowsOf(f.olderSource)).rows.length === f.older
      && opened["to-finish"].rows.every(r => /^(Came in|Thanked)\b.+\.$/.test(r.detail || "")),
    { total: f.total, finished: f.finished, sameDay: f.sameDay, toFinish: f.toFinish, clock: { total: c.total, waiting: c.waitingGifts, older: c.older }, opened: Object.fromEntries(Object.keys(opened).map(k => [k, ids(k).length])) });
  return f;
}
const finished = async id => (await rowsOf({ key: "finished-gifts", params: { part: "finished", from: dayOffset(-29), to: dayOffset(0) } })).rows.some(r => r.id === id);

(async () => {
  const deadline = setTimeout(() => { console.error("fix108: past its 170 s deadline"); process.exit(1); }, 170000);
  await new Promise(r => { sink.once("error", () => r()); sink.listen(SINK_PORT, r); });
  const otherTok = await freshOrg(OTHER); tok = await freshOrg(ORG);

  console.log("\n§1 The brief's shapes");
  let f = await card("§1 no gifts", { head: "No gifts in the last 30 days", line: "The next one shows here until it is thanked, receipted and on the books.", rows: 0 });
  await give({ thanked: null });
  f = await card("§1 one gift, not thanked", { head: "1 gift to finish", line: "From the last 30 days.", toFinish: 1 });
  await clear(); await give({});
  await card("§1 one gift, finished the day it came in", { head: "1 gift is finished", line: "From the last 30 days. It was finished the day it came in.", rows: 0 });
  await clear();
  await many(3, { thanked: 1 }); await give({ amount: 300 }); await many(4, { thanked: null });
  await card("§1 a pantry's eight gifts", { head: "3 of 8 gifts are finished", line: "From the last 30 days.", toFinish: 5, rows: 5 });
  await clear();
  await many(100, {}); await many(160, { thanked: 1 }); await many(30, { thanked: null }); await many(8, { amount: 400 }); await many(2, { posted: null });
  await give({ ago: 40, thanked: null }); await give({ ago: 90, thanked: null }); await give({ ago: 40, thanked: null, sample: true });
  f = await card("§1 three hundred gifts", { head: "260 of 300 gifts are finished", line: "From the last 30 days. 100 were finished the day they came in.", toFinish: 40, rows: 5, older: 2 });
  ok("§1 the rows are the largest gifts first", f.rows.every((r, i) => !i || f.rows[i - 1].amount >= r.amount) && f.rows[0].amount === 400, f.rows.map(r => r.amount));
  await clear(); await many(4, {}); await give({ thanked: 2 });
  await card("§1 five finished, four on the day", { head: "All 5 gifts are finished", line: "From the last 30 days. 4 were finished the day they came in." });
  await clear(); await many(3, {});
  await card("§1 all three on the day", { head: "All 3 gifts are finished", line: "From the last 30 days. Every one was finished the day it came in." });
  const began = dayOffset(-8), beganWords = new Date(began + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
  await q(`UPDATE donors SET created_at = ${at(`'${began}'`, "12:00")} WHERE org_id=$1`, [ORG]); await give({ ago: 20 }); await give({ thanked: 1 });
  f = await card("§1 started eight days ago", { head: "All 4 gifts are finished", line: `Since ${beganWords}. 3 were finished the day they came in.` });
  ok("§1 and its ? says since when", f.definition.startsWith(`Every gift dated since ${beganWords}.`), f.definition);
  await q(`UPDATE donors SET created_at = NOW() - INTERVAL '400 days' WHERE org_id=$1`, [ORG]);

  console.log("\n§2 The line a receipt is asked at");
  await clear();
  const under = await give({ amount: 249.99 }), atLine = await give({ amount: 250 }), part = await give({ amount: 300 }), still = await give({ amount: 400 });
  for (const [g, back] of [[part, 60], [still, 100]]) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,refund_of,created_by,created_by_name) SELECT id||'_r',org_id,donor_id,$2,date,'refund',id,$3,$4 FROM gifts WHERE id=$1`, [g, -back, ...SYS]);
  ok("§2 $249.99 needs none; $250 does; $300 with $60 back needs none; $400 with $100 back does", await finished(under) && !(await finished(atLine)) && await finished(part) && !(await finished(still)));
  const fdn = await give({ amount: 5000, donor: await person("Alder Family Foundation", { kind: "organisation" }) }), shop = await give({ amount: 5000, donor: await person("Alder Hardware Co", { kind: "organisation" }) });
  const named = await give({ amount: 5000, donor: await person("Faith Foundation", { kind: "person" }) }), daf = await give({ amount: 5000, method: "DAF" }), soft = await give({ amount: 5000, type: "soft credit", posted: null });
  ok("§2 a foundation, a donor-advised fund and a credit row need none; a business and a person named Foundation do", await finished(fdn) && await finished(daf) && await finished(soft) && !(await finished(shop)) && !(await finished(named)));
  const { orgWordFor } = await import("../shared/vocabulary.js"), FG = require("../shared/numbers/finishedGifts");
  const asked = async o => !(await finished(await give({ amount: 5000, ...o })));
  const none = name => person(name, { kind: null });
  ok("§2 'Trust' in a name is no proof of a foundation: those gifts are asked for a receipt", await asked({ donor: await none("Faith Trust") }) && await asked({ donor: await none("The Alan Fenwick Living Trust") }) && await asked({ donor: await none("Community Bank and Trust") }));
  ok("§2 a foundation or a fund that says so still isn't", !(await asked({ donor: await none("Fenwick Foundation Trust") })) && !(await asked({ donor: await person("Bay Trust", { kind: "organisation", funder_type: "foundation" }) })) && !(await asked({ method: "Donor Advised Fund" })) && !(await asked({ method: "DAF check" })));
  const names = [["Churchill Ltd"], ["Grace Church"], ["Bay Trust"], ["Schwab Charitable"], ["X Charitable Ministries"], ["Foundations-Plus Inc"], ["O'Neill \"DAF\""], ["Harbor Bank", null, "daf_sponsor"], ["Harbor Foundation", null, "corporate"], ["Harbor", "Family Foundation"], ["", ""], ["The Endowment."]];
  const said = await q(`SELECT x.i, ${FG.ORG_WORD("d")} AS w FROM unnest($1::text[],$2::text[],$3::text[]) WITH ORDINALITY AS d(name,donor_type,funder_type,i) CROSS JOIN LATERAL (SELECT d.i) x(i) ORDER BY 1`, [names.map(x => x[0]), names.map(x => x[1] || null), names.map(x => x[2] || null)]);
  ok("§2 the database calls each name what orgWordFor calls it", said.length === names.length && said.every((r, i) => r.w === orgWordFor({ name: names[i][0], donor_type: names[i][1], funder_type: names[i][2] })), said);
  await clear();
  const voided = await give({ amount: 300, receipt: 0 }); const had = await finished(voided);
  await q(`UPDATE receipts SET voided_at=NOW() WHERE gift_id=$1`, [voided]);
  ok("§2 a receipt counts unsent, and not once it is voided", had && !(await finished(voided)));
  // A receipt is never a thank-you: the mark a receipt leaves, with no word of how, still waits on every list.
  const onlyReceipt = await give({ amount: 320, thanked: null, receipt: 0, legacy: true });
  const waits = ((await rowsOf({ key: "unthanked", params: { since: dayOffset(-29), to: dayOffset(0) } })).rows || []).some(r => r.id === onlyReceipt);
  ok("§2 a gift with a receipt and no thank-you waits for one, here and on Acknowledgments", waits && !(await finished(onlyReceipt)) && (await q("SELECT acknowledged_via v FROM gifts WHERE id=$1", [onlyReceipt]))[0].v === null, { waits });
  const day = dayOffset(-3), long = new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
  await q(`INSERT INTO receipts (id,org_id,donor_id,type,tax_year,receipt_number,amount,deductible_amount,snapshot,created_at) VALUES ('r_fix108_ye',$1,$2,'year_end',$3,'YE-108',300,300,$4,NOW())`,
    [ORG, "d_" + ORG, Number(day.slice(0, 4)), JSON.stringify({ lineItems: [{ date: long, kind: "gift", amount: 300 }] })]);
  const unsent = await finished(voided); await q(`UPDATE receipts SET sent_at=NOW() WHERE id='r_fix108_ye'`);
  const other = await give({ amount: 301 });
  ok("§2 a year-end statement covers its own gift once it is sent, and no other", !unsent && await finished(voided) && !(await finished(other)));
  const piano = await give({ amount: 4000, type: "in_kind" }), check = await give({ amount: 5000 });
  await q(`INSERT INTO receipts (id,org_id,donor_id,type,tax_year,receipt_number,amount,deductible_amount,snapshot,created_at,sent_at,voided_at) SELECT 'r_fix108_pr',org_id,donor_id,type,tax_year,'YE-109',0,0,$1,NOW(),NOW(),NULL FROM receipts WHERE id='r_fix108_ye'`, [JSON.stringify({ lineItems: [{ date: long, kind: "property", description: "A piano" }] })]).catch(async () => {
    await q(`UPDATE receipts SET created_at=NOW(), snapshot=$1 WHERE id='r_fix108_ye'`, [JSON.stringify({ lineItems: [{ date: long, kind: "gift", amount: 300 }, { date: long, kind: "property", description: "A piano" }] })]); });
  ok("§2 property on a statement answers for the gift of property, not for a check given the same day", await finished(piano) && !(await finished(check)));
  const spouse = await person("Tamsin Fenwick"), shared = members => q(`UPDATE receipts SET type='household_year_end', donor_id=$1, snapshot=jsonb_set(snapshot,'{memberIds}',$2::jsonb) WHERE id='r_fix108_ye'`, [spouse, JSON.stringify(members)]);
  await shared([spouse, "d_" + ORG]); const both = await finished(voided);
  await shared([spouse]);
  ok("§2 a household's statement covers its members' gifts, and nobody else's", both && !(await finished(voided)));

  console.log("\n§3 What an organization doesn't use");
  await clear(); await give({ amount: 300 }); await give({ posted: null }); await give({});
  const org = (receipts, books) => q(`UPDATE orgs SET receipts_enabled=$2, ledger_posting_enabled=$3 WHERE id=$1`, [ORG, receipts, books]);
  await card("§3 both on", { head: "1 of 3 gifts is finished" });
  await org(false, true); f = await card("§3 receipts off", { head: "2 of 3 gifts are finished" });
  ok("§3 receipts off: no word of receipts", !/receipt/i.test(f.definition + f.rows.map(r => r.reason).join()) && f.definition.includes("Finished means thanked and on your books in Steward."), f.definition);
  await org(true, false); f = await card("§3 posting off", { head: "2 of 3 gifts are finished" });
  ok("§3 posting off: no word of the books", !/books/i.test(f.definition + f.rows.map(r => r.reason).join()), f.definition);
  await org(false, false); f = await card("§3 both off", { head: "All 3 gifts are finished" });
  ok("§3 both off: finished means thanked", f.definition.includes("Finished means thanked. Refunded"), f.definition);
  await clear(); await card("§3 both off, no gifts", { line: "The next one shows here until it is thanked." });
  await org(true, true);

  console.log("\n§4 The day it came in");
  await clear(); await give({ time: "23:30", amount: 300, receipt: 0 }); await give({ posted: 1 }); await give({ thanked: null, legacy: true });
  await card("§4 11:30 PM is that day; a posting the next day isn't; an old thank-you is finished and on no day", { head: "All 3 gifts are finished", line: "From the last 30 days. 1 was finished the day it came in." });

  console.log("\n§5 The reason and the step");
  await clear();
  const draft = (id, gift, donor, more = "", vals = []) => q(`INSERT INTO thank_you_drafts (id,org_id,donor_id,gift_id,body,voice${more ? "," + more : ""}) VALUES ($1,$2,$3,$4,'Dear friend','plain'${vals.map((_, i) => ",$" + (i + 5)).join("")})`, [id, ORG, donor, gift, ...vals]);
  const why = async (gift, reason, step) => { const r = (((await api("GET", "/home/cards", tok)).body.finished || {}).rows || []).find(x => x.id === gift) || {}; ok(`§5 ${reason}`, r.reason === reason && r.step && r.step.label === step, r); return r; };
  const d = "d_" + ORG, today = new Date(testNow()).toISOString(), weekday = k => new Date(dayOffset(-k) + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long" });
  const each = async (o, reason, step, then) => { await clear(); const g = await give(o); if (then) await then(g); return why(g, reason, step); };
  await each({ ago: 1, thanked: null }, "Came in yesterday. Its thank-you is ready to read.", "Read the thank-you", g => draft("t_fix108", g, d));
  await each({ ago: 9, thanked: null, amount: 300 }, "Came in 9 days ago. Not thanked yet, and no receipt.", "Read the thank-you", g => draft("t_fix108", g, d));
  await each({ ago: 5, thanked: null }, "Came in 5 days ago. Not thanked yet.", "Open the gift");
  await each({ ago: 5, thanked: null, amount: 300, posted: null }, "Came in 5 days ago. Not thanked yet, no receipt, and not on the books.", "Open the gift");
  await each({ ago: 12, thanked: null }, "Came in 12 days ago. You set its thank-you aside.", "Open the gift", g => draft("t_fix108", g, d, "skipped_at,skipped_by", [today, "u_" + ORG]));
  await each({ ago: 12, thanked: null }, "Came in 12 days ago. Its thank-you was set aside.", "Open the gift", g => draft("t_fix108", g, d, "skipped_at,skipped_by", [today, "u2_" + ORG]));
  await each({ ago: 10, thanked: null, donor: await person("Never Contact", { do_not_contact: true }) }, "Came in 10 days ago. Marked do not contact, so no thank-you was written.", "Open the gift");
  await each({ ago: 10, thanked: null, donor: await person("Late Friend", { deceased: true }) }, "Came in 10 days ago. Marked deceased, so no thank-you was written.", "Open the gift");
  await each({ ago: 4, amount: 300 }, `Thanked on ${weekday(4)}. No receipt yet, and it is $250 or more.`, "Make the receipt");
  const post = await each({ ago: 0, posted: null, time: "00:00" }, "Thanked today. Not on the books yet.", "Post to the books");
  ok("§5 Post to the books names the gift's deposit, as Finance lists it", post.step && ((await api("GET", "/finance/ledger-post", tok)).body.groups || []).some(g => g.key === post.step.deposit), post.step);
  await each({ ago: 0, amount: 300, posted: null, time: "00:00" }, "Thanked today. No receipt yet, and not on the books.", "Make the receipt");

  console.log("\n§6 Make the receipt");
  await clear(); const make = await give({ amount: 300 }), old = await give({ amount: 300, thanked: null, legacy: true });
  await q(`UPDATE donors SET email='orla@example.org' WHERE id=$1`, [d]);
  const made = await api("POST", `/gifts/${make}/receipt`, tok, { send: false }), madeOld = await api("POST", `/gifts/${old}/receipt`, tok, { send: false });
  await new Promise(r => setTimeout(r, 1500));
  ok("§6 the receipt is made, marked sent to nobody, and no mail left", made.status === 201 && madeOld.status === 201 && !made.body.sent_at && !made.body.sent_to && mails === 0, { status: made.status, mails });
  ok("§6 both gifts are finished, the one thanked in an old system too", await finished(make) && await finished(old));
  const sent = await api("POST", `/receipts/${made.body.id}/email`, tok, {}); for (let i = 0; i < 30 && !mails; i++) await new Promise(r => setTimeout(r, 100));
  ok("§6 the count of mail is a real one: emailed by hand, it arrives once", mails === 1, { mails, sent: sent.body });
  await card("§6 the card moves", { head: "All 2 gifts are finished" });
  // The review of PR 972. The old thank-you's day stays unknown whatever is done to its receipt, and un-ticking the box still works.
  const T = require("../shared/numbers/thanks"), clock = async () => (await q(`SELECT g.thanked_at, ${T.THANKED_AT("g")} AS at FROM gifts g WHERE g.id=$1`, [old]))[0];
  const first = await clock(); await api("POST", `/receipts/${madeOld.body.id}/void`, tok, { reason: "test" });
  const again = await api("POST", `/gifts/${old}/receipt`, tok, { send: false }), second = await clock();
  await api("PUT", `/gifts/${old}`, tok, { thanked: true }); const third = await clock();
  ok("§6 the old thank-you's day is never its receipt's: not on the first, not on a second, not when the box is saved ticked",
    again.status === 201 && await finished(old) && [first, second, third].every(r => r.thanked_at === null && r.at === null), { again: again.status, first, second, third });
  const off = await api("PUT", `/gifts/${old}`, tok, { thanked: false }), offNow = await finished(old);
  await api("PUT", `/gifts/${old}`, tok, { thanked: true });
  ok("§6 un-ticking Thanked on it puts it back to waiting, and ticking it again thanks it today", off.status === 200 && !offNow && await finished(old) && !!(await clock()).thanked_at, { off: off.status, offNow });
  // A printed tax letter she said was not a thank-you (POST /letters/giving/mark leaves exactly this).
  const letter = await give({ amount: 300, thanked: null });
  await q(`UPDATE gifts SET acknowledgement_sent=true, acknowledgement_sent_at=NOW(), acknowledged_via='letter' WHERE id=$1`, [letter]);
  await api("POST", `/gifts/${letter}/receipt`, tok, { send: false });
  const lt = (await q(`SELECT thanked_at FROM gifts WHERE id=$1`, [letter]))[0];
  ok("§6 a tax letter that was not a thank-you doesn't become one when the receipt is made", lt.thanked_at === null && !(await finished(letter)), lt);
  await q(`DELETE FROM receipts WHERE gift_id=$1`, [letter]); await q(`DELETE FROM fin_transactions WHERE gift_id=$1`, [letter]); await q(`DELETE FROM gifts WHERE id=$1`, [letter]);
  await api("POST", `/receipts/${made.body.id}/void`, tok, { reason: "test" });
  f = await card("§6 voided, it is back", { head: "1 of 2 gifts is finished", toFinish: 1 });
  ok("§6 with its receipt still to make", f.rows[0] && f.rows[0].id === make && f.rows[0].step.kind === "receipt", f.rows);

  console.log("\n§7 Another organization's gifts");
  await give({ org: OTHER, amount: 9999, thanked: null });
  const theirs = ((await api("GET", "/home/cards", otherTok)).body.finished || {}).rows || [], mine = await rowsOf({ key: "finished-gifts", params: { part: "nonsense", from: dayOffset(-29), to: dayOffset(0) } });
  await card("§7 the first organization's card is as it was", { head: "1 of 2 gifts is finished" });
  ok("§7 each sees only its own, and an unknown part shows every one of them", theirs.length === 1 && theirs[0].amount === 9999 && mine.rows.length === 2 && !mine.rows.some(r => r.id === theirs[0].id), { theirs, mine: mine.rows.length });

  await wipe(ORG); await wipe(OTHER);
  clearTimeout(deadline); sink.close(); await closeDb(); summary();
})().catch(async e => { console.error(e); ok("suite ran", false, String((e && e.message) || e)); await closeDb().catch(() => {}); summary(); });
