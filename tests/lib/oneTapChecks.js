// tests/lib/oneTapChecks.js · FIX-247, part 1. ONE OPENING OF A ONE-TAP LINK IS ONE PAYMENT, AND THE PAGE ONLY SAYS WHAT IT KNOWS.
//
// Part of tests/give3-pages.test.js (§14), which plays Stripe and hands every payment_intents request to `stripe` here. This
// stand-in keeps a key the way Stripe does: the first answer is the answer, other details under it are refused, and a second ask
// while the first is running is turned away. A donor's saved customer id says how Stripe behaves for them.
//
// WHAT WOULD MAKE IT FAIL (each planted and watched go red):
//   · no key on the payment (main): "one payment" is two, and the lost answer reads "did not go through";
//   · the key made from the whole session text: the same session written another way is a second payment;
//   · any request error called a refusal: a key in use, or used with another amount, reads "did not go through";
//   · the clock on the whole ask taken out: an answer that stops half way is never given up on;
//   · the first try cut back to 10 seconds: a payment that takes 12 reads "may or may not";
//   · the tab keeping nothing: a refresh, Back or the link pressed again shows the ordinary form, or says only "run out";
//   · the page's own clock taken out: a line that goes dead leaves "One moment" for good;
//   · the browser's own failure put back to "Nothing has been charged", or the amounts left open after it.
"use strict";
const crypto = require("crypto");
const { api, q, ok } = require("../helpers");
const sha = t => crypto.createHash("sha256").update(t).digest("hex");
const wait = ms => new Promise(r => setTimeout(r, ms));
const RUN = Math.random().toString(36).slice(2, 8);

