// MONEY-3 item 1 · A DECLINED GIFT IS RECORDED, AND NO TOTAL MOVES.
//
// Fleet (8 to 9 Dec): "A monthly $10 gift attempted with the declined test card produced Stripe's 'Your card was
// declined' and Steward recorded no donor, no gift, no failed plan, no task, no notification, and no audit row."
//
// The events are the shapes Stripe test mode sent staging for that click (9 Dec): a monthly decline is ONE
// payment_intent.payment_failed with EMPTY metadata and no invoice; its Checkout session (found by the PI) carries
// the form's metadata. Asserts: the person (found or created), the attempt marked declined, a failed plan for a
// monthly gift, one task "Their card was declined on <date>. Reach out?", one timeline line, one audit row with a
// `system:` actor, nothing doubled on redelivery, no mail to the donor, and no total moving. Then the off-paths:
// a one-time decline for a person on file, a renewal's failed PI (not a checkout: dunning owns it), a later success
// on the same checkout closing the task, and a staff Cancel on the never-started plan refused in a sentence.
//
// Plant: drop the recordDeclinedAttempt call in routes/webhooks.js and every "recorded" check goes red.
"use strict";
const http = require("http");
const bcrypt = require("bcryptjs");
const Stripe = require("stripe");
const { BASE, ok, summary, api, q, closeDb, SINK_PORT, STRIPE_MOCK_PORT } = require("./helpers");
const { testNow, civilDay } = require("./clock");

const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
const stripeLib = new Stripe("sk_test_dummy");
const ORG = "org_m3dec", ACCT = "acct_m3dec", PW = "declined-gift-1234";
const NEW_EMAIL = "nadia.voss@declined.test", ON_FILE_EMAIL = "otto.brand@declined.test";

// The Checkout sessions Stripe would return for a PaymentIntent (GET /v1/checkout/sessions?payment_intent=…).
const SESSIONS = {
  pi_m3_month: { id: "cs_m3_month", object: "checkout.session", mode: "subscription", customer_email: NEW_EMAIL,
    metadata: { org_id: ORG, donor_email: NEW_EMAIL, donor_name: "Nadia Voss", frequency: "monthly", giving_page_id: "" } },
  pi_m3_once: { id: "cs_m3_once", object: "checkout.session", mode: "payment", customer_email: ON_FILE_EMAIL,
    metadata: { org_id: ORG, donor_email: ON_FILE_EMAIL, donor_name: "Otto Brand", frequency: "one-time" } },
};
let mail = [];
function serve(port, handler) {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => { let b = ""; req.on("data", c => b += c); req.on("end", () => handler(req, res, b)); });
    srv.on("error", () => resolve(null));
    srv.listen(port, () => resolve(srv));
  });
}
const stripeMock = () => serve(STRIPE_MOCK_PORT, (req, res) => {
  res.setHeader("Content-Type", "application/json");
  const u = new URL(req.url, "http://x");
  if (req.method === "GET" && u.pathname === "/v1/checkout/sessions") {
    const s = SESSIONS[u.searchParams.get("payment_intent")];
    return res.end(JSON.stringify({ object: "list", data: s ? [s] : [], has_more: false }));
  }
  res.end(JSON.stringify({ ok: true }));
});
const sink = () => serve(SINK_PORT, (req, res, b) => { try { mail.push(JSON.parse(b)); } catch {} res.setHeader("Content-Type", "application/json"); res.end('{"id":"sunk"}'); });

