// tests/members3-embed.test.js — MEMBERS-3. THE ONE GUARD THIS BUILD EARNED (money and another org's data).
//
// An org's membership levels can be framed on ANY website with one line, so the page behind that
// line is the most public read Steward has. Three things must hold, each checked at the server,
// never trusted to the page:
//
//   1. The embed read for org A lists A's for-sale, on-show levels and nothing else: never a hidden
//      one, never a retired one, never org B's. `?level=` (the line's data-level) narrows it to ONE
//      level of A's, and an id that is B's, hidden or retired is a 404.
//   2. A Join posted through A's page with B's level id is refused, and Stripe is never asked.
//   3. A tampered amount still charges exactly the level's price (what reaches Stripe is read off the
//      request the mock received, the only honest place to check a price).
//   4. FIX-322 (tests/lib/embedPays.js): a gift made inside another website reaches the payment page.
// And the welcome's read after Stripe (`/give/:org/membership-confirmation`) finds a membership only
// through a session on the org's OWN Stripe account, and says nothing about the person.
//
// HOW IT GOES RED. Take `org_id=?` out of the membership listing in server/org/publicPages.js, or
// `hidden IS NOT TRUE` out of it, or `AND org_id=?` out of /donate's level read (server/give/checkout.js):
// each turns assertions below red (verified by planting each; the PR says which went red).
//
// Runs against the scratch server + scratch Postgres, with the Stripe mock on STRIPE_MOCK_PORT.
"use strict";
const http = require("http");
const { BASE, ok, summary, q, closeDb, STRIPE_MOCK_PORT } = require("./helpers");

const A = "org_m3a", B = "org_m3b", ACCT_A = "acct_m3a", SLUG_A = "m3-guild-a", SLUG_B = "m3-guild-b";
const L = { a1: "mbl_m3a_friend", a2: "mbl_m3a_patron", ah: "mbl_m3a_hidden", ar: "mbl_m3a_retired", b1: "mbl_m3b_friend" };

const seen = [];        // every checkout the mock was asked to create
let payPage = "https://checkout.stripe.test/";   // FIX-322: §6 points it at a page that refuses frames, as Stripe's does
const sessions = {};    // id -> what GET /v1/checkout/sessions/:id answers
function startStripeMock(port = STRIPE_MOCK_PORT) {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      let b = ""; req.on("data", c => (b += c));
      req.on("end", () => {
        res.setHeader("Content-Type", "application/json");
        const acct = req.headers["stripe-account"] || "";
        if (/^\/v1\/checkout\/sessions\/?$/.test(req.url.split("?")[0]) && req.method === "POST") {
          const p = new URLSearchParams(b);
          const id = "cs_test_m3_" + Math.random().toString(36).slice(2, 10);
          seen.push({ id, acct, unitAmount: Number(p.get("line_items[0][price_data][unit_amount]")),
                      successUrl: p.get("success_url") || "", level: p.get("metadata[membership_level_id]") || "" });
          res.end(JSON.stringify({ id, object: "checkout.session", url: payPage + id }));
          return;
        }
        const m = req.url.match(/^\/v1\/checkout\/sessions\/([^/?]+)/);
        if (m && req.method === "GET") {
          const s = sessions[m[1]];
          // A session lives on ONE connected account; asked from another, Stripe says it does not exist.
          if (!s || s.acct !== acct) { res.statusCode = 404; res.end(JSON.stringify({ error: { type: "invalid_request_error", message: "No such checkout.session" } })); return; }
          res.end(JSON.stringify({ id: m[1], object: "checkout.session", ...s.body }));
          return;
        }
        res.end(JSON.stringify({ ok: true }));
      });
    });
    srv.on("error", () => resolve(null));
    srv.listen(port, () => resolve(srv));
  });
}

async function reset() {
  for (const org of [A, B]) {
    for (const t of ["event_seat_holds", "event_attendees", "interactions", "person_signals", "memberships", "membership_levels", "recurring_subscriptions", "event_levels", "events", "giving_pages", "receipts", "fin_audit_log", "fin_transactions", "gifts", "gift_starts", "donors", "users"])
      await q(`DELETE FROM ${t} WHERE org_id=$1`, [org]).catch(() => {});
    await q(`DELETE FROM orgs WHERE id=$1`, [org]).catch(() => {});
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,stripe_account_id,stripe_connected)
           VALUES ($1,'Guild A (made up)',$2,1,'active','team',$3,true)`, [A, SLUG_A, ACCT_A]);
  // B has levels but no Stripe: its page must say so rather than draw a Join that fails.
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,stripe_connected)
           VALUES ($1,'Guild B (made up)',$2,1,'active','team',false)`, [B, SLUG_B]);
  const lvl = (id, org, name, price, extra = {}) => q(
    `INSERT INTO membership_levels (id,org_id,name,price,fmv,term,hidden,active,position,created_by,created_by_name)
     VALUES ($1,$2,$3,$4,0,$5,$6,$7,$8,'system:test','members3 suite')`,
    [id, org, name, price, extra.term || "12_months", !!extra.hidden, extra.active !== false, extra.pos || 1]);
  await lvl(L.a1, A, "Friend", 60, { pos: 1 });
  await lvl(L.a2, A, "Patron", 15, { pos: 2, term: "1_month" });
  await lvl(L.ah, A, "Hidden circle", 500, { hidden: true, pos: 3 });
  await lvl(L.ar, A, "Old level", 25, { active: false, pos: 4 });
  await lvl(L.b1, B, "Friend of B", 40);
}