// ── Stripe ──
const kept = new Map(), made = [], asked = [], asks = {};
const paymentsOf = cus => made.filter(p => p.cus === cus);
function stripe(req, res, body) {
  const p = new URLSearchParams(body), cus = p.get("customer"), how = String(cus).split("_").pop(), n = asks[cus] = (asks[cus] || 0) + 1;
  const key = req.headers["idempotency-key"], full = req.headers["stripe-account"] + " " + key;
  asked.push({ cus, key });
  const say = (status, o) => { if (res.destroyed) return; res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
  const no = (status, type, code, message) => say(status, { error: { type, code, message } });
  const was = kept.get(full);
  if (was) {
    if (was.body !== body) return no(400, "idempotency_error", undefined, "Keys for idempotent requests can only be used with the same parameters they were first used with.");
    if (was.running) return no(409, "invalid_request_error", "idempotency_key_in_use", "There is currently another in-progress request using this Idempotent Key.");
  }
  if (!was) {
    const it = { body }; kept.set(full, it);
    const pay = () => { const pi = { id: `pi_tap${RUN}${made.length}`, cus, cents: +p.get("amount") }; made.push(pi); it.answer = [200, { id: pi.id, object: "payment_intent", status: how === "bank" ? "requires_action" : "succeeded" }]; };
    if (/^declined/.test(how)) it.answer = [402, { error: { type: "card_error", code: "card_declined", message: "Your card was declined." } }];
    else if (how === "gone") it.answer = [400, { error: { type: "invalid_request_error", code: "resource_missing", message: "No such PaymentMethod" } }];
    else if (how === "slow" || /^late/.test(how)) { it.running = true; setTimeout(() => { pay(); it.running = false; say(...it.answer); }, how === "slow" ? 5000 : 12000); return; }
    else pay();
  }
  if (how === "silent") return;                                                    // takes the question, never answers
  if (how === "half") { res.writeHead(200, { "content-type": "application/json", "content-length": 900 }); return res.write('{"id":"pi_'); }
  if (/^lost/.test(how) && n <= 2) return res.destroy();                           // both tries of the first press lose their answer
  return say(...kept.get(full).answer);
}

// ── The donors, and their links ──
let O = null;
const cusOf = how => `cus_tap${RUN}_${how}`;
async function saved(how) {
  await q(`INSERT INTO donors (id,org_id,name,email,status,last_gift_amount,stripe_customer_id,express_pm_id,express_pm_brand,express_pm_last4) VALUES ($1,$2,$3,$4,'active',50,$5,'pm_tap','visa','4242') ON CONFLICT (id) DO NOTHING`,
    [`d_tap_${how}`, O.org, `Tess ${how}`, `tess.${how}@give3.test`, cusOf(how)]);
}
async function link(how) {
  const t = crypto.randomBytes(12).toString("hex");
  await q(`INSERT INTO portal_magic_links (id,org_id,email,token_hash,expires_at,purpose) VALUES ($1,$2,$3,$4,NOW()+INTERVAL '10 minutes','express')`, ["ml_" + t, O.org, `tess.${how}@give3.test`, sha(t)]);
  return t;
}
async function open(how) { await saved(how); return (await api("POST", `/express/${O.slug}/open`, null, { token: await link(how) })).body; }
const press = async (session, more = {}) => { const at = performance.now(), r = await Promise.race([api("POST", `/express/${O.slug}/charge`, null, { session, amount: 50, ...more }), wait(35000).then(() => ({ status: 0, body: { message: "no answer in 35 seconds" } }))]); return { ...r.body, status: r.status, took: Math.round(performance.now() - at) }; };

const UNSURE = /^We didn't hear back, so your gift may or may not have gone through\. Please don't give again yet\. /;
const unsure = r => r.status === 502 && r.error === "charge_unknown" && UNSURE.test(r.message) && !/did not go through|nothing/i.test(r.message);

async function server(org, slug) {
  O = { org, slug };
  console.log("\n— §14 · one tap, one payment —");
  const one = async (how, f) => { const o = await open(how); return f(o.session, o); };
  await Promise.all([
    one("lost", async (s, o) => {
      const a = await press(s), b = await press(s, { again: true });
      ok("§14 an answer that never came is not called a refusal", unsure(a), a);
      ok("§14 asking again finds that payment and says thank you", b.status === 200 && b.ok === true, b);
      ok("§14 and it is one payment, of $50", paymentsOf(cusOf("lost")).length === 1 && paymentsOf(cusOf("lost"))[0].cents === 5000, paymentsOf(cusOf("lost")));
      ok("§14 the page is handed the same sentence, for when its own line drops", o.noAnswer === a.message, [o.noAnswer, a.message]);
      ok("§14 receipts are off here, so none is promised and she is told who to ask", /To find out, contact Give3 Harbor Trust directly\.$/.test(a.message) && !/receipt/.test(a.message), a.message);
      const c = await press(s, { amount: 75, again: true }), d = await press(s + ".x");
      ok("§14 another amount under the same opening pays nothing and is not called a refusal", unsure(c), c);
      ok("§14 the same session written another way is the same payment", d.status === 200 && paymentsOf(cusOf("lost")).length === 1, [d, paymentsOf(cusOf("lost"))]);
      const n = await open("lost"), f = await press(n.session);
      ok("§14 a new link is a new gift", f.status === 200 && paymentsOf(cusOf("lost")).length === 2, [f, paymentsOf(cusOf("lost"))]);
    }),
    one("plain", async s => {
      const r = await Promise.all([press(s), press(s), press(s)]);
      ok("§14 three presses at once are one payment", paymentsOf(cusOf("plain")).length === 1 && r.every(x => x.status === 200 || unsure(x)) && r.some(x => x.status === 200), [r, paymentsOf(cusOf("plain"))]);
    }),
    one("slow", async s => {
      const [a, b] = await Promise.all([press(s), wait(1000).then(() => press(s))]);
      ok("§14 control: Stripe taking five seconds changes nothing", a.status === 200 && a.message === "Thank you.", a);
      ok("§14 a second press while the first is being paid is not called a refusal, and pays nothing", (b.status === 200 || unsure(b)) && paymentsOf(cusOf("slow")).length === 1, [b, paymentsOf(cusOf("slow"))]);
    }),
    one("late", async s => { const r = await press(s); ok("§14 a payment that takes twelve seconds is thanked, not doubted", r.status === 200 && r.message === "Thank you." && paymentsOf(cusOf("late")).length === 1, [r, paymentsOf(cusOf("late"))]); }),
    (async () => {
      await saved("again"); const t = await link("again"), go = () => api("POST", `/express/${O.slug}/open`, null, { token: t });
      await go(); const b = (await go()).body;
      ok("§14 a link opened before says a gift may have gone through, and who to ask", b.error === "invalid_link" && /^This link was already opened\. If you pressed Give then, your gift may have gone through, so please check before you give again\. To find out, contact/.test(b.message), b);
      const c = (await api("POST", `/express/${O.slug}/open`, null, { token: "nobody" })).body;
      ok("§14 control: a link that never was says what it always said", c.message === "That link has expired or was already used. Ask for a fresh one.", c);
    })(),
    one("silent", async s => { const r = await press(s); ok("§14 a silent Stripe is answered in under half a minute, and not as a refusal", unsure(r) && r.took < 30000, r); }),
    one("half", async s => { const r = await press(s); ok("§14 so is an answer that stops half way", unsure(r) && r.took < 30000, r); }),
    one("declined", async s => {
      const a = await press(s), b = await press(s, { again: true });
      ok("§14 a declined card still says so, and says it again", [a, b].every(r => r.status === 400 && r.error === "charge_failed" && /did not go through/.test(r.message)) && !paymentsOf(cusOf("declined")).length, [a, b]);
    }),
    one("gone", async s => {
      const a = await press(s), b = await press(s, { again: true });
      ok("§14 a saved card that is gone is a refusal on the first ask", a.error === "charge_failed", a);
      ok("§14 and settles nothing once an answer was missed", unsure(b), b);
    }),
    one("bank", async s => { const r = await press(s); ok("§14 a bank that wants to confirm sends her to the usual form", r.status === 409 && r.error === "needs_card", r); }),
  ]);
  ok("§14 every ask carried a key", asked.length > 0 && asked.every(a => /^one-tap:[0-9a-f]{64}$/.test(a.key || "")), asked.filter(a => !/^one-tap:/.test(a.key || "")));
  // Whether receipts really go out is the giving page's own answer (receiptsEmailed), handed in here.
  const says = (receiptsEmailed, org) => require("../../server/give/oneTap").noAnswer({ query: async () => [org], coverFeePayload: async () => ({ receiptsEmailed }) }, "org_x");
  const on = await says(true, { name: "Give3 Harbor Trust" }), off = await says(false, { name: "Give3 Harbor Trust", give_contact: "hello@give3.test" });
  ok("§14 when receipts go out she is told hers will say", UNSURE.test(on) && /If it did, your receipt arrives by email within a few minutes\.$/.test(on), on);
  ok("§14 when they don't, she is given the address the organization published", UNSURE.test(off) && /To find out, write to Give3 Harbor Trust at hello@give3\.test\.$/.test(off), off);
}

// The page itself, on a phone. `shots` is a folder for pictures, when somebody wants them.
async function page(browser, app, shots = process.env.ONE_TAP_SHOTS) {
  console.log("\n— §14 · the one-tap page, on a phone —");
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", deviceScaleFactor: 2 }), pg = await ctx.newPage();
  const shot = n => (shots ? pg.screenshot({ path: `${shots}/${n}.png`, fullPage: true }) : null);
  const go = async how => { await saved(how); await pg.goto(`${app}/give/${O.slug}?express=${await link(how)}`); await pg.waitForSelector(".express-give", { timeout: 20000 }); };
  const now = () => pg.evaluate(() => { const c = document.querySelector(".express-card"), b = c.querySelector(".express-give");
    return { text: c.innerText, button: b && b.innerText, open: [...c.querySelectorAll(".express-amt")].filter(x => !x.disabled).length, usual: !!c.querySelector(".express-usual, .express-other") }; });
  const pressed = async () => { await pg.click(".express-give"); await pg.waitForFunction(() => { const b = document.querySelector(".express-give"); return !b || !/One moment/.test(b.innerText); }, null, { timeout: 40000 }); return now(); };

  await go("lostpage"); await shot("1 before");
  const a = await pressed(); await shot("2 no answer");
  ok("§14 page: no answer says so, offers Check again and nothing else, and holds the amount", /may or may not have gone through/.test(a.text) && a.button === "Check again" && a.open === 0 && !a.usual, a);
  const b = await pressed(); await shot("3 thank you");
  ok("§14 page: Check again finds the payment and thanks her", /Thank you/.test(b.text) && paymentsOf(cusOf("lostpage")).length === 1, [b, paymentsOf(cusOf("lostpage"))]);

  await go("line");
  await pg.route("**/express/*/charge", async r => { await r.fetch(); await r.abort(); }, { times: 1 });   // paid, and her own line drops
  const c = await pressed();
  ok("§14 page: her own line dropping never reads as nothing charged", /may or may not have gone through/.test(c.text) && !/Nothing has been charged/.test(c.text) && c.button === "Check again" && c.open === 0, c);
  await pg.route("**/express/*/charge", r => r.fulfill({ status: 429, json: { error: "rate_limited", message: "Please try again in a minute." } }), { times: 1 });
  const d = await pressed();
  ok("§14 page: a check that is turned away keeps what she was told", /may or may not have gone through/.test(d.text) && d.button === "Check again", d);
  await pg.route("**/express/*/charge", r => r.fulfill({ status: 401, json: { error: "expired", message: "That one-tap window has closed. Ask for a fresh link." } }), { times: 1 });
  const e = await pressed(); await shot("4 can no longer check");
  ok("§14 page: once the page can't check any more, it offers nothing to press", /may or may not have gone through/.test(e.text) && !e.button && !e.usual, e);

  await go("declined");
  const f = await pressed(); await shot("5 declined");
  ok("§14 page: a declined card says so and leads to the usual form", /did not go through/.test(f.text) && !f.button && f.usual, f);

  // The tab is left while nobody knows. Each in a tab of its own, side by side.
  const tab = async (f) => { const cx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" }), p = await cx.newPage(); try { await f(p, cx); } finally { await cx.close(); } };
  const start = async (p, how) => { await saved(how); const url = `${app}/give/${O.slug}?express=${await link(how)}`; await p.goto(url); await p.waitForSelector(".express-give", { timeout: 20000 }); return url; };
  const settled = p => p.waitForFunction(() => { const c = document.querySelector(".express-card"), b = c && c.querySelector(".express-give"); return c && !(b && /One moment/.test(b.innerText)); }, null, { timeout: 45000 });
  const look = p => p.evaluate(() => { const c = document.querySelector(".express-card"), b = c && c.querySelector(".express-give"); return { text: c ? c.innerText : "no one-tap card: " + document.body.innerText.slice(0, 120), button: b && b.innerText, held: c && [...c.querySelectorAll(".express-amt")].filter(x => x.getAttribute("aria-pressed") === "true").map(x => x.innerText).join() }; });
  const back = async p => { await p.waitForFunction(() => document.querySelector(".express-card") || document.querySelector("form, input, .hosted"), null, { timeout: 20000 }); await p.waitForTimeout(500); return look(p); };
  const give = async p => { await p.click(".express-give"); };
  const stillUnsure = r => /may or may not have gone through/.test(r.text) && r.button === "Check again";
  await Promise.all([
    tab(async p => {
      await start(p, "latetab"); const picked = await p.evaluate(() => { const b = [...document.querySelectorAll(".express-amt")].pop(); b.click(); return { cents: +b.dataset.cents, text: b.innerText }; });
      await give(p); await p.waitForTimeout(1500); await p.reload(); const r = await back(p);
      ok("§14 page: a refresh while it waits brings the gift back, with its amount, and Check again", stillUnsure(r) && r.held === picked.text, [r, picked]);
      await p.waitForTimeout(12000); await give(p); await settled(p); const t = await look(p), paid = paymentsOf(cusOf("latetab"));
      ok("§14 page: and Check again finds that one payment", /Thank you/.test(t.text) && paid.length === 1 && paid[0].cents === picked.cents, [t, paid]);
      await p.reload(); const n = await back(p);
      ok("§14 page: once it is thanked nothing is kept, and the page opens as usual", /^no one-tap card/.test(n.text), n);
    }),
    tab(async (p, cx) => {
      const url = await start(p, "losttab"); await give(p); await settled(p); await p.reload(); const r = await back(p);
      ok("§14 page: a refresh after the sentence keeps the sentence and Check again", stillUnsure(r), r);
      await p.goto("about:blank"); await p.goBack(); const b = await back(p);
      ok("§14 page: so does going away and pressing Back", stillUnsure(b), b);
      await p.goto(url); const u = await back(p);
      ok("§14 page: so does the emailed link pressed again in that tab", stillUnsure(u), u);
      const p2 = await cx.newPage(); await p2.goto(url); const o = await back(p2);
      ok("§14 page: in another tab the link says the gift may have gone through", /already opened/.test(o.text) && /may have gone through/.test(o.text), o);
      await p.evaluate(() => { const k = Object.keys(sessionStorage).find(x => /^steward_one_tap/.test(x)), v = JSON.parse(sessionStorage[k]); v.openedAt -= 21 * 60000; sessionStorage[k] = JSON.stringify(v); });
      await p.reload(); const l = await back(p);
      ok("§14 page: past its twenty minutes it keeps the sentence and offers nothing to press", /may or may not have gone through/.test(l.text) && !l.button, l);
      await p.evaluate(() => { const k = Object.keys(sessionStorage).find(x => /^steward_one_tap/.test(x)), v = JSON.parse(sessionStorage[k]); v.askedAt -= 25 * 3600000; sessionStorage[k] = JSON.stringify(v); });
      await p.reload(); const d = await back(p);
      ok("§14 page: a day later the page opens as usual", /^no one-tap card/.test(d.text) && paymentsOf(cusOf("losttab")).length === 1, [d, paymentsOf(cusOf("losttab"))]);
    }),
    tab(async p => {
      await start(p, "declinedtab"); await give(p); await settled(p); await p.reload(); const r = await back(p);
      ok("§14 page: a refusal is not kept: a refresh opens the usual form", /^no one-tap card/.test(r.text), r);
    }),
    tab(async p => {
      await start(p, "dead"); await p.route("**/express/*/charge", () => {}, { times: 1 }); const at = performance.now();
      await give(p); await settled(p); const r = await look(p), took = Math.round((performance.now() - at) / 1000);
      ok("§14 page: a line that goes dead is given up on in 35 seconds, with the same sentence", stillUnsure(r) && took >= 30 && took <= 42, [r, took]);
    }),
  ]);
  await ctx.close();
}
module.exports = { stripe, server, page };