async function fire(evt) {
  const payload = JSON.stringify(evt);
  const header = stripeLib.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  const r = await fetch(BASE + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": header }, body: payload });
  return r.status;
}
const settle = (ms = 400) => new Promise(r => setTimeout(r, ms));
const failedEvt = (id, pi, extra = {}) => ({ id, type: "payment_intent.payment_failed", account: ACCT, data: { object: {
  id: pi, object: "payment_intent", amount: 1000, customer: "cus_" + pi, metadata: {}, status: "requires_payment_method", created: Math.floor(testNow() / 1000),
  description: "Subscription creation",
  last_payment_error: { code: "card_declined", decline_code: "generic_decline", message: "Your card was declined.",
    payment_method: { billing_details: { email: null, name: null } } }, ...extra } } });

// The server's `?` SQL, for the shared/numbers readers, on the suite's pg pool.
const qq = (sql, params) => { let i = 0; return q(sql.replace(/\?/g, () => `$${++i}`), params); };
async function totals() {
  const RP = require("../shared/numbers/recurringPlans");
  const [g] = await q(`SELECT COUNT(*)::int n, COALESCE(SUM(amount),0)::numeric s FROM gifts WHERE org_id=$1`, [ORG]);
  const [d] = await q(`SELECT COALESCE(SUM(total_giving),0)::numeric t, COALESCE(SUM(gift_count),0)::int c FROM donors WHERE org_id=$1`, [ORG]);
  const today = civilDay();
  const h = await RP.recurringHeadline(qq, ORG, today);
  return { gifts: g.n, giftSum: String(g.s), donorTotal: String(d.t), donorCount: d.c, plans: h.plans, monthlyCents: h.monthlyCents };
}

(async () => {
  const mock = await stripeMock(), mailSink = await sink();
  const [{ run0 }] = await q("SELECT NOW() AS run0");   // audit rows are append-only: count only this run's
  // A rerun clears the last run's fixture: every table that references orgs, in passes (they reference each other).
  const refs = (await q(`SELECT DISTINCT conrelid::regclass::text AS t FROM pg_constraint WHERE contype='f' AND confrelid='orgs'::regclass`)).map(r => r.t);
  for (let pass = 0; pass < 4; pass++) {
    for (const t of ["recurring_subscriptions", "gift_starts", "erasure_records", ...refs])   // erasure_records (ERASE-3) has no key to orgs; d_m3_otto is erased each run
      await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true, () => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,stripe_account_id,emails_enabled)
           VALUES ($1,'Declined Gift Org','m3dec',1,'active','growth',$2,true)`, [ORG, ACCT]);
  await q("UPDATE orgs SET onboarded_at=NOW() WHERE id=$1", [ORG]);
  await q(`INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count,created_by,created_by_name)
           VALUES ('d_m3_otto',$1,'Otto Brand',$2,'active','steward',0,0,'system:test','Test fixture')`, [ORG, ON_FILE_EMAIL]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_m3dec',$1,'admin@declined.test',$2,'Dee Admin','admin')`, [ORG, bcrypt.hashSync(PW, 8)]);
  // The form's own start, written before Stripe was asked (SAFE-3), as the fleet's click left it.
  await q(`INSERT INTO gift_starts (id, org_id, checkout_session_id, amount, frequency, email, first_name, last_name, started_at, created_by, created_by_name)
           VALUES ('gs_m3_month',$1,'cs_m3_month',10,'monthly',$2,'Nadia','Voss',NOW(),'system:test','Test fixture')`, [ORG, NEW_EMAIL]);
  const before = await totals();

  // ── the fleet's click: $10 monthly, card declined ──
  const st = await fire(failedEvt("evt_m3_month_1", "pi_m3_month"));
  await settle();
  ok("the declined event is answered 200 (Stripe does not retry it)", st === 200, st);
  const donors = await q(`SELECT id, created_by FROM donors WHERE org_id=$1 AND email ILIKE $2 AND deleted_at IS NULL`, [ORG, NEW_EMAIL]);
  ok("recorded: the person is created, once, through the one person record, by a system actor",
    donors.length === 1 && donors[0].created_by === "system:stripe-webhook", donors);
  const pid = donors[0] && donors[0].id;
  const [gs] = await q(`SELECT * FROM gift_starts WHERE org_id=$1 AND id='gs_m3_month'`, [ORG]);
  ok("recorded: the attempt (the form's own start) is marked declined, with the reason, for this person",
    gs && gs.declined_at && gs.decline_count === 1 && gs.payment_intent_id === "pi_m3_month" && gs.donor_id === pid && /declined/.test(gs.decline_reason || ""), gs);
  const plans = await q(`SELECT * FROM recurring_subscriptions WHERE org_id=$1 AND donor_id=$2`, [ORG, pid]);
  ok("recorded: a failed monthly plan (status incomplete, $10 a month), never a running one",
    plans.length === 1 && plans[0].status === "incomplete" && Number(plans[0].amount) === 10 && plans[0].interval === "month" && gs.declined_plan_id === plans[0].id, plans);
  const tasks = await q(`SELECT * FROM tasks WHERE org_id=$1 AND donor_id=$2`, [ORG, pid]);
  ok("recorded: ONE follow-up task, 'Their card was declined on <date>. Reach out?', carrying the start",
    tasks.length === 1 && /^Their card was declined on [A-Z][a-z]+ \d{1,2}, \d{4}\. Reach out\?$/.test(tasks[0].title) && tasks[0].gift_start_id === "gs_m3_month" && tasks[0].done === 0,
    tasks.map(t => t.title));
  const audit = await q(`SELECT * FROM fin_audit_log WHERE org_id=$1 AND action='declined' AND created_at >= $2`, [ORG, run0]);
  ok("recorded: ONE audit row, actor system:stripe-webhook, on the person, saying no gift was recorded",
    audit.length === 1 && audit[0].user_id === "system:stripe-webhook" && audit[0].entity_id === pid && /No gift was recorded/.test(audit[0].summary), audit.map(a => [a.user_id, a.summary]));
  const lines = await q(`SELECT note FROM interactions WHERE org_id=$1 AND donor_id=$2`, [ORG, pid]);
  ok("recorded: one timeline line on the person", lines.length === 1 && /declined/.test(lines[0].note), lines);
  const mid = await totals();
  ok("no total moves: gifts, sums, the person's totals and the running plans are unchanged",
    mid.gifts === before.gifts && mid.giftSum === before.giftSum && mid.donorTotal === before.donorTotal && mid.donorCount === before.donorCount
      && mid.plans === before.plans && mid.monthlyCents === before.monthlyCents, { before, mid });

  // ── redelivery and a second declined try on the same Checkout ──
  await fire(failedEvt("evt_m3_month_1", "pi_m3_month"));
  await fire(failedEvt("evt_m3_month_2", "pi_m3_month", { last_payment_error: { decline_code: "insufficient_funds", message: "Your card has insufficient funds." } }));
  await settle();
  const [gs2] = await q(`SELECT decline_count, decline_reason FROM gift_starts WHERE id='gs_m3_month'`);
  const again = await q(`SELECT (SELECT COUNT(*)::int FROM tasks WHERE org_id=$1 AND donor_id=$2) t,
                                (SELECT COUNT(*)::int FROM recurring_subscriptions WHERE org_id=$1 AND donor_id=$2) p,
                                (SELECT COUNT(*)::int FROM fin_audit_log WHERE org_id=$1 AND action='declined' AND created_at >= $4) a,
                                (SELECT COUNT(*)::int FROM donors WHERE org_id=$1 AND email ILIKE $3) d`, [ORG, pid, NEW_EMAIL, run0]);
  ok("a redelivered event changes nothing; a second declined try counts (2) without a second task, plan, row or person",
    gs2.decline_count === 2 && /not enough money/.test(gs2.decline_reason) && again[0].t === 1 && again[0].p === 1 && again[0].a === 1 && again[0].d === 1, { gs2, again: again[0] });

  // ── one-time decline for a person on file ──
  await fire(failedEvt("evt_m3_once", "pi_m3_once", { amount: 5000, metadata: { org_id: ORG, donor_email: ON_FILE_EMAIL, donor_name: "Otto Brand", frequency: "one-time" } }));
  await settle();
  const otto = await q(`SELECT (SELECT COUNT(*)::int FROM donors WHERE org_id=$1 AND email ILIKE $2) d,
                               (SELECT COUNT(*)::int FROM recurring_subscriptions WHERE org_id=$1 AND donor_id='d_m3_otto') p,
                               (SELECT COUNT(*)::int FROM tasks WHERE org_id=$1 AND donor_id='d_m3_otto' AND title LIKE 'Their card was declined%') t,
                               (SELECT COUNT(*)::int FROM gift_starts WHERE org_id=$1 AND payment_intent_id='pi_m3_once' AND donor_id='d_m3_otto' AND declined_at IS NOT NULL) s`, [ORG, ON_FILE_EMAIL]);
  ok("a one-time decline finds the person on file (no second record), opens a task and an attempt, and no plan",
    otto[0].d === 1 && otto[0].p === 0 && otto[0].t === 1 && otto[0].s === 1, otto[0]);

  // ── a renewal's failed PI belongs to no Checkout: dunning owns it, nothing here ──
  const startsBefore = (await q(`SELECT COUNT(*)::int n FROM gift_starts WHERE org_id=$1`, [ORG]))[0].n;
  await fire(failedEvt("evt_m3_renew", "pi_m3_renewal", { description: "Subscription update" }));
  await settle();
  const startsAfter = (await q(`SELECT COUNT(*)::int n FROM gift_starts WHERE org_id=$1`, [ORG]))[0].n;
  ok("a renewal's declined charge (no Checkout behind it) writes no attempt here", startsAfter === startsBefore, { startsBefore, startsAfter });

  // ── staff Cancel on the plan that never started: a sentence, no Stripe call, no mail ──
  const lg = await fetch(BASE + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "admin@declined.test", password: PW }) }).then(r => r.json());
  const cancel = await fetch(BASE + `/recurring/subs/${plans[0].id}/cancel`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + lg.token }, body: "{}" });
  const cj = await cancel.json().catch(() => ({}));
  ok("staff Cancel on a never-started plan is refused in a sentence (409), not sent to Stripe",
    cancel.status === 409 && cj.error === "never_started" && /never started/.test(cj.message || ""), { status: cancel.status, cj });
  const list = await fetch(BASE + "/recurring/roster", { headers: { Authorization: "Bearer " + lg.token } }).then(r => r.json()).catch(() => ({}));
  const row = ((list && list.subs) || []).find(s => s.id === plans[0].id);
  ok("the Recurring list shows the plan as declined, not Active", !!row && row.displayStatus === "declined", row && row.displayStatus);

  // ── the donor tries another card on the same Checkout, and it goes through ──
  await fire({ id: "evt_m3_once_ok", type: "payment_intent.succeeded", account: ACCT, data: { object: { id: "pi_m3_once", object: "payment_intent",
    amount_received: 5000, receipt_email: ON_FILE_EMAIL, metadata: { org_id: ORG, donor_email: ON_FILE_EMAIL, donor_name: "Otto Brand", frequency: "one-time" } } } });
  await settle(800);
  const [closed] = await q(`SELECT done, outcome FROM tasks WHERE org_id=$1 AND donor_id='d_m3_otto' AND title LIKE 'Their card was declined%'`, [ORG]);
  ok("a later success on the same checkout closes the declined task (They gave after all)", closed && closed.done === 1 && closed.outcome === "gave", closed);

  ok("Steward emailed nobody about a declined card", !mail.some(m => [].concat(m.to || []).some(t => /declined\.test$/.test(String(t)))), mail.map(m => [m.to, m.subject]));

  // SIGNALS-1: erased, the declined line names nobody: not the new one, nor one written before (those can't be rewritten)
  const [giver] = await q("SELECT name FROM donors WHERE org_id=$1 AND id='d_m3_otto'", [ORG]);
  const stored = await q("SELECT summary FROM fin_audit_log WHERE org_id=$1 AND action='declined' AND entity_id='d_m3_otto' AND created_at >= $2", [ORG, run0]);
  ok("the audit row is written without the giver's name", stored.length > 0 && !stored.some(r => r.summary.includes(giver.name)), stored);
  const oldId = await require("../middleware/auditTrail").insertAuditRow({ orgId: ORG, actorId: "system:stripe-webhook", actorName: "Stripe (online)", actorKind: "system", action: "declined",
    entityType: "donor", entityId: "d_m3_otto", changes: {}, summary: `A $50 gift from ${giver.name} was declined (the card was declined). No gift was recorded; a follow-up task was opened.`, recordCount: 1 });
  const admin = (await api("POST", "/auth/login", null, { email: "admin@declined.test", password: PW })).body.token;
  // the declined lines only: a thank-you task's audit row keeps its title, name and all (OPEN in docs/fleet/SIGNALS-1.md)
  const line = async () => JSON.stringify(((b => b.rows || b.entries || b)((await api("GET", "/audit/log?limit=200", admin)).body)).filter(r => r.action === "declined"));
  const named = (await line()).includes(giver.name);
  const er = await api("POST", "/donors/d_m3_otto/erase", admin, { confirm: "ERASE" });
  const after = await line();
  ok("erased: the audit list still says a card was declined, and neither line names them", named && er.status === 200 && after.includes(oldId) && after.includes("was declined (") && !after.includes(giver.name), [named, er.status, after.includes(oldId)]);

  // FIX-289: two payment pages of one try, a page Stripe can't name, a one-tap gift, and somebody erased meanwhile.
  if (mock) { mock.closeAllConnections(); await new Promise(r => mock.close(r)); }
  await require("./lib/fix289Checks").declinedPages({ org: ORG, slug: "m3dec", acct: ACCT, tok: admin });
  ok("FIX-289: nobody was emailed about any of it", !mail.some(m => [].concat(m.to || []).some(t => /f289d\.test$/.test(String(t)))), mail.map(m => m.to));

  if (mailSink) mailSink.close();
  await closeDb();
  summary();
})().catch(async e => { console.error(e); ok("suite ran", false, e.message); await closeDb().catch(() => {}); summary(); });
