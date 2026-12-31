// tests/lib/stripeQuietChecks.js · FIX-247, part 2. EVERY QUESTION TO STRIPE HAS A TIME LIMIT, AND NO ANSWER IS NOT A REFUSAL.
//
// Part of tests/give3-pages.test.js (§15), which plays Stripe and hands every request about an `acct_quiet…` account to `stripe`
// here. Each organization's own Stripe is in one mood, `mood[account]`, so they are all asked side by side.
//
// WHAT WOULD MAKE IT FAIL (each planted and watched go red):
//   · no limit on the donation client (main): Give, a ticket, a refund and an auction are still waiting at half a minute;
//   · the limit left to Stripe's library alone: an answer that stops half way is never given up on;
//   · no answer treated as a refusal (main, for "in trouble" and "busy"): the donor is told the organization can't take gifts,
//     and its pages close for a day;
//   · a refund's second no taken for the first's answer (main), or its asks not counted: "Stripe did not make the refund";
//   · a new Stripe account saved only with its page (main): the next press makes a second account;
//   · the hourly check no longer asking for 30 seconds by name: an account that answers in 13 is never written down.
"use strict";
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { api, q, ok, BASE, STRIPE_MOCK_PORT, civilPlusDays } = require("../helpers");
const wait = ms => new Promise(r => setTimeout(r, ms));

// ── Stripe ──
const mood = {}, asked = [];
let made = 0;
function stripe(req, res, body) {
  const at = req.headers["stripe-account"], how = mood[at], id = (/sessions\/([^/?]+)/.exec(req.url) || [])[1] || `cs_quiet${++made}`;
  asked.push({ at, url: req.url, key: req.headers["idempotency-key"], body });
  const say = (status, o) => { if (res.destroyed) return; res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
  const good = () => say(200, /refunds/.test(req.url) ? { id: `re_quiet${made++}`, object: "refund", status: "succeeded", amount: +new URLSearchParams(body).get("amount") }
    : /balance_transactions/.test(req.url) ? { object: "list", data: [], has_more: false } : { id, object: "checkout.session", status: "open", metadata: {}, url: `https://checkout.stripe.test/${id}` });
  const no = /^lost(\d+)$/.exec(how || "");   // the first ask makes the refund and its answer is lost; the second is turned away
  if (no) return O_asks(at, "/refunds") === 1 ? res.destroy() : say(+no[1], { error: { type: "invalid_request_error", message: "Turned away." } });
  if (how === "forbids") return say(403, { error: { type: "invalid_request_error", message: "This account can't make refunds." } });
  if (how === "silent") return;
  if (how === "half") { res.writeHead(200, { "content-type": "application/json", "content-length": 900 }); return void res.write('{"id":"cs_'); }
  if (how === "trouble") return say(500, { error: { type: "api_error", message: "Something went wrong on Stripe's end." } });
  if (how === "busy") return say(429, { error: { type: "invalid_request_error", code: "rate_limit", message: "Too many requests." } });
  if (how === "refuses") return say(400, { error: { type: "invalid_request_error", message: "In order to use Checkout, you must set an account or business name." } });
  if (how === "slow") return void setTimeout(good, 5000);
  if (how === "long") return void setTimeout(good, 13000);
  good();
}

const O_asks = (at, url) => asked.filter(a => a.at === at && a.url.includes(url)).length;
// Opening a Stripe account carries no account of its own, so those two questions come here by their address.
const connect = { accounts: 0, link: "fine" };
function opening(req, res, body) {
  if (!/^\/v1\/account/.test(req.url)) return false;
  if (/^\/v1\/accounts/.test(req.url)) { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ id: `acct_new${process.pid}_${++connect.accounts}`, object: "account" })); return true; }
  if (connect.link !== "silent") setTimeout(() => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ object: "account_link", url: "https://connect.stripe.test/" + new URLSearchParams(body).get("account") })); }, connect.link === "long" ? 13000 : 0);
  return true;
}

const UNREACHED = "We couldn't reach our payment company, so nothing was charged. Please try again in a minute.";
const form = (path, body = {}) => fetch(BASE + path, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString() });
// What `work` answers and how long it took. Past 45 seconds it is still waiting, which is the fault on main.
async function timed(work) {
  const t = performance.now();
  const r = await Promise.race([work(), wait(45000).then(() => ({ waiting: true }))]);
  return { ...r, took: Math.round(performance.now() - t) };
}

