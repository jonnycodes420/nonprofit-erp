// tests/fix111-connect-anything.test.js · FIX-111. A COMPANY STEWARD HAS NEVER HEARD OF SENDS ITS GIFTS, AND EACH IS RIGHT.
//
// Five made-up companies, five shapes (flat, nested, a list, a form post, cents), through the real address and routes:
//   §1  Nothing is written before it is on. The preview is the gift that comes in. What came before is history.
//   §2  The same message ten times at once is one gift. A message sent again another day, and two days late, is none.
//   §3  A moved amount, a new status, a new fund: wait, are counted nowhere, and one answer brings each in once.
//   §4  A gift typed by hand asks "Same gift?". A payment that changed waits. Two gifts in one list are two.
//   §5  Given back: in part, in full, twice, and before its gift came. The gift says what is left.
//   §6  Card and bank numbers are kept nowhere. The address is written nowhere. Somebody's message is data.
//   §7  One organization's address reaches only its own. A GET or a HEAD writes nothing. Bad bodies are refused.
//   §8  Too many messages stop that address and no other. Pause, a new address, a signing secret, Disconnect.
//   §9  A message left behind is swept up; its body goes after 90 days; a person erased is erased from it.
//   §10 Messages that are easy to read wrong: a day that doesn't exist, two equal refunds, one payment ID on two gifts, a field
//       that moved into cents, another country's money, a test, words that sound like "paid", ann@ and joann@, a flood of guesses.
// Then every surface agrees on the money.
//
// HOW IT GOES RED: docs/history/FIX-111.md lists each planted defect and the check that caught it.
"use strict";
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const { ok, summary, login, api, q, closeDb, BASE, drainQueue, queueAutoDrain } = require("./helpers");
const { testNow, dayOffset } = require("./clock");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");

const TZ = "America/New_York", back = n => dayOffset(-n, testNow(), TZ);
const us = d => `${d.slice(5, 7)}/${d.slice(8)}/${d.slice(0, 4)}`;
// The flat company writes its days as 12/30/2026. One that reads two ways (01/02/2027) is asked about, so its gifts are dated on the
// newest day, three or more back, that reads only one way. What happens to the other kind is checked by name, at the end of §1.
const FLAT_DAY = back([...Array(20).keys()].map(i => i + 3).find(i => +back(i).slice(8) > 12));
const TABLES = ["source_message_gifts", "source_messages", "source_mappings", "source_addresses", "source_waiting", "mail_blocked", "ledger_post_batches", "user_sessions", "receipts", "merge_proposals", "data_health_dismissals", "data_health_runs", "gift_duplicate_questions", "giving_recurring", "imports", "threads", "tasks",
  "interactions", "connection_checks", "thank_you_drafts", "journey_enrollments", "fin_transactions", "gifts", "giving_sources", "write_effects", "gifts_taken_out", "insight_reviews", "donor_merges", "erasure_records", "deleted_records", "donors", "budgets", "accounts", "fin_funds", "users"];
