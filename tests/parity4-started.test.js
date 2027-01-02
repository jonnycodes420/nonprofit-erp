// PARITY-4 Part 2 · TEST 1: A GIFT STARTED AND NOT FINISHED.
//
// Money and donor mail, so it earns its place: a Checkout session that expires
// with an email on it becomes exactly one "started, not finished" row (and a
// re-delivered event does not make two); a later gift by the same email closes
// it and links the gift; nothing is ever emailed without a person pressing
// Send, a note goes at most once per person per form and never to someone who
// gave since; and the total foots to its rows to the cent, the same total the
// Thread's one step carries (FIX-70 item 6, §8).
const bcrypt = require("bcryptjs");
const http = require("http");
const Stripe = require("stripe");
const { ok, summary, q, closeDb, login, api, BASE, SINK_PORT, STRIPE_MOCK_PORT, browserLegOrSkip } = require("./helpers");

const ORG = "org_p4gs", ACCT = "acct_p4gs", ADMIN = "director@p4gs.local";
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
const stripeLib = new Stripe("sk_test_dummy");
const mail = [];
const startSink = () => new Promise(resolve => {
  const srv = http.createServer((req, res) => {
    let b = ""; req.on("data", c => b += c);
    req.on("end", () => { try { mail.push(JSON.parse(b)); } catch {} res.setHeader("Content-Type", "application/json"); res.end('{"id":"sunk"}'); });
  });
  srv.on("error", () => resolve(null));
  srv.listen(SINK_PORT, () => resolve(srv));
});
const mailTo = to => mail.filter(m => m.to === to || (Array.isArray(m.to) && m.to.includes(to)));
async function fire(evt) {
  const payload = JSON.stringify(evt);
  const header = stripeLib.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  return (await fetch(BASE + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": header }, body: payload })).status;
}
const settle = (ms = 600) => new Promise(r => setTimeout(r, ms));
// ARCH-1: when the session started. "Two hours ago" left the org's month at
// New York's evening on the last day of a month: at 02:04Z on 1 Nov (22:04 on
// 31 Oct in New York) it was 00:04Z on 1 Nov, outside October on a UTC
// database, and §2 read 0 (CI run 41260326197). The start is now inside the
// org's today on both clocks: no earlier than its midnight, and no later than 18:00
// in New York, which is still the same UTC date in summer and in winter.
const { testNow, startOfDay } = require("./clock");
const startedAt = () => { const sod = startOfDay(testNow()); return Math.min(Math.max(testNow() - 7200e3, sod), sod + 18 * 3600e3); };
const expired = (id, sid, md, cents) => ({ id, type: "checkout.session.expired", account: ACCT,
  data: { object: { id: sid, object: "checkout.session", status: "expired", amount_total: cents, created: Math.floor(startedAt() / 1000),
                    customer_email: md.donor_email, metadata: { org_id: ORG, ...md } } } });
const startsFor = email => q(`SELECT * FROM gift_starts WHERE org_id=$1 AND LOWER(email)=LOWER($2)`, [ORG, email]);

async function wipe() {
  const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
  for (let pass = 0; pass < 6; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) break;
  }
}

(async () => {
  console.log("parity4-started");
  const sink = await startSink();
  await wipe();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,stripe_account_id,stripe_connected,emails_enabled,staff_mail_enabled)
           VALUES ($1,'Started Org','p4gs',1,'active','team','America/New_York',$2,true,true,NULL)`, [ORG, ACCT]);
  // MAIL-1: an org that has onboarded (its donor file is in); without it nothing sends.
  await q("UPDATE orgs SET onboarded_at=NOW() WHERE id=$1", [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_p4gs',$1,$2,$3,'Dana Director','admin')`, [ORG, ADMIN, bcrypt.hashSync("loadtest1234", 10)]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('ff_p4gs',$1,'General',false)`, [ORG]);
  const tok = await login(ADMIN);

  // §1 An expired session with an email → one row, and a re-delivery is still one.
  const A = "ada@p4gs.test", B = "bo@p4gs.test";
  ok("§1 the expired-session event is accepted", (await fire(expired("evt_p4gs_1", "cs_p4gs_1", { donor_email: A, donor_name: "Ada Lane", frequency: "once" }, 5000))) === 200);
  await fire(expired("evt_p4gs_1", "cs_p4gs_1", { donor_email: A, donor_name: "Ada Lane", frequency: "once" }, 5000));
  await fire(expired("evt_p4gs_1b", "cs_p4gs_1", { donor_email: A, donor_name: "Ada Lane", frequency: "once" }, 5000));
  await settle();
  let rows = await startsFor(A);
  ok("§1 exactly ONE started-not-finished row, however often the event comes", rows.length === 1, rows.length);
  ok("§1 …with the amount, the name and the time it expired", rows[0] && rows[0].amount === "50.00" && rows[0].first_name === "Ada" && rows[0].expired_at, rows[0]);
  // A purchase is not a gift: an expired auction payment writes nothing.
  await fire(expired("evt_p4gs_2", "cs_p4gs_2", { donor_email: "bid@p4gs.test", auction_item_id: "ai_x", auction_bid_id: "ab_x" }, 9000));
  await fire(expired("evt_p4gs_3", "cs_p4gs_3", { donor_email: B, donor_name: "Bo Reed", frequency: "once" }, 2500));
  await settle();
  ok("§1 an expired auction payment is not a started gift", (await startsFor("bid@p4gs.test")).length === 0);

  // §2 The total (the org's last 60 days; it was the month) foots to its rows, to the cent.
  const list = await api("GET", "/gift-starts", tok);
  const m = list.body.open || {};
  ok("§2 the total counts both, at the amounts chosen ($75.00)", list.status === 200 && m.count === 2 && Math.round(m.total * 100) === 7500, m);
  const fig = await api("GET", `/figures/gifts-not-finished/rows?from=${m.from}&to=${m.to}`, tok);
  const footed = (fig.body.rows || []).reduce((t, r) => t + Math.round(Number(r.amount) * 100), 0);
  ok("§2 the figure's rows foot to the total on screen to the cent", fig.status === 200 && fig.body.cents === 7500 && footed === 7500, { cents: fig.body.cents, footed });

  // §3 Nothing is emailed without a person.
  ok("§3 recording, expiring and listing sent nothing to anyone", mailTo(A).length === 0 && mailTo(B).length === 0, mail.length);
  const draft = await api("GET", `/gift-starts/${rows[0].id}/draft`, tok);
  ok("§3 the draft is words on a screen, with the form link, and still nothing sent", draft.status === 200 && /didn't go through/.test(draft.body.body) && mailTo(A).length === 0);

  // §4 A later gift by the same email closes the row and links the gift.
  await fire({ id: "evt_p4gs_pi", type: "payment_intent.succeeded", account: ACCT,
               data: { object: { id: "pi_p4gs_1", amount_received: 5000, receipt_email: A, metadata: { donor_name: "Ada Lane", donor_email: A } } } });
  await settle(900);
  const [gift] = await q(`SELECT g.id FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND LOWER(d.email)=LOWER($2)`, [ORG, A]);
  const after = await api("GET", "/gift-starts", tok);
  const adaRow = (after.body.rows || []).find(r => r.email === A);
  ok("§4 the gift was recorded", !!gift);
  ok("§4 the row closes and links that gift", adaRow && adaRow.status === "finished" && gift && adaRow.giftId === gift.id, adaRow);
  ok("§4 the total drops to Bo's $25.00 alone", (after.body.open || {}).count === 1 && Math.round((after.body.open || {}).total * 100) === 2500, after.body.open);
  const toAda = await api("POST", `/gift-starts/${rows[0].id}/send`, tok, { subject: "x", body: "y" });
  ok("§4 a note to someone who gave since is refused, and nothing is sent", toAda.status === 409 && toAda.body.error === "gave_since" && mailTo(A).length === 0, toAda.body);

  // §5 A person sends a note once; a second is refused.
  const [bo] = await startsFor(B);
  const s1 = await api("POST", `/gift-starts/${bo.id}/send`, tok, { subject: "Your gift", body: "It looks like your gift didn't go through." });
  await settle();
  ok("§5 the admin's press sends exactly one note", s1.status === 201 && mailTo(B).length === 1, { status: s1.status, body: s1.body, n: mailTo(B).length });
  await fire(expired("evt_p4gs_4", "cs_p4gs_4", { donor_email: B, donor_name: "Bo Reed", frequency: "once" }, 2500));
  await settle();
  const again = (await startsFor(B)).find(r => r.id !== bo.id);
  const s2 = again ? await api("POST", `/gift-starts/${again.id}/send`, tok, { subject: "Your gift", body: "Again" }) : { status: 0 };
  await settle();
  ok("§5 a second note to the same person for the same form is refused", s2.status === 409 && mailTo(B).length === 1, { status: s2.status, n: mailTo(B).length });

  // §6 THE ORG'S MIDNIGHT, NOT THE DATABASE'S (ARCH-1). A start is counted on
  // the New York day it happened, whatever zone the database runs in (UTC on
  // prod and CI). Red on main: the figure cut each day at the database's
  // midnight, so 10:30 PM in New York on the last day of a month counted in
  // the next month. The fixtures are fixed instants, so this holds at any hour.
  const { civilDay } = require("./clock");
  const NY = "America/New_York";
  // The instant that reads hh:mm on `civil` in New York (EDT -4 or EST -5).
  const nyAt = (civil, hh, mm) => {
    for (const off of [4, 5]) {
      const t = Date.UTC(+civil.slice(0, 4), +civil.slice(5, 7) - 1, +civil.slice(8, 10), hh + off, mm);
      const f = new Intl.DateTimeFormat("en-CA", { timeZone: NY, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(t));
      if (f.replace(",", "") === `${civil} ${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`) return new Date(t).toISOString();
    }
    throw new Error("no such New York time: " + civil);
  };
  const plant = (id, email, at) => q(`INSERT INTO gift_starts (id, org_id, email, amount, started_at, expired_at, created_by, created_by_name)
                                      VALUES ($1, $2, $3, 10, $4, $4, 'system:test', 'test')`, [id, ORG, email, at]);
  const rowsFor = async (from, to) => (await api("GET", `/figures/gifts-not-finished/rows?from=${from}&to=${to}`, tok)).body || {};
  const today6 = civilDay();
  const [ty, tm] = today6.split("-").map(Number);
  const lmY = tm === 1 ? ty - 1 : ty, lmM = tm === 1 ? 12 : tm - 1;
  const lmLast = new Date(Date.UTC(lmY, lmM, 0)).getUTCDate();
  const lm = { from: `${lmY}-${String(lmM).padStart(2, "0")}-01`, to: `${lmY}-${String(lmM).padStart(2, "0")}-${String(lmLast).padStart(2, "0")}` };
  const lateAt = nyAt(lm.to, 22, 30);   // 10:30 PM New York on last month's last day: already tomorrow in UTC
  await plant("gs_p4gs_late", "late@p4gs.test", lateAt);
  const lmRows = await rowsFor(lm.from, lm.to);
  const late = (lmRows.rows || []).find(r => r.id === "gs_p4gs_late");
  ok(`§6 a start at 10:30 PM New York on ${lm.to} counts in that month, not the next (${lateAt})`, !!late, (lmRows.rows || []).map(r => r.id));
  ok("§6 …and its row is dated that New York day", !!late && String(late.date).slice(0, 10) === lm.to, late);
  const now6 = (await api("GET", "/gift-starts", tok)).body || {};
  const nowRows = await rowsFor(`${today6.slice(0, 7)}-01`, today6);
  ok("§6 this month's figure does not count last month's late start", !(nowRows.rows || []).some(r => r.id === "gs_p4gs_late"), (nowRows.rows || []).map(r => r.id));
  const sixty = new Date(Date.parse(today6 + "T12:00:00Z") - 59 * 864e5).toISOString().slice(0, 10);
  ok(`§6 the list's window is the org's last 60 days, ${sixty} to ${today6}`, !!now6.open && now6.open.from === sixty && now6.open.to === today6, now6.open);
  const close6 = (await api("GET", "/finance/month-close", tok)).body || {};
  const cFrom = close6.from || (close6.month && close6.month.from), cTo = close6.to || (close6.month && close6.month.to);
  ok(`§6 last month is the org's last month (${lm.from} to ${lm.to}), on the month close`, cFrom === lm.from && cTo === lm.to, { cFrom, cTo });
  // FIX-184: "Every gift is receipted" counts a gift receipt that still stands. Red on main (5612963): the
  // voided one counted, and it said "Every gift this month carries a receipt." with a tick.
  await q(`INSERT INTO donors (id, org_id, name, created_by, created_by_name) VALUES ('d_p4gs_void', $1, 'Vera Void', 'system:test', 'test')`, [ORG]);
  await q(`INSERT INTO gifts (id, org_id, donor_id, amount, date, type, created_by, created_by_name) VALUES ('g_p4gs_void', $1, 'd_p4gs_void', 50, '2026-02-10', 'cash', 'system:test', 'test')`, [ORG]);
  const receiptRow = (id, type, voided) => q(`INSERT INTO receipts (id, org_id, donor_id, gift_id, type, receipt_number, amount, deductible_amount, snapshot, tax_year, voided_at)
    VALUES ($1::text, $2, 'd_p4gs_void', 'g_p4gs_void', $3, $1::text, 50, 50, '{}', 2026, CASE WHEN $4 THEN NOW() END)`, [id, ORG, type, voided]);
  const feb = async () => { const b = (await api("GET", "/finance/month-close?month=2026-02", tok)).body || {}, i = (b.items || []).find(x => x.key === "receipted") || {}; return { done: i.done, sentence: i.sentence, open: (b.items || []).filter(x => !x.done).length }; };
  const r0 = await feb();
  ok("§6b a gift with no receipt is counted", r0.done === false && r0.sentence === "1 gift has no receipt on the record.", r0);
  await receiptRow("R-P4GS-1", "gift", true);
  const r1 = await feb();
  ok("§6b a voided receipt is no receipt: the gift is still counted", r1.done === false && r1.sentence === "1 gift has no receipt on the record." && r1.open === r0.open, r1);
  await receiptRow("R-P4GS-1-R1", "gift", false);
  const r2 = await feb();
  ok("§6b voided and issued again, the gift is receipted, and one thing fewer is open", r2.done === true && r2.sentence === "Every gift this month carries a receipt." && r2.open === r0.open - 1, r2);
  // The clock change (1 Nov 2026, 2 AM EDT → 1 AM EST): 1 Nov is a 25-hour
  // day from 04:00Z to 05:00Z on 2 Nov. A fixed -4h would put the 23:30 EST
  // start on 2 Nov, and a fixed -5h would put the 23:30 EDT start on 1 Nov.
  await plant("gs_p4gs_dst_a", "dst-a@p4gs.test", "2026-11-01T03:30:00Z");   // 23:30 EDT, 31 Oct
  await plant("gs_p4gs_dst_b", "dst-b@p4gs.test", "2026-11-01T04:30:00Z");   // 00:30 EDT, 1 Nov
  await plant("gs_p4gs_dst_c", "dst-c@p4gs.test", "2026-11-02T04:30:00Z");   // 23:30 EST, 1 Nov
  await plant("gs_p4gs_dst_d", "dst-d@p4gs.test", "2026-11-02T05:30:00Z");   // 00:30 EST, 2 Nov
  const dst = ((await rowsFor("2026-11-01", "2026-11-01")).rows || []).map(r => r.id).filter(id => /dst/.test(id)).sort();
  ok("§6 across the clock change, 1 Nov holds exactly its own two starts", dst.join() === "gs_p4gs_dst_b,gs_p4gs_dst_c", dst);

  // §7 HONEST-9 item 1 (fleet: "The confirmation page shows no amount and no reference number"). Stripe sends the donor
  // back with the Checkout session id; the page reads the amount, the org's name and a reference. Red on main: 404.
  const C = "cal@p4gs.test", conf = async sid => { const r = await fetch(`${BASE}/give/p4gs/confirmation?s=${sid}`); return { status: r.status, body: await r.json().catch(() => null) }; };
  await q(`INSERT INTO gift_starts (id, org_id, checkout_session_id, amount, frequency, email, started_at, created_by, created_by_name)
           VALUES ('gs_p4gs_conf', $1, 'cs_p4gs_conf', 75, 'once', $2, NOW() - INTERVAL '1 minute', 'system:test', 'test')`, [ORG, C]);
  const early = await conf("cs_p4gs_conf");
  ok("§7 before the webhook lands: the amount and the org, said as going through", early.status === 200 && early.body.landed === false
    && /\$75\.00 to Started Org is going through/.test(early.body.sentence), early.body);
  await fire({ id: "evt_p4gs_conf", type: "payment_intent.succeeded", account: ACCT,
               data: { object: { id: "pi_p4gs_conf", amount_received: 7500, receipt_email: C, metadata: { donor_name: "Cal Ostrander", donor_email: C } } } });
  await settle(900);
  const done = await conf("cs_p4gs_conf");
  ok("§7 after: the confirmation shows the amount, the org's name and a reference the donor can quote",
    done.status === 200 && done.body.landed === true && done.body.sentence === "Your gift of $75.00 to Started Org has been received." && /^(G-[0-9A-F]{8}|\S+)$/.test(done.body.reference || ""), done.body);
  const none = await conf("cs_nobody");
  ok("§7 a session nobody started finds nothing, and says so (points to the statement; MONEY-3 item 4: no receipt promised)", none.status === 404 && /card or bank statement/.test(none.body.sentence || "") && !/receipt/i.test(none.body.sentence || ""), none.body);

  // §7c FIX-86 item 2 (fleet, 23 Dec: on 3 of 4 monthly gifts the first screen said only "Thank you!"). Stripe hands the
  // amount and how often back with the donor, so the first frame says both. Red on main: neither exists.
  const W = await import("../shared/giftStartWords.js"), RF = (() => { try { return require("../server/give/returnFacts"); } catch { return {}; } })();
  const back = new URLSearchParams("donated=true" + (RF.returnFacts ? RF.returnFacts(2500, "monthly") : "")), f1 = W.firstFacts && W.firstFacts(back);
  const soon = W.comingFacts ? W.comingFacts({ first: f1, orgName: "Started Org" }) : {}, later = W.comingFacts ? W.comingFacts({ first: f1, orgName: "Started Org", late: true, receipts: true }) : {};
  ok("§7c before anyone answers: the amount, monthly, the org, and that the reference and next charge are coming",
    /Your monthly gift of \$25\.00 to Started Org is going through\./.test(soon.sentence || "") && /reference and the date of your next charge are on the way/.test(soon.note || ""), soon);
  ok("§7c after half a minute: it went through, and who can confirm the reference", /went through\.$/.test(later.sentence || "") && /The email with your receipt, or Started Org, can confirm them/.test(later.note || ""), later);
  ok("§7c an address somebody typed can't put nonsense on the page", !!W.firstFacts && [ "amt=-5", "amt=1e9", "amt=<b>", "", "amt=0" ].every(s => W.firstFacts(new URLSearchParams(s)) === null) && W.firstFacts(new URLSearchParams("amt=500&per=<b>")).per === "once");

  // §7b HONEST-12 item 2 (fleet: "With Receipts verified Off in both Settings and Giving Pages, a fresh $10 test gift
  // (ref G-E84C847E) still produced the confirmation line 'Stripe will email you a receipt for the payment.'"). Stripe
  // emails its receipt only for a LIVE payment carrying receipt_email (docs.stripe.com/receipts); the confirmation asks
  // Stripe about the session and says `stripeReceipt` only then. Red on main: no stripeReceipt at all, and the page said
  // Stripe's line for every one-time return (Donate.jsx `stripeReceipt: !recurringBack`).
  const SESS = {
    cs_p4gs_conf: { livemode: false, mode: "payment", payment_intent: { id: "pi_p4gs_conf", receipt_email: C } },   // the fleet's: a test-mode gift
    cs_p4gs_live: { livemode: true, mode: "payment", payment_intent: { id: "pi_p4gs_live", receipt_email: "lin@p4gs.test" } },
    cs_p4gs_noaddr: { livemode: true, mode: "payment", payment_intent: { id: "pi_p4gs_noaddr", receipt_email: null } },
    cs_p4gs_month: { livemode: true, mode: "subscription", payment_intent: null },
  };
  const asked = [];
  const mock = await new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const m = /^\/v1\/checkout\/sessions\/([^/?]+)/.exec(req.url); res.setHeader("Content-Type", "application/json");
      if (req.method === "GET" && m && SESS[m[1]]) { asked.push({ id: m[1], account: req.headers["stripe-account"], expand: /expand/.test(req.url) }); return res.end(JSON.stringify({ id: m[1], object: "checkout.session", ...SESS[m[1]] })); }
      res.statusCode = 404; res.end(JSON.stringify({ error: { message: "No such checkout.session" } }));
    });
    srv.on("error", () => resolve(null)); srv.listen(STRIPE_MOCK_PORT, () => resolve(srv));
  });
  ok("§7b the Stripe stand-in is up", !!mock, STRIPE_MOCK_PORT);
  for (const [id, sid, em] of [["gs_p4gs_live", "cs_p4gs_live", "lin@p4gs.test"], ["gs_p4gs_noaddr", "cs_p4gs_noaddr", "nia@p4gs.test"], ["gs_p4gs_month", "cs_p4gs_month", "mo@p4gs.test"]])
    await q(`INSERT INTO gift_starts (id, org_id, checkout_session_id, amount, frequency, email, started_at, created_by, created_by_name)
             VALUES ($1, $2, $3, 10, 'once', $4, NOW() - INTERVAL '1 minute', 'system:test', 'test')`, [id, ORG, sid, em]);
  const testMode = await conf("cs_p4gs_conf");
  ok("§7b the fleet's case: a test-mode one-time gift says Stripe sends no receipt", testMode.status === 200 && testMode.body.stripeReceipt === false, testMode.body);
  const live = await conf("cs_p4gs_live");
  ok("§7b a live one-time payment with a receipt address: Stripe sends one, and the confirmation says so", live.status === 200 && live.body.stripeReceipt === true, live.body);
  ok("§7b Stripe was asked on the org's own account, with the payment expanded",
    asked.some(a => a.id === "cs_p4gs_live" && a.account === ACCT && a.expand), asked);
  const noAddr = await conf("cs_p4gs_noaddr"), month = await conf("cs_p4gs_month");
  ok("§7b no receipt address, or a monthly checkout: no Stripe receipt is said", noAddr.body.stripeReceipt === false && month.body.stripeReceipt === false, { noAddr: noAddr.body, month: month.body });
  const n0 = asked.length; await conf("cs_p4gs_live");
  ok("§7b the page's repeat reads ask Stripe once per session", asked.length === n0, asked.length - n0);

  // §7d FIX-271 item 1: THE PAGE SHOWS THE PAYMENT IT IS THANKING FOR. $20 then $50 a moment later on one page: on main the
  // second thank-you said "$20.00" with the first gift's reference, and three monthly gifts all said the first one's $10.
  const D = "dee@p4gs.test", { giftRef } = require("../server/give/confirmation");
  await q(`INSERT INTO giving_pages (id, org_id, slug, title, status, created_by, created_by_name) VALUES ('gp_p4gs', $1, 'winter', 'Winter Shelves', 'active', 'system:test', 'test')`, [ORG]);
  const start = (n, email, amount, freq = "once") => q(`INSERT INTO gift_starts (id, org_id, checkout_session_id, giving_page_id, amount, frequency, email, started_at, created_by, created_by_name)
    VALUES ($1, $2, $3, 'gp_p4gs', $4, $5, $6, NOW() - INTERVAL '30 seconds', 'system:test', 'test')`, ["gs_" + n, ORG, "cs_" + n, amount, freq, email]);
  const pay = (n, email, cents) => fire({ id: "evt_" + n, type: "payment_intent.succeeded", account: ACCT, data: { object: { id: "pi_" + n, amount_received: cents, receipt_email: email, metadata: { donor_name: "Dee Marlow", donor_email: email, giving_page_id: "gp_p4gs" } } } });
  const giftOf = async n => ((await q("SELECT id FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2 AND refund_of IS NULL", [ORG, "pi_" + n]))[0] || {}).id;
  const once = n => { SESS["cs_" + n] = { livemode: false, mode: "payment", payment_intent: { id: "pi_" + n, receipt_email: D } }; };
  const paidBy = (pi, status = "paid") => ({ object: "invoice_payment", status, is_default: status === "paid", payment: { type: "payment_intent", payment_intent: pi } });
  const repeats = (n, payments) => { SESS["cs_" + n] = { livemode: false, mode: "subscription", payment_intent: null, subscription: "sub_" + n, invoice: { id: "in_" + n, object: "invoice", ...(payments ? { payments: { object: "list", data: payments } } : {}) } }; };
  const shows = async (n, dollars, landed, ref) => { const c = (await conf("cs_" + n)).body || {}; return { ok: c.landed === landed && c.amountWords === dollars && c.reference === (ref || null) && c.sentence.includes(dollars), c, ref }; };
  await start("p4d20", D, 20); await start("p4d50", D, 50); once("p4d20"); once("p4d50");
  await pay("p4d20", D, 2000); await settle();
  let s = await shows("p4d50", "$50.00", false);
  ok("§7d $20 is in and $50 isn't yet: the second page says $50.00 is going through, with no reference", s.ok, s);
  await pay("p4d50", D, 5000); await settle();
  s = await shows("p4d50", "$50.00", true, giftRef(await giftOf("p4d50")));
  ok("§7d both in: the second page says $50.00 and its own reference", s.ok, s);
  s = await shows("p4d20", "$20.00", true, giftRef(await giftOf("p4d20")));
  ok("§7d …and the first still says $20.00 and its own", s.ok, s);

  // Monthly: the first invoice names the payment (a card declined first leaves a canceled one beside it), else the plan does.
  const M = "mio@p4gs.test";
  for (const [n, amount] of [["p4m10", 10], ["p4m35", 35], ["p4m45", 45], ["p4m55", 55]]) await start(n, M, amount, "monthly");
  repeats("p4m10", [paidBy("pi_p4m10")]); repeats("p4m35", [paidBy("pi_p4m10x", "canceled"), paidBy("pi_p4m35")]); repeats("p4m45", [paidBy("pi_p4m45")]); repeats("p4m55");
  await pay("p4m10", M, 1000); await pay("p4m35", M, 3500); await settle();
  const [mio] = await q("SELECT id FROM donors WHERE org_id=$1 AND LOWER(email)=$2", [ORG, M]);
  await q(`INSERT INTO recurring_subscriptions (id, org_id, donor_id, amount, interval, status, stripe_subscription_id) VALUES ('rs_p4m55', $1, $2, 55, 'month', 'active', 'sub_p4m55')`, [ORG, mio.id]);
  for (const [id, day] of [["g_p4m55b", "2 hours"], ["g_p4m55a", "3 hours"]]) await q(`INSERT INTO gifts (id, org_id, donor_id, amount, date, type, recurring_subscription_id, stripe_payment_id, created_at, created_by, created_by_name)
    VALUES ($1::text, $2, $3, 55, CURRENT_DATE, 'cash', 'rs_p4m55', 'pi_' || $1::text, NOW() - $4::interval, 'system:test', 'test')`, [id, ORG, mio.id, day]);
  for (const [n, dollars, id] of [["p4m10", "$10.00", await giftOf("p4m10")], ["p4m35", "$35.00", await giftOf("p4m35")], ["p4m55", "$55.00", "g_p4m55a"]]) {
    s = await shows(n, dollars, true, giftRef(id));
    ok(`§7d monthly gifts from one address: this one says ${dollars} and its own reference`, s.ok, s);
  }
  s = await shows("p4m45", "$45.00", false);
  ok("§7d …and one Steward hasn't been told about is on its way, never another month's $10.00", s.ok, s);

  // The office is being asked "the same gift?" about two payments: each page says its own.
  const H = "hal@p4gs.test";
  for (const [n, cents] of [["p4h20", 2000], ["p4h60", 6000], ["p4h70", 7000]]) { await start(n, H, cents / 100); once(n); }
  for (const [n, cents] of [["p4h20", 2000], ["p4h60", 6000]]) await q(`INSERT INTO gift_duplicate_questions (id, org_id, door, external_key, amount_cents, occurred_at, sentence, candidate, status)
    VALUES ($1, $2, 'stripe', $3, $4, CURRENT_DATE, 'Is this the same gift?', $5::jsonb, 'open')`, ["gdq_" + n, ORG, "stripe:pi_" + n, cents, JSON.stringify({ donorEmail: H, event: { data: { object: { metadata: { giving_page_id: "gp_p4gs" } } } } })]);
  s = [await shows("p4h20", "$20.00", true), await shows("p4h60", "$60.00", true), await shows("p4h70", "$70.00", false)];
  ok("§7d a payment the office is asked about is received at its own amount, and one that hasn't come is not", s.every(x => x.ok), s);

  if (mock) await new Promise(r => { mock.closeAllConnections(); mock.close(r); });
  // Stripe can't be asked. One checkout from an address: its gift is the only one that fits. Two within a day: nobody can say
  // which is which, so neither borrows the other's, and each says the amount its donor chose.
  await start("p4n1", "nan@p4gs.test", 30); await pay("p4n1", "nan@p4gs.test", 3000);
  await start("p4o1", "oz@p4gs.test", 20); await start("p4o2", "oz@p4gs.test", 65); await pay("p4o1", "oz@p4gs.test", 2000);
  await start("p4q1", "quin@p4gs.test", 80); await pay("p4q1", "quin@p4gs.test", 1500);
  await start("p4h80", "hana@p4gs.test", 80); await start("p4h90", "hana@p4gs.test", 90);
  await q(`INSERT INTO gift_duplicate_questions (id, org_id, door, external_key, amount_cents, occurred_at, sentence, candidate, status)
    VALUES ('gdq_p4h80', $1, 'stripe', 'stripe:pi_p4h80', 8000, CURRENT_DATE, 'Is this the same gift?', $2::jsonb, 'open')`, [ORG, JSON.stringify({ donorEmail: "hana@p4gs.test", event: { data: { object: { metadata: { donor_email: "hana@p4gs.test", giving_page_id: "gp_p4gs" } } } } })]);
  // …and the one gift from the address can be something else it paid for: a membership, or this month's charge of an older plan.
  // Those start no gift, so nothing else shows them. Red before the review: each said "received", with that payment's reference.
  const open1 = (n, amount, freq = "once") => q(`INSERT INTO gift_starts (id, org_id, checkout_session_id, amount, frequency, email, started_at, created_by, created_by_name)
    VALUES ('gs_' || $1::text, $2, 'cs_' || $1::text, $3, $4, $1::text || '@p4gs.test', NOW() - INTERVAL '30 seconds', 'system:test', 'test')`, [n, ORG, amount, freq]);
  const paysFor = (n, cents, md, more = {}) => fire({ id: "evt_" + n, type: "payment_intent.succeeded", account: ACCT, data: { object: { id: "pi_" + n, amount_received: cents, receipt_email: n + "@p4gs.test", metadata: { donor_name: "Una Birch", donor_email: n + "@p4gs.test", giving_page_id: "", ...md }, ...more } } });
  await q(`INSERT INTO membership_levels (id, org_id, name, price, fmv, term, active, position) VALUES ('ml_p4gs', $1, 'Friend', 60, 0, '12_months', true, 1) ON CONFLICT DO NOTHING`, [ORG]);
  await open1("p4mem", 60); await paysFor("p4mem", 6000, { membership_level_id: "ml_p4gs" });
  for (const [n, freq] of [["p4ren", "once"], ["p4rem", "monthly"]]) {
    await open1(n, 20, freq);
    await q("INSERT INTO donors (id, org_id, name, email, created_by, created_by_name) VALUES ('d_' || $1::text, $2, 'Una Birch', $1::text || '@p4gs.test', 'system:test', 'test')", [n, ORG]);
    await q(`INSERT INTO recurring_subscriptions (id, org_id, donor_id, amount, interval, status, stripe_subscription_id, stripe_customer_id, created_at) VALUES ('rs_' || $1::text, $2, 'd_' || $1::text, 20, 'month', 'active', 'sub_' || $1::text, 'cus_' || $1::text, NOW() - INTERVAL '60 days')`, [n, ORG]);
    await fire({ id: "evt_" + n, type: "payment_intent.succeeded", account: ACCT, data: { object: { id: "pi_" + n, amount_received: 2000, receipt_email: null, customer: "cus_" + n, metadata: {} } } });
  }
  // The office is asked about a renewal: it is no more this checkout's than the gift would be.
  await open1("p4req", 20);
  await q(`INSERT INTO gift_duplicate_questions (id, org_id, door, external_key, amount_cents, occurred_at, sentence, candidate, status)
    VALUES ('gdq_p4req', $1, 'stripe', 'stripe:pi_p4req', 2000, CURRENT_DATE, 'Is this the same gift?', $2::jsonb, 'open')`, [ORG, JSON.stringify({ donorEmail: "p4req@p4gs.test", event: { data: { object: { customer: "cus_p4req", metadata: {} } } } })]);
  await settle();
  s = await shows("p4n1", "$30.00", true, giftRef(await giftOf("p4n1")));
  ok("§7d Stripe can't be asked, one checkout from this address: its gift, with its reference", s.ok, s);
  s = await shows("p4o2", "$65.00", false);
  ok("§7d Stripe can't be asked, two checkouts: the second says its own $65.00 is going through, never the first one's $20.00", s.ok, s);
  s = await shows("p4q1", "$80.00", false);
  ok("§7d Stripe can't be asked, and the only gift is another amount: it isn't this one", s.ok, s);
  s = await shows("p4h90", "$90.00", false);
  ok("§7d Stripe can't be asked, and the office is asked about the other checkout: this one is still going through", s.ok, s);
  const theirs = (await q("SELECT stripe_payment_id AS p FROM gifts WHERE org_id=$1 AND stripe_payment_id = ANY($2) ORDER BY 1", [ORG, ["pi_p4mem", "pi_p4ren", "pi_p4rem"]])).map(r => r.p).join();
  ok("§7d (the membership's and the two renewals' payments are on file)", theirs === "pi_p4mem,pi_p4rem,pi_p4ren", theirs);
  for (const [n, dollars, what] of [["p4mem", "$60.00", "a membership of the same price"], ["p4ren", "$20.00", "a one-time gift, and an older monthly gift's renewal came"], ["p4rem", "$20.00", "a new monthly gift, and an older one's renewal came"], ["p4req", "$20.00", "the office is asked about a renewal"]]) {
    s = await shows(n, dollars, false);
    ok(`§7d Stripe can't be asked: ${what}: this one is still going through, with no reference and no next charge`, s.ok && !s.c.nextCharge, s);
  }
  const fs = require("fs"), path = require("path"), csrc = f => fs.readFileSync(path.join(__dirname, "..", "client", "src", "pages", f), "utf8");
  ok("§7b the thank-you names Stripe's receipt only from the confirmation's answer, never from 'not monthly'",
    !/stripeReceipt:\s*!recurringBack/.test(csrc("Donate.jsx")) && /c\.stripeReceipt && !receiptComing/.test(csrc("GiftConfirmation.jsx")));

  // §8 FIX-70 item 6: STARTED, NOT FINISHED CLEARS FOR GOOD, AND IS ONE STEP ON THE THREAD WITH ITS DOLLARS.
  // Fleet, 18 Dec: gifts that had been completed, and ones voided after, still sat on the list; the Thread said nothing
  // of the $457.28 waiting on it. Every state below is read off three surfaces that must say the same money.
  await q("DELETE FROM tasks WHERE org_id=$1", [ORG]); await q("DELETE FROM gift_starts WHERE org_id=$1", [ORG]);
  const STEPS = require("../server/give/giftStartSteps");
  const start8 = (id, email, amt, freq = "once", x = {}) => q(`INSERT INTO gift_starts (id, org_id, checkout_session_id, amount, frequency, email, form_name, started_at, expired_at, created_by, created_by_name)
    VALUES ($1,$2,$3,$4,$5,$6,'Winter Shelves',NOW() - INTERVAL '${x.ago || "3 days"}',NOW() - INTERVAL '${x.ago || "3 days"}' + INTERVAL '1 hour','system:donor','Donor')`, [id, ORG, "cs_" + id, amt, freq, email]);
  const all3 = async () => {
    const l = (await api("GET", "/gift-starts", tok)).body, th = (await api("GET", "/threads?scope=all", tok)).body.unfinished || null;
    const open = (l.rows || []).filter(r => r.status === "open"), o = l.open || {};
    const f = o.source ? (await api("GET", `/figures/${o.source.key}/rows?` + new URLSearchParams(o.source.params), tok)).body : {};
    return { thread: th && [th.count, cents8(th.total)], header: [o.count, cents8(o.total)], rows: [open.length, open.reduce((t, r) => t + cents8(r.amount), 0)], figure: [f.totalRows, f.cents], emails: open.map(r => r.email).sort(), listed: o.listed };
  };
  const cents8 = v => Math.round(Number(v || 0) * 100);
  const says = (what, got, n, c, emails) => ok(`§8 ${what}: ${n} gift${n === 1 ? "" : "s"}, $${(c / 100).toFixed(2)}, on the list, its header, its rows and the Thread's step alike`,
    [got.header, got.rows, got.figure].every(v => v[0] === n && v[1] === c) && (n ? !!got.thread && got.thread[0] === n && got.thread[1] === c : got.thread === null) && (!emails || got.emails.join() === emails.join()), got);
  const hart = (await api("POST", "/donors", tok, { name: "Lena Hart", email: "lena@p4gs.test" })).body.id, pia = (await api("POST", "/donors", tok, { name: "Pia Wells", email: "pia@p4gs.test" })).body.id;
  await start8("gs8_lena", "lena@p4gs.test", 250); await start8("gs8_omar", "omar@p4gs.test", 157.28); await start8("gs8_pia", "pia@p4gs.test", 50, "monthly");
  says("three started", await all3(), 3, 45728, ["lena@p4gs.test", "omar@p4gs.test", "pia@p4gs.test"]);
  await STEPS.sweep(ORG);
  const openSteps = async () => (await q("SELECT gift_start_id FROM tasks WHERE org_id=$1 AND done=0 AND voided_at IS NULL AND gift_start_id IS NOT NULL ORDER BY 1", [ORG])).map(r => r.gift_start_id).join();
  ok("§8 the two people on file have their own step", await openSteps() === "gs8_lena,gs8_pia", await openSteps());
  const until = async f => { for (let i = 0; i < 40 && !(await f()); i++) await settle(250); return f(); };

  // Finished at Stripe under another address: the checkout itself says which start it was.
  await fire({ id: "evt_p4gs8_cs", type: "checkout.session.completed", account: ACCT, data: { object: { id: "cs_gs8_omar", object: "checkout.session", mode: "payment", payment_status: "paid", payment_intent: "pi_p4gs8", customer_email: "omar.d@work.test", metadata: { org_id: ORG } } } });
  await settle(900);
  says("one paid with another email", await all3(), 2, 30000, ["lena@p4gs.test", "pia@p4gs.test"]);

  // A check typed in on her record: her start and her step go with it, with no sweep.
  const check = (await api("POST", `/donors/${hart}/gifts`, tok, { amount: "250.00", date: civilDay(), type: "cash", payment_method: "Check" })).body.gift;
  ok("§8 a gift typed in closes her step at once, not on the hour", await until(async () => (await openSteps()) === "gs8_pia"), await openSteps());
  says("one gave by check", await all3(), 1, 5000, ["pia@p4gs.test"]);
  // Voided after: it was finished, and it does not come back as waiting.
  const gone = await api("DELETE", `/gifts/${check.id}`, tok);
  await settle(900);
  ok("§8 the gift is voided", gone.status === 200 && (await q("SELECT 1 FROM gifts WHERE id=$1", [check.id])).length === 0, gone.body);
  says("that gift voided after", await all3(), 1, 5000, ["pia@p4gs.test"]);

  // Stale from before this was kept: finished, voided, and nothing on the row says so. The sweep closes it.
  await start8("gs8_old", "lena@p4gs.test", 75, "once", { ago: "4 days" });
  await STEPS.sweep(ORG);
  says("an old start whose gift was voided", await all3(), 1, 5000, ["pia@p4gs.test"]);

  // An import's thousand gifts are one look at the org's starts, not a thousand jobs the undo waits behind.
  const OB = require("../server/shared/outbox");
  for (let i = 0; i < 40; i++) await OB.write(ORG, "donor.changed", {}, { donorIds: [pia] });
  await settle(6500);
  const [{ n: jobs8 }] = await q("SELECT COUNT(*)::int AS n FROM job_queue WHERE org_id=$1 AND name='handler:giftStarts'", [ORG]);
  ok("§8 a gift's landing closes starts without a job per gift", jobs8 === 0, jobs8);

  // A start outside the window is in none of them; and 300 rows on screen never claim to be all 320.
  await start8("gs8_ancient", "older@p4gs.test", 999, "once", { ago: "70 days" });
  says("one started 70 days ago", await all3(), 1, 5000);
  await q(`INSERT INTO gift_starts (id, org_id, amount, frequency, email, form_name, started_at, expired_at, created_by, created_by_name)
           SELECT 'gs8_n' || i, $1, 10, 'once', 'n' || i || '@p4gs.test', 'Winter Shelves', NOW() - INTERVAL '5 days', NOW() - INTERVAL '5 days', 'system:donor', 'Donor' FROM generate_series(1, 320) i`, [ORG]);
  const many = await all3();
  ok("§8 with 321 waiting the list draws the newest 300 and says so; the header and the Thread count them all", many.rows[0] === 300 && many.listed === 300
    && many.header.join() === "321,325000" && !!many.thread && many.thread.join() === "321,325000", many);
  await q("DELETE FROM gift_starts WHERE org_id=$1 AND id LIKE 'gs8_n%'", [ORG]);

  const PW = path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright"), APP = process.env.APP_URL || "http://localhost:4173";
  const up = fs.existsSync(PW) && await fetch(APP).then(r => r.ok).catch(() => false);
  if (!browserLegOrSkip(up ? null : "SKIPPED: no browser or no client at " + APP, "§8")) {
    await q("DELETE FROM tasks WHERE org_id=$1", [ORG]); await q("DELETE FROM threads WHERE org_id=$1", [ORG]);   // the Thread otherwise empty: the step still shows
    const lg = (await api("POST", "/auth/login", null, { email: ADMIN, password: "loadtest1234" })).body;
    const browser = await require(PW).chromium.launch(), pg = await browser.newPage({ serviceWorkers: "block" });
    await pg.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); }, [lg.token, JSON.stringify(lg.user), JSON.stringify(lg.org)]);
    await pg.goto(APP + "/app");
    const step = pg.locator('[data-testid="home-unfinished-step"]');
    await step.waitFor({ timeout: 20000 }).catch(() => {});
    const words = await step.innerText({ timeout: 1000 }).catch(() => "");
    ok("§8 the Thread says it, with its dollars, when nothing else is waiting", /1 gift started and not finished/.test(words) && /\$50/.test(words), words);
    await step.getByText("See who").click({ timeout: 2000 }).catch(() => {});
    const head = pg.locator('[data-testid="unfinished-total"]'); await head.waitFor({ timeout: 10000 }).catch(() => {});
    const said = await head.innerText({ timeout: 1000 }).catch(() => "");
    ok("§8 and See who opens the list that says the same", /\$50/.test(said) && /last 60 days/.test(said) && await pg.locator('[data-testid="unfinished-row"]').count() === 1, said);
    await browser.close();
  }

  // §9 FIX-289: where the note's link goes, and one unfinished gift is one record. Red on main: 21 of these.
  await require("./lib/fix289Checks").closedPages({ org: ORG, slug: "p4gs", acct: ACCT, tok });
  // §10 FIX-289, part 2: the link opens each giving form at the gift they were making.
  if (!browserLegOrSkip(up ? null : "SKIPPED: no browser or no client at " + APP, "§10")) {
    const browser = await require(PW).chromium.launch();
    await require("./lib/fix289Checks").formsOpenThere({ org: ORG, slug: "p4gs", acct: ACCT, tok, browser, app: APP });
    await browser.close();
  }

  await wipe();
  if (sink) sink.close();
  await closeDb();
  summary("parity4-started");
})().catch(e => { console.error(e); process.exit(1); });