async function org(how) {
  const id = `org_quiet_${how}`, slug = `quiet-${how}`, acct = `acct_quiet_${how}`;
  for (const t of ["event_seat_holds", "event_levels", "events", "gift_starts", "auction_bids", "auction_bidders", "auction_items", "auctions", "receipts", "fin_transactions", "ledger_post_batches", "gifts", "interactions",
    "recurring_proposals", "donors", "accounts", "fin_funds", "users"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [id]).catch(() => {});
  await q("DELETE FROM orgs WHERE id=$1", [id]).catch(() => {});
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,stripe_account_id,stripe_connected) VALUES ($1,'Quiet Harbor Trust',$2,1,'active','growth','America/New_York',$3,true)`, [id, slug, acct]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Quinn Test','admin')`, [`u_${id}`, id, `${slug}@example.org`, bcrypt.hashSync("demo1234", 4)]);
  await q(`INSERT INTO accounts (id,org_id,code,name,type) VALUES ($1,$2,'4010','Contributions','revenue')`, [`acc_${id}`, id]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General',false)`, [`ff_${id}`, id]);
  await q(`INSERT INTO donors (id,org_id,name,email,status) VALUES ($1,$2,'Wren Quiet',$3,'active')`, [`d_${id}`, id, `wren@${slug}.test`]);
  mood[acct] = "fine";
  const tok = (await api("POST", "/auth/login", null, { email: `${slug}@example.org`, password: "demo1234" })).body.token;
  const O = { id, slug, acct, tok, how };
  O.asks = () => asked.filter(a => a.at === acct);
  O.stands = async () => (await q("SELECT stripe_refusal, stripe_refused_at FROM orgs WHERE id=$1", [id]))[0];
  O.give = (more = {}) => timed(() => api("POST", `/donate/${slug}`, null, { amount: 25, firstName: "Wren", lastName: "Quiet", email: `wren@${slug}.test`, frequency: "once", ...more }).then(r => ({ status: r.status, body: r.body })));
  O.formThere = async () => { const r = await api("GET", `/org/${slug}/public`); return r.status === 200 && !(r.body && r.body.notTaking); };
  return O;
}
async function ticket(O) {
  await q(`INSERT INTO events (id,org_id,name,date,event_type,status) VALUES ($1,$2,'Quiet supper',$3,'dinner','planned')`, [`ev_${O.id}`, O.id, civilPlusDays(20)]);
  await q(`INSERT INTO event_levels (id,org_id,event_id,kind,name,price,fmv,capacity,position,created_by,created_by_name) VALUES ($1,$2,$3,'ticket','Seat',40,10,1,0,'system:test','Test')`, [`lv_${O.id}`, O.id, `ev_${O.id}`]);
  const r = await O.give({ eventLevelId: `lv_${O.id}`, quantity: 1 });
  return { ...r, held: (await q("SELECT id FROM event_seat_holds WHERE org_id=$1", [O.id])).length };
}
// Somebody won an item and opened the payment page once; now they press Pay again.
async function auction(O) {
  const a = (await api("POST", "/auctions", O.tok, { title: "Quiet auction", opensLocal: `${civilPlusDays(-1)}T09:00`, closesLocal: `${civilPlusDays(1)}T09:00` })).body;
  const it = (await api("POST", `/auctions/${a.id}/items`, O.tok, { title: "A painted oar", startingBid: "50", bidIncrement: "10", fmv: "20" })).body.id;
  await api("POST", `/auction-items/${it}/winner`, O.tok, { donorId: `d_${O.id}`, amount: "200" });
  const url = new URL((await api("GET", `/auctions/${a.id}`, O.tok)).body.items[0].winner.payUrl).pathname;
  const pay = () => timed(() => form(url).then(r => ({ status: r.status, to: r.headers.get("location") || "" })));
  const read = async to => (await (await fetch(BASE + to)).text()).replace(/&#39;/g, "'");
  return { pay, read };
}
async function gift(O) {
  const r = await api("POST", `/donors/d_${O.id}/gifts`, O.tok, { amount: 120, date: civilPlusDays(-5), paymentMethod: "Card" }), id = (r.body.gift || r.body).id;
  await q("UPDATE gifts SET stripe_payment_id=$2 WHERE id=$1", [id, `pi_${O.id}`]);
  return { id, refund: () => timed(() => api("POST", `/gifts/${id}/refund`, O.tok, { amount: 120, reason: "Charged twice", confirmStripe: true, confirmAmount: 120, leftCents: 12000 }).then(r => ({ status: r.status, body: r.body }))),
    rows: async () => (await q("SELECT id FROM gifts WHERE refund_of=$1", [id])).length };
}
async function offer(O) {
  const t = crypto.randomBytes(16).toString("hex");
  await q(`INSERT INTO recurring_proposals (id,org_id,donor_id,kind,proposed_amount,proposed_interval,token_hash,expires_at) VALUES ($1,$2,$3,'create',20,'month',$4,NOW()+INTERVAL '5 days')`,
    [`rprop_${O.id}`, O.id, `d_${O.id}`, crypto.createHash("sha256").update(t).digest("hex")]);
  return timed(() => form("/recurring/proposal/confirm", { token: t }).then(async r => ({ status: r.status, words: (await r.text()).replace(/&#39;/g, "'") })));
}
const unreached = r => r.status === 503 && r.body.error === UNREACHED && r.took < 30000;

async function server() {
  console.log("\n— §15 · Stripe not answering is said plainly, and soon —");
  const names = ["silent", "half", "trouble", "busy", "refuses", "slow"], O = {};
  for (const n of names) O[n] = await org(n);
  const quiet = [O.silent, O.half];
  const items = new Map(), gifts = new Map();
  for (const o of quiet) {
    const a = await auction(o), first = await a.pay();
    ok(`§15 before, the ${o.how} one's winner opens a payment page`, first.status === 303 && /checkout\.stripe\.test/.test(first.to), first);
    items.set(o, a); gifts.set(o, await gift(o));
  }
  for (const n of names) mood[O[n].acct] = n;
  const { limited } = require("../../server/orgs/oneTurn"), Stripe = require("stripe");
  const own = limited(new Stripe("sk_test_dummy", { host: "localhost", port: STRIPE_MOCK_PORT, protocol: "http", timeout: 10000, maxNetworkRetries: 1 }), { callMs: 10000 });
  mood.acct_quiet_long = "long";
  await Promise.all([
    ...quiet.flatMap(o => [
      (async () => {
        const r = await o.give(); ok(`§15 Give, Stripe ${o.how}: a plain sentence in under half a minute`, unreached(r), r);
        const t = await ticket(o); ok(`§15 a ticket, Stripe ${o.how}: the same, and the seat it held is given back`, unreached(t) && t.held === 0, t);
      })(),
      (async () => {
        const a = items.get(o), r = await a.pay();
        ok(`§15 a winner's Pay, Stripe ${o.how}: answered in under half a minute, and says the earlier payment couldn't be checked`,
          r.took < 30000 && /m=pay_try_again/.test(r.to) && (await a.read(r.to)).includes("We could not check on an earlier payment for this item. Try again in a minute."), r);
      })(),
      (async () => {
        const g = gifts.get(o), r = await g.refund();
        ok(`§15 a refund, Stripe ${o.how}: answered in under half a minute, says it may have gone through, and writes nothing down`,
          r.took < 30000 && r.status === 502 && r.body.error === "stripe_unknown" && await g.rows() === 0, r);
        const keys = [...new Set(o.asks().filter(a => /refunds/.test(a.url)).map(a => a.key))];
        ok(`§15 and every ask for it carried one key`, keys.length === 1 && /^steward-refund:/.test(keys[0] || ""), keys);
      })(),
      (async () => { const r = await offer(o); ok(`§15 a monthly gift she was offered, Stripe ${o.how}: the same sentence on its page`, r.status === 503 && r.took < 30000 && r.words.includes(UNREACHED), { ...r, words: (r.words || "").slice(-400) }); })(),
    ]),
    ...[O.trouble, O.busy].map(async o => { const r = await o.give(); ok(`§15 Give, Stripe ${o.how}: not called a refusal`, unreached(r), r); }),
    (async () => {
      const r = await O.refuses.give(), s = await O.refuses.stands();
      ok("§15 control: a real refusal says what it always said, and is kept", r.status === 409 && r.body.code === "stripe_refused" && /can't take gifts online right now, so nothing was charged/.test(r.body.error) && /business name/.test(s.stripe_refusal || ""), [r, s]);
    })(),
    (async () => { const r = await O.slow.give(); ok("§15 control: Stripe taking five seconds changes nothing", r.status === 200 && /checkout\.stripe\.test/.test(r.body.url || "") && r.took >= 5000, r); })(),
    (async () => {
      const list = o => timed(() => own.balanceTransactions.list({ limit: 1 }, { stripeAccount: "acct_quiet_long", ...o }).then(() => ({ came: true }), e => ({ failed: e.type })));
      const [named, plain] = await Promise.all([list({ timeout: 30000 }), list({})]);
      ok("§15 a list that takes 13 seconds comes back to a job that asked for 30 by name", named.came === true, named);
      ok("§15 and to nobody else: without it, the limit holds", plain.failed === "StripeConnectionError" && plain.took < 25000, plain);
    })(),
    (async () => {   // the hourly look at each account, as server/boot/helpers-6.js runs it
      let kept = 0; await require("../../server/connections/stripeMoney").keep({ query: async () => [{ timezone: "America/New_York" }], run: async () => { kept++; }, stripe: own }, "org_quiet_long", "acct_quiet_long", []);
      ok("§15 the hourly check waits for an account that takes 13 seconds, and writes down what it said", kept === 1, kept);
    })(),
  ]);
  for (const o of [...quiet, O.trouble, O.busy]) {
    const s = await o.stands();
    ok(`§15 afterwards (${o.how}) nothing is kept as a refusal, and the giving page still shows its form`, !s.stripe_refusal && !s.stripe_refused_at && await o.formThere(), s);
  }
  // A refund whose first answer was lost and whose second ask was turned away may have been made. A first no is still a no.
  await Promise.all(["lost429", "lost403", "forbids"].map(async how => {
    const o = await org(how), g = await gift(o); mood[o.acct] = how;
    const r = await g.refund(), want = how === "forbids" ? "stripe_refused" : "stripe_unknown";
    ok(`§15 a refund (${how}): ${how === "forbids" ? "control, a first no is said as one" : "never said not to have been made"}`, r.status === 502 && r.body.error === want && await g.rows() === 0 && o.asks().filter(a => /refunds/.test(a.url)).length === (how === "forbids" ? 1 : 2), r);
  }));
  // Opening a Stripe account: the page Stripe fills it in on may be slow, or never come.
  const N = await org("opening"), press = () => timed(() => api("POST", "/stripe/connect", N.tok, {}).then(r => ({ status: r.status, body: r.body })));
  await q("UPDATE orgs SET stripe_account_id=NULL, stripe_connected=false WHERE id=$1", [N.id]);
  const file = async () => (await q("SELECT stripe_account_id AS id, stripe_connected AS on FROM orgs WHERE id=$1", [N.id]))[0];
  connect.link = "silent"; const none = press();
  await wait(3000); const early = await file();
  ok("§15 a new Stripe account is on file before its page has come, and not called connected", /^acct_new/.test(early.id || "") && !early.on, early);
  connect.link = "long"; const second = await press(), was = await file(); await none;
  ok("§15 the next press goes on with that account, waits 13 seconds for its page, and makes no second one", second.status === 200 && second.body.url.endsWith(early.id) && connect.accounts === 1 && was.id === early.id && was.on, [second, was, connect]);
  mood[O.silent.acct] = "fine";
  const again = await O.silent.give();
  ok("§15 and when Stripe is back, the same press opens its page", again.status === 200 && /checkout\.stripe\.test/.test(again.body.url || ""), again);
  // No earlier page to check: the item's first payment page couldn't be opened.
  const a = await auction(O.silent); mood[O.silent.acct] = "trouble";
  const r = await a.pay();
  ok("§15 a winner whose first payment page couldn't be opened reads the same sentence", /m=pay_unreached/.test(r.to) && (await a.read(r.to)).includes(UNREACHED), r);
}
// The giving page itself, on a phone. `shots` is a folder for pictures, when somebody wants them.
async function page(browser, APP, shots = process.env.F247_SHOTS) {
  const O = await org("trouble"), ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }), p = await ctx.newPage();
  await ctx.route(/checkout\.stripe\.test/, r => r.fulfill({ status: 200, contentType: "text/html", body: "<p>Card page</p>" }));
  mood[O.acct] = "trouble";
  await p.goto(`${APP}/give/${O.slug}`, { waitUntil: "networkidle" });
  const give = p.locator('form button[type="submit"]').first(), first = p.locator('input[autocomplete="given-name"], input[placeholder*="First" i]').first();
  await first.fill("Wren"); await p.locator('input[autocomplete="family-name"], input[placeholder*="Last" i]').first().fill("Quiet"); await p.locator('input[type="email"]').first().fill("wren@quiet-trouble.test");
  await give.click();
  const said = await p.getByText(UNREACHED).first().waitFor({ timeout: 15000 }).then(() => true, () => false);
  if (shots) await p.screenshot({ path: `${shots}/unreached.png`, fullPage: true });
  ok("§15 the page says so, with her name still typed and Give still there to press", said && await first.inputValue() === "Wren" && await give.isEnabled(), [said, await give.textContent().catch(() => null), (await p.locator("body").innerText()).slice(0, 400)]);
  mood[O.acct] = "fine"; await give.click();
  const went = await p.waitForURL(/checkout\.stripe\.test/, { timeout: 15000 }).then(() => true, () => false);
  ok("§15 and pressing it again, with Stripe back, goes to the card page", went, p.url());
  await ctx.close();
}
module.exports = { server, page, opening, stripe, UNREACHED };