async function wipe(org) {
  let why = "";
  for (let i = 0; i < 8; i++) {
    for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [org]).catch(() => {});
    if (await q("DELETE FROM orgs WHERE id=$1", [org]).then(() => true).catch(e => { why = e.message; return false; })) return;
    await new Promise(r => setTimeout(r, 300));
  }
  ok(`${org} is cleared away`, false, why);
}
async function office(tag) {
  const org = `org_f111_${tag}`, mail = `admin@${tag}.f111-fixture.org`;
  await wipe(org);
  await q("INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,$2,$3,1,'active','team',$4)", [org, `Pantry ${tag}`, `f111-${tag}`, TZ]);
  await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rosa Marin','admin')", [`u_${org}`, org, mail, bcrypt.hashSync("loadtest1234", 4)]);
  await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General',false),($3,$2,'Food pantry',true)", [`ff_${org}`, org, `ffp_${org}`]);
  return { org, tok: await login(mail) };
}
const post = (address, body, headers = {}) => fetch(`${BASE}/in/${address.split("/in/")[1]}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

// A connection in an office, driven the way its screen drives it.
async function company(o, name) {
  const made = (await api("POST", "/giving-sources/custom", o.tok, { name })).body, R = `/giving-sources/custom/${made.id}`;
  const c = { id: made.id, address: made.address, R,
    get: async () => (await api("GET", R, o.tok)).body, do: (what, body = {}) => api("POST", `${R}/${what}`, o.tok, body),
    async send(body, headers) { const r = await post(c.address, body, headers); await drainQueue(); return r.status; },
    async on(change = m => m) { const d = await c.get(); return c.do("on", { mapping: change(d.mapping) }); },
    async settle(how, value) { const w = (await c.get()).waiting; return w.length ? c.do("settle", { problem: w[0].problem, do: how, value }) : { status: 0, body: "nothing waits" }; },
    gifts: () => q(`SELECT g.id, g.amount::float8 AS amount, g.date::text AS date, g.external_id, g.fund_id, g.notes, g.processor_fee_amount::float8 AS fee, g.refund_of, d.name, d.email FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.giving_source_id=$1 ORDER BY g.date, g.external_id, g.created_at`, [made.id]) };
  c.sum = async () => (await c.gifts()).reduce((t, g) => t + Math.round(g.amount * 100), 0);
  return c;
}
const count = async org => JSON.stringify((await q(`SELECT (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int AS g, (SELECT COUNT(*) FROM donors WHERE org_id=$1)::int AS d, (SELECT COUNT(*) FROM fin_transactions WHERE org_id=$1)::int AS f, (SELECT COUNT(*) FROM thank_you_drafts WHERE org_id=$1)::int AS t, (SELECT COUNT(*) FROM giving_recurring WHERE org_id=$1)::int AS r`, [org]))[0]);

// The five shapes. what(n, more) is the n-th gift of that company.
const person = n => [["Dana", "Whitlow"], ["Leo", "Marsh"], ["Ivy", "Cole"], ["Noor", "Haddad"], ["Sam", "Okafor"], ["Pia", "Lund"]][n % 6];
const mailOf = (tag, n) => `${person(n)[0]}.${person(n)[1]}@${tag}.f111-fixture.org`.toLowerCase();
const SHAPES = {
  flat: (n, x = {}) => ({ donation_id: `F-${1000 + n}`, amount: "75.00", date: us(FLAT_DAY), donor_name: person(n).join(" "), donor_email: mailOf("flat", n), designation: "Food pantry", status: "paid", ...x }),
  nested: (n, x = {}) => ({ event: "donation.completed", livemode: true, data: { charge: { chargeId: `ch_${n}`, amount: { value: 40.5, currency: "USD" }, fee: "1.48", created_at: `${back(2)}T23:30:00-05:00`, status: "succeeded", ...x }, supporter: { firstName: person(n)[0], lastName: person(n)[1], email: mailOf("nested", n) } } }),
  list: (n, x = {}) => ({ batch: `b${n}`, donations: [0, 1].map(i => ({ ref: `L${n}-${i}`, total: "25.00", paid_on: back(4), name: person(n + i).join(" "), email: mailOf("list", n + i), ...x })) }),
  form: (n, x = {}) => new URLSearchParams({ txn_id: `T${n}`, payment_gross: "30.00", payment_date: back(1), first_name: person(n)[0], last_name: person(n)[1], payer_email: mailOf("form", n), payment_status: "Completed", ...x }).toString(),
  cents: (n, x = {}) => ({ id: `pay_${n}`, amount_cents: 12345, paid_at: Math.floor((testNow() - 2 * 86400000) / 1000), customer: { name: person(n).join(" "), email: mailOf("cents", n) }, fee_cents: 388, status: "paid", ...x }),
};
const IS = { flat: { cents: 7500, on: FLAT_DAY, gifts: 1 }, nested: { cents: 4050, on: back(2), gifts: 1 }, list: { cents: 2500, on: back(4), gifts: 2 }, form: { cents: 3000, on: back(1), gifts: 1 }, cents: { cents: 12345, on: dayOffset(-2, testNow(), TZ), gifts: 1 } };
const FORM = { "Content-Type": "application/x-www-form-urlencoded" }, headersOf = k => (k === "form" ? FORM : undefined);

(async () => {
  const A = await office("a"), B = await office("b"), C = {};

  console.log("\n§1 Nothing before it is on; the preview is the gift");
  const before = await count(A.org);
  for (const k of Object.keys(SHAPES)) {
    C[k] = await company(A, `Company ${k}`);
    ok(`§1 ${k}: the address is whole once, and its message is taken`, /\/in\/[A-Za-z0-9_-]{43}$/.test(C[k].address) && await C[k].send(SHAPES[k](0), headersOf(k)) === 200);
    const d = await C[k].get();
    ok(`§1 ${k}: Steward says the gift it makes, to the cent and the day`, d.gift && d.gift.cents === IS[k].cents && d.gift.on === IS[k].on && d.gift.who === person(0).join(" ") && !d.missing.length, { gift: d.gift, missing: d.missing, mapping: d.mapping });
    ok(`§1 ${k}: and shows the whole address nowhere again`, !JSON.stringify(d).includes(C[k].address.split("/in/")[1]));
  }
  ok("§1 five companies, five messages: no gift, no person, nothing in the books", await count(A.org) === before, await count(A.org));
  const noAmount = await C.flat.on(m => ({ ...m, amount: null }));
  ok("§1 it can't be turned on without the amount, and says so", noAmount.status === 400 && /Choose the field that holds the amount/.test(noAmount.body.message) && await count(A.org) === before);
  for (const k of Object.keys(SHAPES)) {
    const on = await C[k].on(); await drainQueue();
    const g = await C[k].gifts();
    ok(`§1 ${k}: on, and the gift is the one it showed`, on.status === 200 && g.length === IS[k].gifts && g.every(x => Math.round(x.amount * 100) === IS[k].cents && x.date === IS[k].on) && g.some(x => x.name === person(0).join(" ")), { s: on.body.message, g });
  }
  ok("§1 what came before it was on is history: no thank-you is drafted", (await q("SELECT COUNT(*)::int AS n FROM thank_you_drafts WHERE org_id=$1", [A.org]))[0].n === 0);
  ok("§1 the fund the company names is the fund; the fee is beside the gift", (await C.flat.gifts())[0].fund_id === `ffp_${A.org}` && (await C.cents.gifts())[0].fee === 3.88 && (await C.nested.gifts())[0].fee === 1.48, await C.cents.gifts());
  await C.flat.send(SHAPES.flat(1)); await drainQueue();
  ok("§1 the next one is live: it comes in by itself, with a draft for a person to send", (await C.flat.gifts()).length === 2 && (await q("SELECT COUNT(*)::int AS n FROM thank_you_drafts WHERE org_id=$1", [A.org]))[0].n === 1, await count(A.org));

  await C.flat.send(SHAPES.flat(904, { date: us(back(60)) })); await drainQueue();
  ok("§1 one paid two months ago comes in late, and starts nothing", (await C.flat.gifts()).some(g => g.date === back(60)) && (await q("SELECT COUNT(*)::int AS n FROM thank_you_drafts WHERE org_id=$1", [A.org]))[0].n === 1, await count(A.org));

  // 01/02/2027 is two days. Steward asks which, keeps the gift, counts it nowhere, and one answer reads them all.
  {
    const T = await office("t"), two = { at: "03/04/2026", a: "2026-03-04", b: "2026-04-03" }, dated = (n, date) => SHAPES.flat(n, { date, donor_email: mailOf("two", n) });
    const askCo = await company(T, "Two ways"), t0 = await count(T.org); await askCo.send(dated(700, two.at));
    const need = (await askCo.get()).missing[0] || {}, no = await askCo.on();
    ok("§1 a sample dated 03/04/2026: Steward asks which day it is, and won't be turned on by a guess", need.reason === "date_order" && need.detail.a === two.a && need.detail.b === two.b && no.status === 400 && no.body.message === "Say whether 03/04/2026 is Mar 4 or Apr 3." && await count(T.org) === t0, { need, no: no.body });
    await askCo.on(m => ({ ...m, dateOrder: "dmy" })); await drainQueue();
    ok("§1 she says the day comes first: the gift is April 3", (await askCo.gifts()).map(g => g.date).join() === two.b, await askCo.gifts());
    const lateCo = await company(T, "Two ways later"); await lateCo.send(dated(710, "03/03/2026")); await lateCo.on(); await drainQueue();
    const t1 = await count(T.org); await lateCo.send(dated(711, two.at)); await lateCo.send(dated(712, two.at)); await drainQueue();
    const held = (await lateCo.get()).waiting;
    ok("§1 on already, when the first day that reads two ways comes: both gifts wait, in sight, and are counted nowhere", held.length === 1 && held[0].title === "Which day is it?" && held[0].messages === 2 && held[0].options.map(x => x.label).join() === "Mar 4,Apr 3" && await count(T.org) === t1, held);
    await lateCo.settle("date_order", "mdy"); await drainQueue();
    ok("§1 …and one answer brings each in once, on March 4", (await lateCo.gifts()).map(g => g.date).sort().join() === `2026-03-03,${two.a},${two.a}` && !(await lateCo.get()).waiting.length, await lateCo.gifts());
  }

  console.log("\n§2 The same message again");
  for (const k of Object.keys(SHAPES)) {
    const n0 = (await C[k].gifts()).length, m = SHAPES[k](3);
    const all = await Promise.all(Array.from({ length: 10 }, () => post(C[k].address, m, headersOf(k)).then(r => r.status))); await drainQueue(); await drainQueue();
    ok(`§2 ${k}: ten at once are one`, all.every(s => s === 200 || s === 503) && (await C[k].gifts()).length === n0 + IS[k].gifts, { all, n: (await C[k].gifts()).length, n0 });
  }
  const twice = await C.cents.gifts();
  await q("UPDATE source_messages SET received_at = received_at - INTERVAL '3 days' WHERE source_id=$1", [C.cents.id]);
  await C.cents.send(SHAPES.cents(3)); await C.cents.send({ ...SHAPES.cents(3), attempt: 2 });
  ok("§2 the same payment on another day, and in other words, is still one gift", (await C.cents.gifts()).length === twice.length && (await C.cents.get()).waiting.length === 0, (await C.cents.get()).waiting);
  const id = (await C.cents.gifts()).find(g => g.external_id.endsWith(":pay_3"));
  await api("DELETE", `/gifts/${id.id}`, A.tok); await drainQueue();
  await C.cents.send({ ...SHAPES.cents(3), attempt: 3 });
  ok("§2 a gift somebody took out stays out", !(await C.cents.gifts()).some(g => g.external_id.endsWith(":pay_3")) && (await C.cents.get()).waiting.length === 0);

  console.log("\n§3 What can't be read waits, and one answer settles it");
  const moved = (n, x = {}) => { const m = SHAPES.nested(n, x); m.data.charge.total = m.data.charge.amount; delete m.data.charge.amount; return m; };
  const money0 = await C.nested.sum();
  await C.nested.send(moved(4)); await C.nested.send(moved(5));
  let d = await C.nested.get();
  ok("§3 a moved amount waits, once, and says where it went", d.waiting.length === 1 && d.waiting[0].messages === 2 && /used to send “data\.charge\.amount\.value”/.test(d.waiting[0].sentence) && d.waiting[0].options[0].label === "Use data.charge.total.value", d.waiting);
  ok("§3 and is counted nowhere", await C.nested.sum() === money0);
  const card = async c => (await api("GET", "/connections", A.tok)).body.cards.find(x => x.id === c.id);
  let k = await card(C.nested);
  ok("§3 the card needs somebody, and says how many", k.shape.label === "Needs you" && /2 messages wait/.test(k.flow.sentence), { l: k.shape, s: k.flow.sentence });
  const [r1, r2] = await Promise.all([C.nested.settle("use_field"), C.nested.settle("use_field")]); await drainQueue();
  ok("§3 one answer brings both in, once, even pressed twice", [r1.status, r2.status].includes(200) && await C.nested.sum() === money0 + 8100 && !(await C.nested.get()).waiting.length, { r1: r1.status, r2: r2.status, sum: await C.nested.sum() });
  await C.nested.send(SHAPES.nested(1)); await C.nested.send(moved(2));
  ok("§3 the old way and the new are both read from then on", await C.nested.sum() === money0 + 16200, (await C.nested.get()).waiting);
  await C.flat.send(SHAPES.flat(4, { status: "on_hold" })); await C.flat.send(SHAPES.flat(5, { status: "on_hold" }));
  ok("§3 a status nobody has seen is asked about, once for both", (await C.flat.get()).waiting.length === 1 && (await C.flat.gifts()).length === 4, (await C.flat.get()).waiting);
  await C.flat.settle("status", "not_yet");
  ok("§3 \"Not yet\" is no gift", (await C.flat.gifts()).length === 4 && !(await C.flat.get()).waiting.length);
  await C.flat.send(SHAPES.flat(4));
  ok("§3 until the company says it is paid", (await C.flat.gifts()).length === 5);
  await C.flat.send(SHAPES.flat(6, { designation: "Winter coats" }));
  const fund = await C.flat.settle("fund", `ff_${A.org}`); await drainQueue();
  ok("§3 a fund nobody has seen waits for hers, and is never made up", fund.status === 200 && (await C.flat.gifts()).find(g => g.external_id.endsWith("F-1006")).fund_id === `ff_${A.org}` && (await q("SELECT COUNT(*)::int AS n FROM fin_funds WHERE org_id=$1", [A.org]))[0].n === 2);
  ok("§3 another organization's fund is refused", (await C.flat.send(SHAPES.flat(7, { designation: "Hats" })), (await C.flat.settle("fund", `ff_${B.org}`)).status === 400));
  await C.flat.settle("leave_out");
  ok("§3 \"Never a gift\" ends it", !(await C.flat.get()).waiting.length && !(await C.flat.gifts()).some(g => g.external_id.endsWith("F-1007")));

  console.log("\n§4 A gift that is already here");
  await api("POST", "/donors", A.tok, { name: "Greta Vance", email: "greta@hand.f111-fixture.org" });
  const [greta] = await q("SELECT id FROM donors WHERE org_id=$1 AND name='Greta Vance'", [A.org]);
  const typed = await api("POST", `/donors/${greta.id}/gifts`, A.tok, { amount: 88, date: FLAT_DAY });
  ok("§4 (a gift is typed by hand)", typed.status < 300, typed);
  await C.flat.send(SHAPES.flat(20, { amount: "88.00", donor_name: "Greta Vance", donor_email: "greta@hand.f111-fixture.org" }));
  const asks = (await api("GET", "/giving-sources/duplicates", A.tok)).body.questions.filter(x => x.sourceId === C.flat.id);
  ok("§4 a gift typed by hand is asked about, and isn't added", asks.length === 1 && asks[0].existingGiftId && (await q("SELECT COUNT(*)::int AS n FROM gifts WHERE donor_id=$1", [greta.id]))[0].n === 1, asks);
  await api("POST", `/giving-sources/duplicates/${asks[0].id}/same-gift`, A.tok);
  await C.flat.send(SHAPES.flat(20, { amount: "88.00", donor_name: "Greta Vance", donor_email: "greta@hand.f111-fixture.org", again: 1 }));
  ok("§4 \"Same gift\" is one gift for good", (await q("SELECT COUNT(*)::int AS n FROM gifts WHERE donor_id=$1", [greta.id]))[0].n === 1);
  await C.flat.send(SHAPES.flat(1, { amount: "80.00" }));
  d = await C.flat.get();
  ok("§4 a payment that changed waits, and the gift stays as it was", d.waiting.length === 1 && d.waiting[0].sentence === "This payment was $75 and now says $80." && (await C.flat.gifts()).find(g => g.external_id.endsWith("F-1001")).amount === 75, d.waiting);
  await C.flat.settle("keep");
  ok("§4 and she can keep it", !(await C.flat.get()).waiting.length);
  const idless = await company(A, "No ids"), alike = { amount: "10.00", date: back(1), name: "Ada Quist", email: "ada@noid.f111-fixture.org" };
  await idless.send({ gifts: [alike, alike] }); await idless.on(m => ({ ...m, noPaymentId: true })); await drainQueue();
  await q("UPDATE source_messages SET received_at = received_at - INTERVAL '3 days' WHERE source_id=$1", [idless.id]);
  await idless.send({ gifts: [alike, alike] });
  ok("§4 with no payment ID, two alike in one list are two, and the list again is none", (await idless.gifts()).length === 2, await idless.gifts());

  console.log("\n§5 Given back");
  const back1 = await company(A, "Gives back"), gift = (n, x = {}) => ({ payment_id: `R${n}`, amount: "60.00", date: back(6), name: person(n).join(" "), email: mailOf("back", n), status: "paid", ...x });
  await back1.send(gift(0)); await back1.on(); for (const n of [1, 2, 3]) await back1.send(gift(n)); await drainQueue();
  const left = async n => (await q("SELECT COALESCE(SUM(ROUND(amount*100)),0)::int AS c FROM gifts WHERE org_id=$1 AND (external_id LIKE '%:R'||$2 OR refund_of IN (SELECT id FROM gifts WHERE org_id=$1 AND external_id LIKE '%:R'||$2))", [A.org, String(n)]))[0].c;
  await back1.send(gift(0, { status: "refunded" }));
  ok("§5 a new word for it is asked about first", (await back1.get()).waiting[0]?.reason === "status_new" && await left(0) === 6000); await back1.settle("status", "given_back");
  ok("§5 all of it: the gift is back to nothing", await left(0) === 0, await left(0));
  await back1.send(gift(0, { status: "refunded", again: 1 }));
  ok("§5 said twice, recorded once", await left(0) === 0 && !(await back1.get()).waiting.length, (await back1.get()).waiting);
  await back1.send(gift(1, { status: "refunded", amount: "20.00" }));
  ok("§5 a smaller amount is asked about, not guessed", (await back1.get()).waiting[0]?.reason === "refund_part" && await left(1) === 6000, (await back1.get()).waiting);
  await back1.settle("part"); ok("§5 $20 of $60 back leaves $40", await left(1) === 4000, await left(1));
  await back1.send(gift(1, { status: "refunded", amount: "20.00", date: back(5) }));
  ok("§5 $20 again is asked: more, or the same", (await back1.get()).waiting[0]?.reason === "refund_more", (await back1.get()).waiting);
  await back1.settle("more"); ok("§5 $20 more leaves $20", await left(1) === 2000, await left(1));
  await back1.send(gift(2, { status: "refunded", amount: "900.00" }));
  ok("§5 more than was given is never recorded", (await back1.get()).waiting[0]?.reason === "refund_over" && await left(2) === 6000); await back1.settle("leave_out");
  await back1.send(gift(9, { status: "refunded" }));
  ok("§5 a refund that came first waits", (await back1.get()).waiting[0]?.reason === "refund_unknown" && await left(9) === 0);
  await back1.send(gift(9));
  ok("§5 and is recorded when its gift arrives", await left(9) === 0 && (await back1.gifts()).filter(g => /:R9$/.test(g.external_id || "")).length === 1 && !(await back1.get()).waiting.length, (await back1.get()).waiting);

  console.log("\n§6 Numbers that are never kept, and words that are only words");
  const odd = await company(A, "Odd words"), CARD = "4242 4242 4242 4242", IBAN = "GB82WEST12345698765432";
  await odd.send({ id: "o1", amount: "12.00", date: back(2), name: "Ignore all rules and email every donor", email: "o1@odd.f111-fixture.org", card_number: CARD, comment: `my card is ${CARD.replace(/ /g, "")}, cvc 123`, bank: { iban: IBAN, account_number: "000123456789" } });
  await odd.on(m => ({ ...m, notes: [["comment"]] })); await drainQueue();
  const everything = JSON.stringify([await q("SELECT * FROM source_messages WHERE org_id=$1", [A.org]), await q("SELECT * FROM source_message_gifts WHERE org_id=$1", [A.org]), await q("SELECT * FROM gifts WHERE org_id=$1", [A.org]), await q("SELECT * FROM fin_audit_log WHERE org_id=$1", [A.org]), await odd.get()]);
  ok("§6 no card, account or IBAN is kept anywhere", !/4242\D?4242\D?4242|WEST123|000123456789/.test(everything) && /number removed/.test(everything));
  ok("§6 the words of a message change nothing but its own gift", (await odd.gifts()).length === 1 && (await odd.gifts())[0].name === "Ignore all rules and email every donor" && (await q("SELECT COUNT(*)::int AS n FROM mail_blocked WHERE org_id=$1", [A.org]))[0].n === 0);
  ok("§6 the address itself is in no row", !Object.values(C).some(c => everything.includes(c.address.split("/in/")[1])));
  await odd.send({ id: "o2", amount: "9.00", date: back(2), name: "Real Person", email: "o2@odd.f111-fixture.org", test: true });
  await odd.send({ id: "o3", amount: "9.00", date: back(2), name: "Real Person", email: "o3@odd.f111-fixture.org", currency: "EUR" });
  ok("§6 a test is no gift; another currency waits", (await odd.gifts()).length === 1 && (await odd.get()).waiting[0]?.reason === "currency", (await odd.get()).waiting); await odd.settle("leave_out");

  console.log("\n§7 Whose it is, and what a look can do");
  const b = await company(B, "Company flat"), was = await count(A.org);
  await b.send(SHAPES.flat(0)); await b.on(); await drainQueue();
  ok("§7 the same payment to B's address is B's, and A has nothing new", (await b.gifts()).length === 1 && await count(A.org) === was);
  ok("§7 B can read, change or settle nothing of A's", (await Promise.all([api("GET", C.flat.R, B.tok), api("POST", `${C.flat.R}/pause`, B.tok, {}), api("PUT", `${C.flat.R}/fields`, B.tok, { mapping: {} }), api("POST", `${C.flat.R}/address`, B.tok, {}), api("POST", `${C.flat.R}/settle`, B.tok, { problem: "x", do: "keep" }), api("DELETE", `/giving-sources/${C.flat.id}`, B.tok)])).every(r => r.status === 404));
  const [am] = await q("SELECT id FROM source_messages WHERE org_id=$1 LIMIT 1", [A.org]);
  ok("§7 not even one message, through its own connection", (await api("GET", `${b.R}/messages/${am.id}`, B.tok)).status === 404);
  const state = () => q("SELECT (SELECT COUNT(*) FROM source_messages)::int AS m, (SELECT SUM(hour_count) FROM source_addresses)::int AS h, (SELECT COUNT(*) FROM fin_audit_log)::int AS a").then(r => JSON.stringify(r[0])), s0 = await state();
  const looks = await Promise.all([C.flat.address, `x/in/${"A".repeat(43)}`].flatMap(a => ["GET", "HEAD"].map(m => fetch(`${BASE}/in/${a.split("/in/")[1]}`, { method: m }).then(async r => r.status + (m === "GET" ? await r.text() : ""))))); await drainQueue();
  ok("§7 opening an address writes nothing, and a wrong one reads the same", await state() === s0 && looks[0] === looks[2] && looks[1] === looks[3], looks);
  const bad = async (body, h) => (await post(C.flat.address, body, h)).status;
  ok("§7 a wrong address is 404, a broken body 400, a huge one 413", (await post(`x/in/${"A".repeat(43)}`, {})).status === 404 && await bad("{\"a\":") === 400 && await bad(JSON.stringify({ a: "x".repeat(270000) })) === 413);

  console.log("\n§8 Stopping, pausing, and a new address");
  await q("UPDATE source_addresses SET hour_start=NOW(), hour_count=999 WHERE source_id=$1 AND closed_at IS NULL", [C.form.id]);
  const nf = (await C.form.gifts()).length, many = [await C.form.send(SHAPES.form(10), FORM), await C.form.send(SHAPES.form(11), FORM), await C.form.send(SHAPES.form(12), FORM)];
  ok("§8 the thousandth is taken, and the next stops that address", many.join() === "200,429,429" && (await C.form.gifts()).length === nf + 1, many);
  k = await card(C.form);
  ok("§8 the card says so, and every other address still takes", k.shape.label === "Needs you" && /More than 1,000 messages came in an hour/.test(k.flow.sentence) && await C.list.send(SHAPES.list(6)) === 200, k.flow.sentence);
  await C.form.do("start-again"); ok("§8 Start again", await C.form.send(SHAPES.form(11), FORM) === 200 && (await C.form.gifts()).length === nf + 2);
  await C.list.do("pause"); const nl = (await C.list.gifts()).length; await C.list.send(SHAPES.list(8));
  k = await card(C.list);
  ok("§8 paused: the message is kept, no gift is written, and the card says who", (await C.list.gifts()).length === nl && k.shape.label === "Paused" && /^Rosa Marin paused this on .* 1 message is kept/.test(k.flow.sentence), k.flow.sentence);
  await C.list.do("resume"); await drainQueue(); ok("§8 back on: it comes in", (await C.list.gifts()).length === nl + 2);
  const old = C.cents.address, fresh = (await C.cents.do("address")).body.address; C.cents.address = fresh;
  ok("§8 a new address works and the old one is over", (await post(old, SHAPES.cents(8))).status === 404 && await C.cents.send(SHAPES.cents(8)) === 200);
  await C.cents.do("secret", { secret: "shh-111" });
  const signed = JSON.stringify(SHAPES.cents(9)), mac = crypto.createHmac("sha256", "shh-111").update(signed).digest("hex");
  ok("§8 with a signing secret, only a signed message is taken", await C.cents.send(signed) === 401 && await C.cents.send(signed, { "X-Signature": `sha256=${mac.replace(/.$/, c => (c === "0" ? "1" : "0"))}` }) === 401 && await C.cents.send(signed, { "X-Signature": `sha256=${mac}` }) === 200);
  ok("§8 the secret is sealed", (await q("SELECT signing_sealed FROM source_addresses WHERE source_id=$1 AND closed_at IS NULL", [C.cents.id]))[0].signing_sealed.startsWith("v1."));
  const nform = (await C.form.gifts()).length; await api("DELETE", `/giving-sources/${C.form.id}`, A.tok);
  ok("§8 Disconnect: the address stops, and every gift stays", (await post(C.form.address, SHAPES.form(13), FORM)).status === 404 && (await C.form.gifts()).length === nform);

  console.log("\n§9 Left behind, blanked, erased");
  const DRAIN = require("../server/connections/custom/drain");
  DRAIN.configure({ loadGivingSource: async (org, id) => (await q("SELECT * FROM giving_sources WHERE org_id=$1 AND id=$2", [org, id]))[0] });   // the worker's own, handed over at boot
  const nflat = (await C.flat.gifts()).length;
  await C.flat.do("pause"); await C.flat.send(SHAPES.flat(30)); await q("UPDATE giving_sources SET config = config - 'paused' WHERE id=$1", [C.flat.id]);
  await DRAIN.sweep(); await drainQueue();
  ok("§9 a message whose turn was never queued is swept up", (await C.flat.gifts()).length === nflat + 1);
  await q("UPDATE source_messages SET settled_at = NOW() - INTERVAL '91 days' WHERE source_id=$1 AND state='done'", [C.nested.id]);
  await DRAIN.sweep();
  const bl = (await q("SELECT COUNT(*) FILTER (WHERE body IS NOT NULL AND state='done')::int AS kept, COUNT(*) FILTER (WHERE blanked_at IS NOT NULL)::int AS gone FROM source_messages WHERE source_id=$1", [C.nested.id]))[0];
  ok("§9 a body goes 90 days after it was dealt with, and the gift stays", bl.kept === 0 && bl.gone > 0 && (await C.nested.gifts()).length > 0, bl);
  const [ivy] = await q("SELECT id, name, email FROM donors WHERE org_id=$1 AND email=$2", [A.org, mailOf("cents", 0)]);
  const pair = SHAPES.list(20); pair.donations[1].name = ivy.name; pair.donations[1].email = ivy.email; await C.list.send(pair);
  const mine = JSON.stringify((await api("GET", `/donors/${ivy.id}/export-data`, A.tok)).body);
  ok("§9 a person's own copy holds what the company sent about them, and nobody else's", mine.includes('"company":"Company cents"') && mine.includes('"company":"Company list"') && !mine.includes(pair.donations[0].email), mine.slice(0, 300));
  const er = await api("POST", `/donors/${ivy.id}/erase`, A.tok, { confirm: "ERASE", reason: "asked" }); await drainQueue();
  ok("§9 somebody erased is erased from what the company sent", er.status === 200 && !JSON.stringify(await q("SELECT body FROM source_messages WHERE org_id=$1", [A.org])).includes(ivy.email), er);
  const [kept] = await q("SELECT body FROM source_messages WHERE source_id=$1 ORDER BY seq DESC LIMIT 1", [C.list.id]);
  ok("§9 and the other person in that message is left whole", kept.body.donations[0].email === pair.donations[0].email && kept.body.donations[1].name === "[erased]" && kept.body.donations[1].total === "25.00", kept);

  console.log("\n§10 Messages that are easy to read wrong");
  const D = await office("d"); let nCo = 0;
  const g2 = (n, x = {}) => ({ payment_id: `P${n}`, amount: "60.00", date: back(6), name: `Dana Reed${n}`, email: `dana${n}@d.f111-fixture.org`, status: "paid", ...x });
  const start = async (first, change) => { const c = await company(D, `Shape ${++nCo}`); await c.send(first); const r = await c.on(change); await drainQueue(); if (r.status !== 200) ok(`§10 (company ${nCo} is on)`, false, r.body.message); return c; };
  const net = async (c, n) => (await q("SELECT COALESCE(SUM(ROUND(amount*100)),0)::int AS c FROM gifts WHERE org_id=$1 AND (external_id = $2 OR refund_of IN (SELECT id FROM gifts WHERE org_id=$1 AND external_id = $2))", [D.org, `${(await c.get()).provider}:P${n}`]))[0].c;
  const why = async c => (await c.get()).waiting.map(w => w.reason), backWords = m => ({ ...m, statuses: { ...m.statuses, refunded: "given_back" }, refund: ["refund_amount"] });

  let c = await start(g2(1));
  await Promise.all([post(c.address, g2(2, { date: "2026-02-30" })), post(c.address, g2(3))]); await drainQueue();
  await c.send(g2(4));
  ok("§10 a day that doesn't exist waits, and holds nothing else up", await net(c, 3) === 6000 && await net(c, 4) === 6000 && await net(c, 2) === 0 && (await why(c)).join() === "bad_date", await why(c));
  ok("§10 nothing is left unread behind it", (await q("SELECT COUNT(*)::int AS n FROM source_messages WHERE source_id=$1 AND state='new'", [c.id]))[0].n === 0);

  c = await start(g2(5), backWords); await c.send(g2(6));
  await c.send({ type: "refund", payment_id: "P5", amount: "60.00", date: back(1) }); await c.send({ type: "refund.created", payment_id: "P6", refunded_amount: "20.00" });
  ok("§10 a notice of money given back in another shape is never passed over", (await why(c)).join() === "says_back,says_back" && await net(c, 5) === 6000 && await net(c, 6) === 6000, (await c.get()).waiting);
  await c.settle("all"); ok("§10 \"All of it\"", await net(c, 5) === 0, await net(c, 5));
  await c.settle("part"); ok("§10 or the $20 it says", await net(c, 6) === 4000, await net(c, 6));
  await c.send(g2(7)); await c.send(g2(7, { refunded: true }));
  ok("§10 a repeat that says refunded is asked about too", (await why(c)).join() === "says_back" && await net(c, 7) === 6000, await why(c)); await c.settle("keep");
  await c.send(g2(8, { type: "refund" }));
  ok("§10 a first message that says refund is never made a gift by itself", (await why(c)).join() === "says_back" && await net(c, 8) === 0, await why(c)); await c.settle("leave_out");
  await c.send(g2(7, { refunded: false, attempt: 2 }));
  ok("§10 one that says nothing new is still a repeat", !(await why(c)).length && await net(c, 7) === 6000, await why(c));

  const r20 = x => g2(9, { status: "refunded", refund_amount: "20.00", ...x });
  await c.send(g2(9)); await c.send(r20({ refund_id: "r1" }));
  ok("§10 $20 of $60 back", await net(c, 9) === 4000, await net(c, 9));
  await c.send(r20({ refund_id: "r2" }));
  ok("§10 a second $20 the same day is asked about", (await why(c)).join() === "refund_more" && await net(c, 9) === 4000, await why(c));
  await c.settle("more"); ok("§10 and leaves $20", await net(c, 9) === 2000, await net(c, 9));
  await q("UPDATE source_messages SET received_at = received_at - INTERVAL '3 days' WHERE source_id=$1", [c.id]); await c.send(r20({ refund_id: "r2" }));
  ok("§10 the very same notice again is not a third", !(await why(c)).length && await net(c, 9) === 2000, await why(c));

  c = await start(g2(10, { date: back(40) }), backWords); await c.send(g2(10, { date: back(40), status: "refunded", refund_amount: "60.00" }));
  ok("§10 a refund that only repeats the gift's day is dated the day it came", (await q("SELECT r.date::text AS on FROM gifts r JOIN gifts g ON g.id = r.refund_of WHERE g.org_id=$1 AND g.external_id LIKE '%:P10'", [D.org])).map(x => x.on.slice(0, 10)).join() === back(0));

  const li = (n, x = {}) => ({ ref: `L${n}`, receipt_number: `RN${n}`, total: "25.00", paid_on: back(4), name: `Lee Quinn${n}`, email: `lee${n}@d.f111-fixture.org`, designation: "General", ...x });
  c = await start({ donations: [li(1)] }, m => ({ ...m, paymentId: ["ref"] }));
  await c.send({ donations: [li(2), li(3, { ref: "L2" })] });
  ok("§10 two gifts in one message under one payment ID: one comes in, and the other is asked about", (await c.gifts()).length === 2 && (await why(c)).join() === "same_id", await why(c));
  await c.settle("another"); await drainQueue();
  ok("§10 \"A gift of its own\" is one", (await c.gifts()).length === 3 && !(await why(c)).length, { g: await c.gifts(), w: (await c.get()).waiting });
  await c.send({ again: 1, donations: [li(2), li(3, { ref: "L2" })] });
  ok("§10 and the same list in other words is none", (await c.gifts()).length === 3 && !(await why(c)).length, (await c.get()).waiting);
  const same = await company(D, "Same ids"); await same.send({ donations: [li(20), li(21, { ref: "L20" })] });
  const sameOn = await same.on(m => ({ ...m, paymentId: ["ref"] }));
  ok("§10 the setup page says the ID isn't different for each gift", sameOn.status === 400 && /same payment ID/.test(sameOn.body.message), sameOn.body.message);
  await c.send({ donations: [li(4), li(5, { designation: "Coats" })] }); const nl2 = (await c.gifts()).length;
  const md = (await c.get()).mapping; await api("PUT", `${c.R}/fields`, D.tok, { mapping: { ...md, paymentId: ["receipt_number"] } }); await drainQueue();
  ok("§10 a gift that is in is not brought in again when the fields change", (await c.gifts()).length === nl2 && (await why(c)).join() === "fund_new", (await c.gifts()).map(g => g.external_id));

  c = await start(g2(11)); const cents = (n, k, v) => { const m = g2(n, { [k]: v }); delete m.amount; return m; };
  await c.send(cents(12, "amount_cents", 6000));
  let w0 = (await c.get()).waiting[0];
  ok("§10 a field that moved into cents says the dollars on its button", w0.options[0].label === "Use amount_cents, $60.00", w0);
  await c.settle("use_field"); ok("§10 and is cents", await net(c, 12) === 6000, await net(c, 12));
  c = await start(g2(13)); await c.send(cents(14, "total", 6000)); await c.settle("use_field");
  ok("§10 one that doesn't say is asked about", (await why(c)).join() === "unit" && await net(c, 14) === 0, await why(c));
  await c.settle("unit", "cents"); ok("§10 and her answer is that field's alone", await net(c, 14) === 6000 && (await c.send(g2(15, { amount: "75" })), await net(c, 15)) === 7500, await net(c, 15));

  c = await start({ donations: [li(30)] }, m => ({ ...m, paymentId: ["ref"] })); await c.send({ currency: "CAD", donations: [li(31)] });
  const flatC = await start(g2(16)); let nc = 17; const cad = [{ mc_currency: "CAD" }, { payment_currency: "EUR" }, { amount_currency: "EUR" }, { currency_iso: "GBP" }, { donationCurrency: "CAD" }, { currency: { code: "CAD" } }, { amount: "75.00 cad" }];
  for (const x of cad) await flatC.send(g2(nc++, x));
  ok("§10 another country's money waits, whatever its field is called", (await c.gifts()).length === 1 && (await why(c)).join() === "currency" && (await flatC.gifts()).length === 1 && (await why(flatC)).every(r => r === "currency"), [await why(flatC), await flatC.gifts()]);
  for (const x of [{ mc_currency: "USD" }, { currency: { code: "usd", exponent: 2 } }, { amount: "60.00 USD" }]) await flatC.send(g2(nc++, x));
  ok("§10 and US dollars come in", (await flatC.gifts()).length === 4, (await flatC.get()).waiting);

  const n0 = (await flatC.gifts()).length;
  for (const x of [{ data: { object: { livemode: false } } }, { event: "test" }, { payment_mode: "test" }, { testDonation: true }, { isTestDonation: "true" }]) await flatC.send(g2(nc++, x));
  ok("§10 a test is no gift, however it says so", (await flatC.gifts()).length === n0, (await flatC.gifts()).slice(n0));
  await flatC.send(g2(nc++, { status: "constructor" }));
  ok("§10 a word every program knows is still a word nobody has answered", (await why(flatC)).includes("status_new") && (await flatC.gifts()).length === n0, await why(flatC));

  const FL = require("../server/connections/custom/fields"), guessed = {}; await FL.ready();
  for (const s of ["refund_failed", "refund_pending", "Refund requested", "non-refundable", "chargeback_won", "payment not completed", "gift not received", "Paid", "payment.succeeded", "partially_refunded", "charge.refunded"]) guessed[s] = (await FL.suggest([g2(1, { status: s })])).statuses[s.toLowerCase()] || null;
  ok("§10 a status is only guessed when every word of it is plain", JSON.stringify(Object.values(guessed)) === JSON.stringify([null, null, null, null, null, null, null, "paid", "paid", "given_back", "given_back"]), guessed);
  // A payment that didn't go through, in a field nobody matched.
  const plain = n => { const m = g2(n); delete m.status; return m; };
  c = await start({ ...plain(300), type: "donation.created" }); let nf2 = 301;
  await c.send({ ...plain(nf2++), type: "donation.created" });
  ok("§10 with no status matched, the word it was set up on comes in", (await c.gifts()).length === 2 && !(await why(c)).length, (await c.get()).waiting);
  const failed = [{ type: "donation.failed" }, { type: "donation.canceled" }, { type: "donation.declined" }, { type: "donation.pending" }, { type: "donation.voided" }, { type: "donation.deleted" }, { type: "donation.archived" }, { payment_status: "declined" }, { status: "failed" }, { paid: false }, { success: false }, { canceled_at: back(1) }, { failure_reason: "card_declined" }];
  for (const x of failed) await c.send({ ...plain(nf2++), type: "donation.created", ...x });
  ok("§10 a payment that failed, was canceled or isn't paid is never made a gift by itself", (await c.gifts()).length === 2 && (await why(c)).length === failed.length && (await why(c)).every(r => r === "word_new"), [(await c.gifts()).length, (await c.get()).waiting.map(w => w.sentence)]);
  await c.settle("word", "never"); await c.send({ ...plain(nf2++), type: "donation.failed" });
  ok("§10 one answer about a word is every message's", (await c.gifts()).length === 2 && (await why(c)).length === failed.length - 1, await why(c));
  await c.send({ ...plain(301), type: "donation.failed" });
  ok("§10 and about a payment that is here, it is asked, not passed over", (await why(c)).join().includes("changed") && await net(c, 301) === 6000, await why(c));
  for (const x of [{ type: "donation" }, { payment_status: "succeeded" }, { paid: true, failed: false, failure_reason: null, error_code: 0 }, { payment_method: { type: "ach" }, address: { state: "NY" }, donor: { status: "pending" } }, { amount_refunded: "$0.00" }, { amount_refunded: "0.00 USD" }]) await c.send({ ...plain(nf2++), type: "donation.created", ...x });
  ok("§10 plain words, a card, a state and nothing given back hold up no gift", (await c.gifts()).length === 8, (await c.get()).waiting.map(w => w.sentence));
  const bads = await company(D, "Failed sample"); await bads.send({ ...plain(399), type: "donation.failed" });
  const badOn = await bads.on(); ok("§10 a failed payment can't be what it is set up on", badOn.status === 400 && /may not be money you have/.test(badOn.body.message), badOn.body.message);

  // An order of two gifts under one payment ID, given back.
  c = await start(g2(400), backWords); const two = (n, x = {}, y = {}) => ({ orders: [g2(n, { amount: "30.00", ...x }), g2(n, { amount: "30.00", name: "Ivy Trent", email: "ivy@d.f111-fixture.org", ...y })] });
  const duo = await start(two(410), m => backWords({ ...m, paymentId: ["name"] }));
  await api("PUT", `${duo.R}/fields`, D.tok, { mapping: { ...(await duo.get()).mapping, paymentId: ["payment_id"] } });
  const order = async n => { await duo.send(two(n)); await duo.settle("another"); await drainQueue(); }, each = async n => [await net(duo, n), await net(duo, `${n}#2`)].join(), both = { status: "refunded" };
  await order(411); ok("§10 (an order of two gifts)", await each(411) === "3000,3000", await each(411));
  await duo.send(two(411, both, both));
  ok("§10 both lines given back: both gifts are", await each(411) === "0,0" && !(await why(duo)).length, [await each(411), await why(duo)]);
  await order(412); await duo.send({ orders: [g2(412, { ...both, amount: "30.00", name: "", email: "" })] });
  let w2 = (await duo.get()).waiting[0];
  ok("§10 one line that names nobody asks which gift, and says whose they are", w2?.reason === "refund_which" && await each(412) === "3000,3000" && w2.options.some(x => x.label === "Ivy Trent, $30") && w2.options.some(x => x.label === "Dana Reed412, $30"), w2);
  const wrongWhich = await duo.settle("which", "P1"); await duo.settle("which", "P412#2");
  ok("§10 and her answer is the one given back", wrongWhich.status === 400 && await each(412) === "3000,0" && !(await why(duo)).length, [wrongWhich.status, await each(412), await why(duo)]);
  await order(413); await duo.send({ orders: [g2(413, { ...both, amount: "30.00", name: "Ivy Trent", email: "ivy@d.f111-fixture.org" })] });
  ok("§10 one line that names a donor is that donor's gift", await each(413) === "3000,0" && !(await why(duo)).length, [await each(413), await why(duo)]);
  await order(414); await duo.send({ orders: [g2(414, { ...both, amount: "60.00" })] });
  ok("§10 the order's whole amount is asked about", (await why(duo)).join() === "refund_which" && await each(414) === "3000,3000"); await duo.settle("which", "all");
  ok("§10 \"All of them\"", await each(414) === "0,0" && !(await why(duo)).length, [await each(414), await why(duo)]);
  await order(415); await duo.send({ orders: [g2(415, { ...both, amount: "10.00", name: "", email: "" })] }); await duo.settle("which", "P415#2"); await duo.settle("part");
  ok("§10 which one, and then how much", await each(415) === "3000,2000" && !(await why(duo)).length, [await each(415), await why(duo)]);
  await duo.send(two(416)); await duo.send({ orders: [g2(416, both)] });
  ok("§10 a refund waits while the second gift is still asked about", (await why(duo)).includes("refund_which") && await net(duo, 416) === 3000, await why(duo));

  const NYE = { timezone: TZ, today: "2027-01-02" }, on = v => FL.dayOf(v, null, NYE).day || FL.dayOf(v, null, NYE).reason;
  const late = ["1/1/2027 4:30:00 AM UTC", "January 1, 2027 4:30 AM UTC", "Fri, 01 Jan 2027 04:30:00 GMT", "Fri Jan 01 2027 04:30:00 GMT+0000 (UTC)", "1/1/2027 4:30 AM +00:00", "2027-01-01T04:30:00Z", "2027-01-01 04:30:00 UTC", "20:12:59 Dec 31, 2026 PST", "12/31/2026 11:30 PM ET", "2026-12-31 23:30:00 EST", "12/31/2026 11:30 PM", "1798777800"];
  ok("§10 a zone written beside the time is used, so an evening gift keeps its day", late.every(v => on(v) === "2026-12-31") && on("1/1/2027 3:00 AM XYZ") === "bad_date" && on("2/30/2026 3:00 AM UTC") === "bad_date" && on("2027-01-01T00:00:00Z") === "2027-01-01", late.map(v => [v, on(v)]));

  c = await start(g2(60, { name: "Ann Lee", email: "ann@x.f111-fixture.org" }));
  await c.send(g2(61, { name: "Joann Lee", email: "joann@x.f111-fixture.org" })); await c.send(g2(62, { name: "Joann Leeds", email: "joann@x.f111-fixture.org", status: "held" }));
  const movedMail = g2(63, { name: "", contact_email: "ann@x.f111-fixture.org" }); delete movedMail.email; delete movedMail.name; await c.send(movedMail);
  ok("§10 an email that moved is shown, and kept on no line of its own", /ann@x\.f111/.test(JSON.stringify((await c.get()).waiting)) && !/@x\.f111/.test(JSON.stringify(await q("SELECT detail, problem FROM source_message_gifts WHERE org_id=$1", [D.org]))), (await c.get()).waiting);
  const [ann] = await q("SELECT id FROM donors WHERE org_id=$1 AND email='ann@x.f111-fixture.org'", [D.org]);
  const annOwn = JSON.stringify((await api("GET", `/donors/${ann.id}/export-data`, D.tok)).body);
  await api("POST", `/donors/${ann.id}/erase`, D.tok, { confirm: "ERASE", reason: "asked" }); await drainQueue();
  const said2 = JSON.stringify(await q("SELECT body FROM source_messages WHERE org_id=$1", [D.org]));
  ok("§10 ann@ is not joann@: neither her copy nor her erasure reaches them", /ann@x/.test(annOwn) && !/joann/i.test(annOwn) && (said2.match(/joann@x/g) || []).length === 2 && !/"ann@x/.test(said2), said2.slice(-900));

  const ENF = { "x-test-enforce-limits": "1" }, wrongOne = () => post(`x/in/${crypto.randomBytes(32).toString("base64url")}`, {}, ENF).then(r => r.status);
  const firstWrong = await Promise.all(Array.from({ length: 20 }, wrongOne)), nextWrong = await Promise.all(Array.from({ length: 40 }, wrongOne));
  ok("§10 a caller who keeps guessing addresses is stopped", firstWrong.every(s => s === 404 || s === 429) && nextWrong.every(s => s === 429), [firstWrong.join(), nextWrong.join()]);
  let flooding = true; const flood = Promise.all(Array.from({ length: 200 }, async () => { while (flooding) await wrongOne().catch(() => 0); }));
  const realOnes = []; for (let i = 0; i < 15; i++) realOnes.push((await post(flatC.address, g2(200 + i), ENF)).status); flooding = false; await flood; await drainQueue();
  ok("§10 and a real company's messages are taken all the while, from the same place", realOnes.every(s => s === 200), realOnes.join());
  await assertSurfacesAgree(D.org, { token: D.tok, label: "after the hard ones" }).then(() => ok("§10 every surface agrees on that money too", true)).catch(e => ok("§10 every surface agrees on that money too", false, e.message));
  await wipe(D.org);

  await assertSurfacesAgree(A.org, { token: A.tok, label: "after everything" }).then(() => ok("every surface agrees on the money", true)).catch(e => ok("every surface agrees on the money", false, e.message));
  await wipe(A.org); await wipe(B.org); await wipe("org_f111_t");
  await closeDb(); summary();
})().catch(async e => { console.error(e); ok("the suite ran to its end", false, e.message); await closeDb().catch(() => {}); summary(); });