const get = async path => { const r = await fetch(BASE + path); let b = null; try { b = await r.json(); } catch {} return { status: r.status, body: b }; };
const join = async (slug, body) => {
  const r = await fetch(`${BASE}/donate/${slug}`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ firstName: "Ada", lastName: "Testwell", email: "ada.m3@test.local", ...body }) });
  let b = null; try { b = await r.json(); } catch {} return { status: r.status, body: b };
};

(async () => {
  const mock = await startStripeMock();
  ok("the Stripe mock is listening (the price checks below read what reached it)", !!mock, STRIPE_MOCK_PORT);
  await reset();

  // ── 1. The embed read: A's for-sale, on-show levels and nothing else ─────────────────────────
  console.log("\n§1 the embed read");
  const page = await get(`/org/${SLUG_A}/memberships/public`);
  const ids = (page.body?.levels || []).map(l => l.id).sort();
  ok("A's page lists exactly A's two for-sale, on-show levels", JSON.stringify(ids) === JSON.stringify([L.a1, L.a2].sort()), ids);
  ok("never the hidden level", !ids.includes(L.ah));
  ok("never the retired level", !ids.includes(L.ar));
  ok("never org B's level", !ids.includes(L.b1));
  ok("A can take a payment, so Join is open", page.body?.join?.open === true, page.body?.join);
  const one = await get(`/org/${SLUG_A}/memberships/public?level=${L.a1}`);
  ok("data-level narrows A's page to that one level", one.status === 200 && (one.body?.levels || []).map(l => l.id).join() === L.a1, one.body?.levels);
  for (const [why, id] of [["org B's level id", L.b1], ["A's hidden level id", L.ah], ["A's retired level id", L.ar], ["an id nobody has", "mbl_nope"]]) {
    const r = await get(`/org/${SLUG_A}/memberships/public?level=${id}`);
    ok(`A's page refuses ${why} (404 from the server)`, r.status === 404 && !(r.body && r.body.levels), r.status);
  }
  const pageB = await get(`/org/${SLUG_B}/memberships/public`);
  ok("B's page lists only B's level", (pageB.body?.levels || []).map(l => l.id).join() === L.b1, pageB.body?.levels);
  ok("B has no Stripe: Join is closed and one sentence says why", pageB.body?.join?.open === false && /payments/.test(pageB.body?.join?.sentence || ""), pageB.body?.join);
  ok("the public level shape carries nothing about who holds it", page.body && !JSON.stringify(page.body).includes("counts"));

  // ── 2. Another org's level through A's page is refused, and Stripe is never asked ────────────
  console.log("\n§2 another org's level through A's page");
  const before = seen.length;
  const cross = await join(SLUG_A, { membershipLevelId: L.b1, amount: "40" });
  ok("a Join with B's level id through A's /donate is refused", cross.status === 400, cross);
  ok("…and no checkout was created for it", seen.length === before, seen.slice(before));
  const retired = await join(SLUG_A, { membershipLevelId: L.ar, amount: "25" });
  ok("a Join on A's retired level is refused", retired.status === 400 && seen.length === before, retired);

  // ── 3. A tampered amount still charges the level's price ──────────────────────────────────────
  console.log("\n§3 the price is the level's");
  const t = await join(SLUG_A, { membershipLevelId: L.a1, amount: "1", coverFees: true, backTo: "https://guild-a.example/join?x=1#frag" });
  const s1 = seen[seen.length - 1] || {};
  ok("the tampered Join is accepted and goes to Stripe", t.status === 200 && /checkout\.stripe\.test/.test(t.body?.url || ""), t);
  ok("Stripe is asked for exactly the level's $60.00 (6000 cents), not $1 and no fee gross-up", s1.unitAmount === 6000, s1.unitAmount);
  ok("on A's own connected account", s1.acct === ACCT_A, s1.acct);
  ok("the welcome finds its membership: the session id rides the return address", /joined=1/.test(s1.successUrl) && s1.successUrl.includes("s={CHECKOUT_SESSION_ID}"), s1.successUrl);
  ok("and the page it was framed on, without its fragment", s1.successUrl.includes("back=" + encodeURIComponent("https://guild-a.example/join?x=1")), s1.successUrl);
  await join(SLUG_A, { membershipLevelId: L.a2, amount: "999", backTo: "javascript:alert(1)" });
  const s2 = seen[seen.length - 1] || {};
  ok("a monthly level is charged its own $15.00", s2.unitAmount === 1500, s2.unitAmount);
  ok("a back address that is not a web page is dropped", !/back=/.test(s2.successUrl), s2.successUrl);
  const hidden = await join(SLUG_A, { membershipLevelId: L.ah, amount: "1" });
  ok("a hidden level is still sold by its own link, at its own price (PARITY-2)", hidden.status === 200 && (seen[seen.length - 1] || {}).unitAmount === 50000, seen[seen.length - 1]);

  // ── 4. The welcome's read: the org's own session, nothing about the person ────────────────────
  console.log("\n§4 the welcome after Stripe");
  await q(`INSERT INTO donors (id,org_id,name,email,stage,status,tags,created_by,created_by_name)
           VALUES ('d_m3a',$1,'Ada Testwell','ada.m3@test.local','prospect','active','[]','system:test','members3 suite')`, [A]);
  await q(`INSERT INTO memberships (id,org_id,donor_id,level_id,status,joined_on,starts_on,expires_on,source,created_by,created_by_name)
           VALUES ('mb_m3a',$1,'d_m3a',$2,'active',CURRENT_DATE::text,CURRENT_DATE::text,(CURRENT_DATE + 364)::text,'online','system:test','members3 suite')`, [A, L.a1]);
  // The session's own stamp, read off the database's clock: the membership row above was written by NOW().
  const created = Number((await q(`SELECT EXTRACT(EPOCH FROM NOW())::bigint - 30 AS t`))[0].t);
  // FIX-271: the membership is the one this checkout's own payment bought, so the session names its payment, as Stripe's does.
  sessions[s1.id] = { acct: ACCT_A, body: { mode: "payment", created, amount_total: 6000, payment_intent: { id: "pi_m3a" }, customer_details: { email: "ada.m3@test.local" }, metadata: { membership_level_id: L.a1 } } };
  // FIX-90 item 3 (fleet, 24 Dec): the welcome said the level and the dates, and no amount, no number to quote and nothing on
  // renewing. The first look can come before the payment's gift is written: Stripe's total is said, the reference is not yet.
  const early = (await get(`/give/${SLUG_A}/membership-confirmation?s=${s1.id}`)).body || {};
  ok("FIX-90: before the gift is written it has no reference to quote, and says it won't renew", early.reference === null && early.autoRenews === false && early.nextCharge === null, early);
  ok("FIX-90: …and says what Stripe charged", early.amountWords === "$60.00", early);
  ok("FIX-271: …and is still on its way, though this person holds a membership at the level", early.landed === false && early.expiresOn === null, early);
  await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,amount,interval,status,stripe_subscription_id,current_period_end) VALUES ('rs_m3a',$1,'d_m3a',60,'year','active','sub_m3a','2027-12-24T03:30:00Z')`, [A]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,recurring_subscription_id,stripe_payment_id,created_by,created_by_name) VALUES ('g_m3a',$1,'d_m3a',60,'2026-12-24','membership','rs_m3a','pi_m3a','system:test','members3 suite')`, [A]);
  await q(`UPDATE memberships SET gift_id='g_m3a' WHERE id='mb_m3a'`);
  const c = await get(`/give/${SLUG_A}/membership-confirmation?s=${s1.id}`);
  ok("the welcome reads the membership the session bought", c.status === 200 && c.body?.landed === true && c.body?.levelName === "Friend" && !!c.body?.expiresOn, c.body);
  ok("and says nothing about the person (no email, no name)", c.body && !/ada|testwell/i.test(JSON.stringify(c.body)), c.body);
  const paid = (await get(`/give/${SLUG_A}/membership-confirmation?s=${s1.id}`)).body || {};
  const { giftRef } = require("../server/give/confirmation");
  ok("FIX-90: once it is, the amount and the gift's own reference, the one its confirmation would show", paid.amountWords === "$60.00" && paid.reference === giftRef("g_m3a") && paid.referenceKind === "gift", paid);
  // A repeating checkout has no payment of its own: its first invoice names it (docs.stripe.com/api/invoice-payment/object).
  sessions.cs_test_m3_renews = { acct: ACCT_A, body: { ...sessions[s1.id].body, mode: "subscription", payment_intent: null, subscription: "sub_m3a",
    invoice: { id: "in_m3a", object: "invoice", payments: { object: "list", data: [{ object: "invoice_payment", is_default: true, status: "paid", payment: { type: "payment_intent", payment_intent: "pi_m3a" } }] } } } };
  const renews = (await get(`/give/${SLUG_A}/membership-confirmation?s=cs_test_m3_renews`)).body || {};
  // 03:30 UTC on the 24th is the evening of the 23rd where the org is.
  ok("FIX-90: one that renews names the day it is next charged, in the org's day", renews.autoRenews === true && renews.nextCharge === "2027-12-23", renews);
  const GSW = await import("../shared/paidFactRows.js");
  const facts = GSW.membershipFactRows(renews).map(r => r.key).join();
  ok("FIX-90: the page draws them with the giving confirmation's own rows, and asks again until the reference is there",
    facts === "amount,receipt,next" && !GSW.referenceReady(early) && GSW.referenceReady(paid) && !GSW.referenceReady(paid, true) && GSW.referenceReady({ ...paid, referenceKind: "receipt" }, true), facts);
  ok("FIX-90: still nothing about the person", !/ada|testwell|d_m3a/i.test(JSON.stringify([early, paid, renews])), paid);

  // FIX-271 item 1: the same level bought twice, and a third time Steward hasn't been told about. Red on main: all three
  // pages showed the first purchase's reference and dates.
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,stripe_payment_id,created_by,created_by_name) VALUES ('g_m3twice',$1,'d_m3a',60,'2026-12-25','membership','pi_m3twice','system:test','members3 suite')`, [A]);
  await q(`INSERT INTO memberships (id,org_id,donor_id,level_id,status,joined_on,starts_on,expires_on,gift_id,source,created_by,created_by_name)
           VALUES ('mb_m3twice',$1,'d_m3a',$2,'renewed',CURRENT_DATE::text,(CURRENT_DATE + 365)::text,(CURRENT_DATE + 729)::text,'g_m3twice','online','system:test','members3 suite')`, [A, L.a1]);
  for (const n of ["twice", "third"]) sessions["cs_test_m3_" + n] = { acct: ACCT_A, body: { ...sessions[s1.id].body, payment_intent: { id: "pi_m3" + n } } };
  const [second, third, firstAgain] = await Promise.all(["cs_test_m3_twice", "cs_test_m3_third", s1.id].map(async s => (await get(`/give/${SLUG_A}/membership-confirmation?s=${s}`)).body || {}));
  const [due] = await q(`SELECT (CURRENT_DATE + 365)::text AS a, (CURRENT_DATE + 729)::text AS b`);
  ok("FIX-271: the second purchase of a level shows its own reference and the later dates", second.landed === true && second.reference === giftRef("g_m3twice") && second.startsOn === due.a && second.expiresOn === due.b, second);
  ok("FIX-271: …the first one's page still shows the first", firstAgain.reference === giftRef("g_m3a") && firstAgain.expiresOn === paid.expiresOn, firstAgain);
  ok("FIX-271: …and a purchase Steward hasn't been told about is on its way, with no reference and no dates", third.landed === false && third.reference === null && third.startsOn === null && third.expiresOn === null && third.amountWords === "$60.00", third);
  const viaB = await get(`/give/${SLUG_B}/membership-confirmation?s=${s1.id}`);
  ok("A's session asked through B's address finds nothing", viaB.status === 404, viaB);
  sessions.cs_test_m3_foreign = { acct: "acct_someone_else", body: { mode: "payment", created, customer_details: { email: "ada.m3@test.local" }, metadata: { membership_level_id: L.a1 } } };
  const foreign = await get(`/give/${SLUG_A}/membership-confirmation?s=cs_test_m3_foreign`);
  ok("a session on another Stripe account finds nothing through A", foreign.status === 404, foreign);
  sessions.cs_test_m3_blevel = { acct: ACCT_A, body: { mode: "payment", created, customer_details: { email: "ada.m3@test.local" }, metadata: { membership_level_id: L.b1 } } };
  const blevel = await get(`/give/${SLUG_A}/membership-confirmation?s=cs_test_m3_blevel`);
  ok("a session naming B's level finds nothing through A", blevel.status === 404, blevel);

  // ── 5. The fleet's host page exists only on staging ───────────────────────────────────────────
  const demo = await fetch(BASE + "/embed-demo.html");
  ok("/embed-demo.html is a 404 anywhere but staging", demo.status === 404, demo.status);

  // ── 6, 7. FIX-322: a gift made inside another website reaches the payment page ─────────────────
  await require("./lib/embedPays").embedPays({ org: A, slug: SLUG_A, levelId: L.a1, seen, payAt: u => { payPage = u; } });

  await reset();
  for (const org of [A, B]) {
    await q(`DELETE FROM membership_levels WHERE org_id=$1`, [org]).catch(() => {});
    await q(`DELETE FROM orgs WHERE id=$1`, [org]).catch(() => {});
  }
  if (mock) mock.close();
  await closeDb();
  summary();
})().catch(async e => { console.error(e); await closeDb().catch(() => {}); process.exit(1); });
