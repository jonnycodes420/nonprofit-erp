// tests/fix113/asleep.js · FIX-203. AN ARCHIVED ORGANIZATION IS ASLEEP, AND RESTORE CATCHES UP BEFORE ANYTHING ELSE RUNS.
//
// Run by tests/fix113-late-payments.test.js in a process of its own, because it calls the background jobs themselves:
// server.js in-process, the ticks off, a mail sink, and stand-ins for PayPal, Mailchimp, QuickBooks and Xero that keep
// to what they are asked for. Made-up people; nothing leaves. One line of JSON per check goes to the parent.
//
// Every organization gets the same people, one for each thing that can pile up. They are told apart by `tag`:
//   live   never archived                     long   archived 120 days, then restored
//   short  archived three days                shut   archived 120 days, and PayPal refuses the sign-in
//   stop   archived 120 days, and the catch-up is cut off after each of its steps
//   news, slow    a journey for a group, one for a stage, and a recipe; slow: the catch-up ends long after Restore
//   xero, whole, till, held   the books by Xero, and QuickBooks in one deposit per payout
// HOW IT GOES RED: docs/history/FIX-203.md.
"use strict";
const http = require("http"), crypto = require("crypto");
const P = (name, d) => Number(process.env[name] || d);
const PORT = P("MATRIX_PORT", 5697), SINK = P("SINK_PORT", 5619), OUT = P("CALENDAR_MOCK_PORT", 5618), BOOKS = P("BOOKKEEPING_MOCK_PORT", 5632), XERO = P("XERO_MOCK_PORT", 5633);
const at = (port, path = "") => `http://localhost:${port}${path}`, KEY = process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789";
if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || "localhost")) process.env.DB_SSL = "disable";
Object.assign(process.env, { PORT: String(PORT), BASE: at(PORT), DATABASE_URL: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest",
  DISABLE_BACKGROUND_TICKS: "1", DISABLE_RATE_LIMIT: "1", SESSION_CACHE_TTL_MS: "0", LIVE_ORGS_TTL_MS: "0", TEST_MODE: "1", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: at(SINK),
  JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", DEMO_SMTP_FROM: process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev", STRIPE_SECRET_KEY: "sk_test_dummy", STRIPE_WEBHOOK_SECRET: "whsec_localtest",
  STRIPE_API_BASE: at(P("STRIPE_MOCK_PORT", 5603)), STEWARD_CREDENTIAL_KEY: KEY, PAYPAL_API_BASE: at(OUT, "/paypal"), MAILCHIMP_API_BASE: at(OUT, "/mailchimp"), INTUIT_API_BASE: at(BOOKS), XERO_API_BASE: at(XERO) });

const bcrypt = require("bcryptjs"), stripeLib = require("stripe");
const { login, api, q, closeDb, mailTypesOn, untilReady, waitFor } = require("../helpers");
const { testNow, dayOffset } = require("../clock"), { drainQueue } = require("../lib/drainQueue"), { assertSurfacesAgree } = require("../lib/surfacesAgree");
const Q = require("../lib/pretendQuickBooks").pretend();
const ok = (name, pass, detail) => process.stdout.write("\n@@" + JSON.stringify({ name, pass: !!pass, detail: pass ? undefined : detail }) + "\n");
const day = n => dayOffset(-n, testNow(), "UTC"), ts = n => new Date(testNow() - n * 864e5).toISOString(), by = "'system:test','test'", PW = "loadtest1234";
const MORNING = [7, 8, 9, 10, 11, 12, 13].map(n => `${day(-n)}T10:00:00Z`).find(t => new Date(t).getUTCDay() === 2);   // journeys and the builder's sequences go on weekday mornings

// ── the stand-ins ──
const MAIL = [], ASKED = [], PAYS = {}, SHUT = new Set(), XTX = [];   // ASKED: "<tag> <company>"
const body = rq => new Promise(r => { let b = ""; rq.on("data", c => { b += c; }); rq.on("end", () => r(b)); });
const serve = (port, fn) => new Promise((yes, no) => { const s = http.createServer(async (rq, rs) => fn(new URL(rq.url, "http://x"), await body(rq), rq, (code, o) => { rs.writeHead(code, { "Content-Type": "application/json" }); rs.end(JSON.stringify(o)); })); s.on("error", no); s.listen(port, () => yes(s)); });
const sink = (u, b, rq, say) => { try { for (const m of [].concat(JSON.parse(b))) MAIL.push({ to: [].concat(m.to).join(",").toLowerCase(), subject: m.subject }); } catch { /* not mail */ } say(200, { id: "re_" + MAIL.length }); };
const outside = (u, b, rq, say) => {
  const p = u.pathname, auth = String(rq.headers.authorization || "");
  if (p.endsWith("/oauth2/token")) { const tag = Buffer.from(auth.slice(6), "base64").toString().split(":")[0]; ASKED.push(tag + " PayPal"); return SHUT.has(tag) ? say(401, { error: "invalid_client" }) : say(200, { access_token: tag, token_type: "Bearer" }); }
  const tag = auth.replace(/^\w+ /, "");
  if (p.endsWith("/reporting/transactions")) {
    const from = u.searchParams.get("start_date").slice(0, 10), to = u.searchParams.get("end_date").slice(0, 10), L = (PAYS[tag] || []).filter(x => x.on >= from && x.on <= to);
    return say(200, { total_pages: 1, total_items: L.length, transaction_details: L.map(x => ({ transaction_info: { transaction_id: x.id, transaction_event_code: "T0013", transaction_initiation_date: x.on + "T15:04:05Z", transaction_status: x.is || "S", transaction_amount: { currency_code: "USD", value: (x.cents / 100).toFixed(2) } },
      payer_info: { email_address: x.email, payer_name: { given_name: x.name.split(" ")[0], surname: x.name.split(" ")[1] } } })) });
  }
  if (p.startsWith("/mailchimp")) { ASKED.push(tag + " Mailchimp"); return say(200, { members: [], campaigns: [], lists: [], reports: [], emails: [], activity: [], total_items: 0 }); }
  return say(404, {});
};
const xero = (u, b, rq, say) => {
  if (rq.method === "GET") return say(200, { BankTransactions: [] });
  const t = { ...(JSON.parse(b).BankTransactions || [])[0], BankTransactionID: "bt" + XTX.length }; XTX.push({ tenant: rq.headers["xero-tenant-id"], ...t }); say(200, { Status: "OK", BankTransactions: [t] });
};
const cents = b => JSON.parse(b).Line.reduce((n, l) => n + Math.round(l.Amount * 100), 0);

(async () => {
  const servers = [await serve(SINK, sink), await serve(OUT, outside), await serve(XERO, xero)];
  await new Promise((y, n) => { Q.server.on("error", n); Q.server.listen(BOOKS, y); });
  require("../../server.js"); await untilReady();
  const C = require("../../server/boot/share").ctx, J = require("../../routes/jobs"), F = require("../../routes/finance"), { sealBag } = await import("../../shared/secretBox.js");
  for (const t of ["user_sessions", "users"]) await q(`DELETE FROM ${t} WHERE org_id='org_f203ops'`).catch(() => {});
  await q("DELETE FROM user_sessions WHERE user_id='u_f203ops'").catch(() => {}); await q("DELETE FROM users WHERE id='u_f203ops'");
  await q("INSERT INTO orgs (id,name,org_slug,onboarding_complete,org_kind) VALUES ('org_f203ops','Steward ops','f203-ops',1,'internal') ON CONFLICT DO NOTHING");
  await q("INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin) VALUES ('u_f203ops','org_f203ops','boss@ops.f203-fixture.org',$1,'Boss','admin',true) ON CONFLICT DO NOTHING", [bcrypt.hashSync(PW, 4)]);
  const boss = await login("boss@ops.f203-fixture.org", PW);

  const NAMES = ["live", "long", "short", "stop", "shut", "xero", "whole", "till", "same", "news", "slow", "held"].map(t => "org_f203" + t);
  const wipe = async (...os) => { const T = (await q("SELECT DISTINCT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name NOT IN ('audit_log','audit_trail','orgs')")).map(x => x.t);
    for (let i = 0; i < 8; i++) { for (const t of T) await q(`DELETE FROM ${t} WHERE org_id = ANY($1)`, [os]).catch(() => {}); await q("DELETE FROM orgs WHERE id = ANY($1)", [os]).catch(() => {}); if (!(await q("SELECT 1 FROM orgs WHERE id = ANY($1)", [os])).length) return true; } return false; };

  // ── one organization, with one person for each thing that can pile up. `asleep` is how long it was (or would have been) archived.
  async function org(tag, { asleep = 120, books = "quickbooks", mode = "salesreceipt", all = true } = {}) {
    const o = "org_f203" + tag, due = Math.max(1, Math.round(asleep / 2)), id = k => `${k}_f203${tag}`, mail = k => `${k}@${tag}.f203-fixture.org`, realm = "realm" + tag;
    await wipe(o);
    await q(`INSERT INTO orgs (id,name,legal_name,ein,receipt_address,org_slug,onboarding_complete,onboarded_at,subscription_status,plan,org_kind,timezone,timezone_confirmed_at,stripe_account_id,receipts_enabled,emails_enabled,staff_mail_enabled,receipt_signature_name,receipt_signature_title,qbo_sync_enabled,qbo_auto_sync,xero_auto_sync)
      VALUES ($1,'Saltmarsh Shelter','Saltmarsh Shelter','00-5193820','4 Harbor St, Rockland, ME 04841',$2,1,NOW(),'active','team','customer','UTC',NOW(),$3,true,true,true,'Wren Hale','Director',$4,$4,$5)`, [o, "f203-" + tag, "acct_f203" + tag, books === "quickbooks", books === "xero"]);
    await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rosa Admin','admin')", [id("u"), o, mail("rosa"), bcrypt.hashSync(PW, 4)]);
    await mailTypesOn(o, "everyone"); const tok = await login(mail("rosa"), PW);
    await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General',false)", [id("ff"), o]);
    const person = async (k, name, last) => { await q(`INSERT INTO donors (id,org_id,name,email,stage,status,person_types,auto_email,gift_count,last_gift_date,first_gift_date,last_gift_amount,total_giving,created_by,created_by_name) VALUES ($1,$2,$3,$4,'steward','active','["donor"]',true,1,$5,$5,50,50,${by})`, [id(k), o, name + tag, mail(k), day(last)]);
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,fund_id,created_by,created_by_name) VALUES ($1,$2,$3,50,$4,'check','check',$5,${by})`, [id("g" + k), o, id(k), day(last), id("ff")]); };
    await person("nia", "Nia Okoro", 20 + asleep); await person("rae", "Rae Molina", 20 + asleep); await person("ola", "Ola Finch", 20 + asleep); await person("pim", "Pim Doyle", 20 + asleep); await person("joy", "Joy Aldine", 20 + asleep); await person("kay", "Kay Arden", 20 + asleep); await person("zed", "Zed Quiet", 430); await q("UPDATE donors SET stage='lapsed' WHERE id=$1", [id("zed")]);
    const plan = (k, x = {}) => q("INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,stripe_customer_id,amount,interval,status,failure_count,dunning_step,first_failed_at,last_failed_at,next_dunning_at) VALUES ($1,$2,$3,$4,$5,30,'month',$6,$7,0,$8,$8,$9)", [id("rs" + k), o, id(k), id("sub" + k), id("cus" + k), x.at ? "past_due" : "active", x.at ? 1 : 0, x.failed || null, x.at || null]);
    await plan("nia"); if (all) { await plan("rae", { at: ts(due), failed: ts(due + 1) }); await plan("kay", { at: ts(-1), failed: ts(2) }); }
    const pledge = (k, n) => q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status,created_at,created_by,created_by_name) VALUES ($1,$2,$3,200,$4,'open',$5,${by})`, [id("pl" + k), o, id(k), day(n), ts(n + 40)]);
    if (all) await pledge("pim", due);
    const seq = async (k, trig, tracks, n) => { await q(`INSERT INTO sequences (id,org_id,name,trigger,status,tracks,turned_on_at,created_by,created_by_name) VALUES ($1,$2,$3,$4,'active',$5::jsonb,$6,${by})`, [id("sq" + k), o, k, trig, tracks ? '[{"key":"a","label":"Everyone","rule":"everyone_else"}]' : null, ts(400)]);
      for (let i = 0; i < n; i++) await q("INSERT INTO sequence_steps (id,sequence_id,step_order,delay_days,subject,body,track_key) VALUES ($1,$2,$3,$4,$5,'The garden opens in April.',$6)", [id(`ss${k}${i}`), id("sq" + k), i, i * 7, `${k} ${i + 1}`, tracks ? "a" : null]); };
    if (all) { await seq("Miss you", "lapsed_90", false, 1); await seq("Welcome", "first_gift", true, 2); await seq("By hand", "manual", false, 3);
      await q("INSERT INTO sequence_enrollments (id,sequence_id,org_id,donor_id,current_step,status,enrolled_at,next_send_at) VALUES ($1,$2,$3,$4,1,'active',$5,$6)", [id("se"), id("sqBy hand"), o, id("ola"), ts(due + 7), ts(due)]);
      // A journey whose email sends itself, and one that starts by itself when a monthly gift fails.
      const blocks = JSON.stringify([{ type: "header" }, { type: "richtext", blocks: [{ type: "p", text: "The garden opens in April." }] }, { type: "footer" }]);
      await q(`INSERT INTO email_templates (id,org_id,name,subject,blocks,created_by,created_by_name) VALUES ($1,$2,'Note','Journey note',$3,${by})`, [id("et"), o, blocks]);
      const t = await require("../../server/mail/emailCompose").templateFor(o, id("et")), h = crypto.createHash("sha256").update(String(t.subject || "") + "\u0000" + JSON.stringify(t.blocks || [])).digest("hex").slice(0, 32);
      await q(`INSERT INTO cultivation_templates (id,org_id,name,steps,trigger_key,journey_enabled,ever_enabled,created_by,created_by_name) VALUES ($1,$2,'First year',$3::jsonb,'by_hand',true,true,${by}),($4,$2,'Card failed',$5::jsonb,'recurring_failed',true,true,${by})`,
        [id("ct"), o, JSON.stringify([{ type: "send", label: "Send it", offsetDays: 0, draft: "template:" + id("et") }]), id("cf"), JSON.stringify([{ type: "follow_up", label: "Call them", offsetDays: 0 }])]);
      await q(`INSERT INTO cultivation_plans (id,org_id,donor_id,template_id,template_name,applied_on,status,created_by,created_by_name) VALUES ($1,$2,$3,$4,'First year',$5,'active',${by})`, [id("cp"), o, id("joy"), id("ct"), day(due)]);
      await q("INSERT INTO cultivation_plan_steps (id,plan_id,org_id,seq,step_type,label,due_date,status) VALUES ($1,$2,$3,0,'send','Send it',$4,'open')", [id("cs"), id("cp"), o, day(due)]);
      await q(`INSERT INTO journey_auto_steps (id,org_id,template_id,seq,email_template_id,words_hash,turned_on_by,turned_on_by_name,created_by,created_by_name) VALUES ($1,$2,$3,0,$4,$5,$6,'Rosa Admin',${by})`, [id("ja"), o, id("ct"), id("et"), h, id("u")]);
      await q(`INSERT INTO journey_sends (id,org_id,template_id,plan_id,step_id,seq,donor_id,email_template_id,auto_step_id,send_on,status,created_at,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,0,$6,$7,$8,$9,'scheduled',$10,${by})`, [id("js"), o, id("ct"), id("cp"), id("cs"), id("joy"), id("et"), id("ja"), day(due), ts(due)]);
      // Somebody wrote and nobody answered: a step for staff, and no email.
      await q(`INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,created_at,metadata) VALUES ($1,$2,$3,'email','Hello',$4,'system:mailbox',$5,'{"direction":"inbound","mail_kind":"personal","subject":"Parking"}'::jsonb)`, [id("in"), o, id("zed"), day(7), ts(7)]); }
    const seal = x => sealBag(x, { aad: o });
    await q(`INSERT INTO giving_sources (id,org_id,provider,display_name,status,credentials_sealed,default_fund_id,backfilled_at,last_synced_at,lookback_at,created_by,created_by_name) VALUES ($1,$2,'paypal','PayPal','active',$3,$4,$5,$6,$5,${by})`, [id("gs"), o, seal({ clientId: tag, clientSecret: "s" }), id("ff"), ts(asleep + 80), ts(asleep)]);
    await q(`INSERT INTO source_waiting (id,org_id,source_id,external_id,reason,made_on,look_from,amount_cents,donor_name,state,first_seen,last_seen,created_by,created_by_name) VALUES ($1,$2,$3,$4,'pending',$5,$5,50000,'Bo Harlan','open',$5,$5,${by})`, [id("sw"), o, id("gs"), tag + "_bank", day(asleep + 10)]);
    await q(`INSERT INTO email_marketing_connections (id,org_id,provider,status,credentials_sealed,server_prefix,audience_id,audience_name,mapping,created_by,created_by_name) VALUES ($1,$2,'mailchimp','active',$3,'us14','aud','News','{"audienceId":"aud","push":false,"groups":{}}'::jsonb,${by})`, [id("em"), o, seal({ accessToken: tag })]);
    const from = day(asleep + 5), none = require("../../server/qbo/qboSync").NO_FUND, fund = { accountId: "81", accountName: "Donations" };
    await q(`INSERT INTO bookkeeping_connections (id,org_id,vendor,status,realm_id,mapping,created_by,created_by_name) VALUES ($1,$2,$3,'active',$4,$5::jsonb,${by})`, [id("bk"), o, books, realm, JSON.stringify(books === "xero"
      ? { xero: { startDate: from, bankAccount: { id: "acc-bank", name: "Bank" }, feeAccount: { code: "404", name: "Fees" }, funds: { [id("ff")]: { code: "200", name: "Donations" }, [require("../../server/finance/xeroSync").NO_FUND]: { code: "200", name: "Donations" } } } }
      : { qbo: { realmId: realm, mode, bankChosen: true, startDate: from, depositAccount: { id: "35", name: "Checking" }, feeAccount: { id: "60", name: "Fees" }, funds: { [id("ff")]: fund, [none]: fund }, types: { sale: { accountId: "83", accountName: "Sales" } }, read: { auto: true, from, firstSavedAt: ts(200), accounts: { 81: { name: "Donations" } } } } })]);
    const pay = (k, name, c, n) => ({ id: `${tag}_${k}`, name: name + tag, email: mail(k), cents: c, on: day(n) });
    PAYS[tag] = [...[0.8, 0.5, 0.1].map((x, i) => pay("pp" + i, `Payer ${["Ash", "Bay", "Cole"][i]}`, 4000 + i * 100, Math.max(1, Math.round(asleep * x))))];
    const one = async (sql, ...v) => (await q(sql, [o, ...v]))[0];
    return { tag, o, id, mail, tok, realm, plan, pledge, pay, asleep, due, one,
      settle: () => drainQueue(q, { orgId: o }),
      mailed: () => MAIL.filter(m => m.to.endsWith(`@${tag}.f203-fixture.org`) && !m.to.startsWith("rosa@") && !/receipt/i.test(m.subject)).map(m => `${m.to.split("@")[0]}: ${m.subject}`),
      asked: () => [...new Set(ASKED.filter(a => a.startsWith(tag + " ")).map(a => a.slice(tag.length + 1)).concat(Q.calls.some(c => c.realm === realm) ? "QuickBooks" : [], XTX.some(t => t.tenant === realm) ? "Xero" : []))].sort(),
      sent: () => (books === "xero" ? XTX.filter(t => t.tenant === realm).map(t => t.LineItems.reduce((n, l) => n + Math.round(l.UnitAmount * 100 * (l.Quantity || 1)), 0)) : Q.calls.filter(c => c.realm === realm && ["SalesReceipt", "Deposit", "RefundReceipt"].includes(c.kind) && c.body).map(c => cents(c.body))).sort((a, b) => a - b),
      gifts: () => q("SELECT COALESCE(external_id, stripe_payment_id) AS k, ROUND(amount*100)::int AS c, LEFT(date::text,10) AS on FROM gifts WHERE org_id=$1 AND (external_id IS NOT NULL OR stripe_payment_id IS NOT NULL) ORDER BY 1", [o]),
      places: async () => (await q("SELECT s.name, e.status, e.current_step AS n, e.stop_reason AS r, e.donor_id AS d FROM sequence_enrollments e JOIN sequences s ON s.id=e.sequence_id WHERE e.org_id=$1 ORDER BY 1,5", [o])).map(e => `${e.d.split("_")[0]} in ${e.name}: ${e.status}${e.r ? ` (${e.r})` : " at " + e.n}`),
      journeys: async () => (await q("SELECT template_id AS t, donor_id AS d FROM cultivation_plans WHERE org_id=$1 ORDER BY 1,2", [o])).map(x => `${x.d.split("_")[0]} in ${x.t.split("_")[0]}`),
      call: () => one("SELECT next_step_label AS label FROM threads WHERE org_id=$1 AND donor_id=$2 AND next_step_label LIKE 'Call about their%'", id("rae")),
      bank: () => one("SELECT state, outcome FROM source_waiting WHERE org_id=$1 AND external_id=$2", tag + "_bank") };
  }
  // A card charge: Stripe tells Steward, whether or not the organization is archived.
  async function charge(o, pi, c, x) {
    const payload = JSON.stringify({ id: "evt_" + pi, type: "payment_intent.succeeded", account: "acct_f203" + o.tag, created: Math.floor(testNow() / 1000), data: { object: { id: pi, object: "payment_intent", amount_received: c, metadata: {}, ...x } } });
    return (await fetch(process.env.BASE + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": stripeLib.webhooks.generateTestHeaderString({ payload, secret: "whsec_localtest" }) }, body: payload })).status;
  }
  // One hour of the background work, as the worker does it. `o`s are whose journeys' morning is asked for.
  async function hour(...os) {
    await C.processGivingSources(); await F.processQboAutoRead(); await F.processEmailMarketing(); await F.processQboAutoSync(); await F.processXeroAutoSync();
    await C.autoEnroll(); await C.processSequences(); await C.processTrackedSequences({ now: new Date(MORNING) }); await C.processPledgeReminders(); await C.processDunning(); await C.processUnansweredMail(); await C.processAuctionUnpaid();
    for (const o of os) { await api("POST", "/journeys/run-sweep", o.tok, {}); await api("POST", "/journey-sends/run", o.tok, { now: MORNING }); await o.settle(); }
  }
  const tomorrow = o => q("UPDATE sequence_enrollments SET next_send_at=next_send_at - INTERVAL '1 day' WHERE org_id=$1 AND status='active' AND sequence_id=$2", [o.o, o.id("sqWelcome")]);   // the builder's first email goes the next morning
  const archive = o => api("POST", `/admin/orgs/${o.o}/archive`, boss, {});
  // Time passes: what Steward saved while archived is moved back to when it happened.
  const sleep = async o => { await q("UPDATE orgs SET archived_at=$2 WHERE id=$1", [o.o, ts(o.asleep)]); await q("UPDATE gifts SET date=$2, created_at=$3 WHERE org_id=$1 AND stripe_payment_id IS NOT NULL", [o.o, day(o.due), ts(o.due)]); await q("UPDATE fin_transactions SET date=$2 WHERE org_id=$1 AND gift_id IN (SELECT id FROM gifts WHERE org_id=$1 AND stripe_payment_id IS NOT NULL)", [o.o, day(o.due)]); PAYS[o.tag].push(o.pay("bank", "Bo Harlan", 50000, o.asleep + 10)); };
  const caught = o => waitFor(async () => (await q("SELECT 1 FROM org_sleeps WHERE org_id=$1 AND caught_up_at IS NULL", [o.o])).length === 0, { timeout: 30000 }).then(() => true, () => false);
  const restore = async o => { const r = await api("POST", `/admin/orgs/${o.o}/unarchive`, boss, {}); return r.status === 200 && caught(o); };
  const friend = async (o, n) => { const s = await charge(o, `pi_${o.tag}${n}`, 7500, { receipt_email: o.mail("lee" + n), metadata: { donor_name: `Lee Park${o.tag}${"abc"[n]}` } }); await o.settle(); return s; };
  const want = PAYS, keys = o => want[o.tag].map(p => "paypal:" + p.id);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const parts = { asleep: async () => {
    const live = await org("live"), long = await org("long"), short = await org("short", { asleep: 3 });
    for (const o of [long, short]) await archive(o);
    ASKED.length = 0; Q.calls.length = 0; MAIL.length = 0;

    // ── ARCHIVED ──
    for (const o of [live, long]) for (const [pi, x] of [["nia", { customer: o.id("cusnia") }], ["lee", { receipt_email: o.mail("lee0"), metadata: { donor_name: `Lee Park${o.tag}a` } }], ["lee", { receipt_email: o.mail("lee0"), metadata: { donor_name: `Lee Park${o.tag}a` } }]])
      if (await charge(o, `pi_${o.tag}_${pi}`, pi === "nia" ? 3000 : 7500, x) !== 200) ok(`${o.tag}: the charge is taken in`, false);
    await live.settle(); await long.settle(); await hour(live, long, short); await tomorrow(live); await tomorrow(long); await hour(live, long, short);
    const g = await long.gifts(), rc = (await long.one("SELECT COUNT(*)::int AS n FROM receipts WHERE org_id=$1")).n;
    ok("archived: a card that is charged, and told twice, is one gift with one receipt", same(g.map(x => x.k), ["pi_long_lee", "pi_long_nia"]) && rc === 2 && MAIL.filter(m => /receipt/i.test(m.subject) && m.to.includes("@long.")).length === 2, { g, rc });
    ok("archived: no company is asked anything by itself", long.asked().length === 0 && short.asked().length === 0, [long.asked(), short.asked()]);
    ok("archived: no donor is written to", long.mailed().length === 0 && short.mailed().length === 0, [long.mailed(), short.mailed()]);
    ok("archived: a new giver is put in no sequence and no journey, and nobody's place moves", same(await long.places(), ["ola in By hand: active at 1"]) && same(await long.journeys(), ["joy in ct"]), [await long.places(), await long.journeys()]);
    ok("archived: staff get no step about an email nobody answered", !(await long.one("SELECT 1 AS x FROM mail_reply_steps WHERE org_id=$1")));
    ok("a live organization beside it: its companies are read, its books written, its emails sent and its people enrolled", same(live.asked(), ["Mailchimp", "PayPal", "QuickBooks"]) && live.sent().length > 0 && ["zed: Miss you 1", "ola: By hand 2", "joy: Journey note", "lee0: Welcome 1"].every(x => live.mailed().includes(x))
      && ["pim", "rae"].every(k => live.mailed().some(x => x.startsWith(k + ":"))) && (await live.journeys()).includes("kay in cf") && !!(await live.one("SELECT 1 AS x FROM mail_reply_steps WHERE org_id=$1")), { asked: live.asked(), sent: live.sent(), mailed: live.mailed(), journeys: await live.journeys() });

    // ── RESTORED AFTER 120 DAYS ──
    await sleep(long); ASKED.length = 0; MAIL.length = 0; Q.calls.length = 0;
    ok("restored: the catch-up finishes by itself", await restore(long));
    ok("restored: it read PayPal, QuickBooks and Mailchimp", same(long.asked(), ["Mailchimp", "PayPal", "QuickBooks"]), long.asked());
    for (let i = 0; i < 3; i++) await hour(live, long);
    const lg = await long.gifts();
    ok("restored: each gift is in once, the bank payment that cleared meanwhile included", same(lg.map(x => x.k).sort(), [...keys(long), "pi_long_lee", "pi_long_nia"].sort()) && (await long.bank()).outcome === "came_in", { lg, bank: await long.bank() });
    ok("restored: three hours of every job, and no donor is written to about anything from before", long.mailed().length === 0, long.mailed());
    ok("restored: nothing from before goes to QuickBooks by itself", long.sent().length === 0, long.sent());
    ok("restored: who was partway through a sequence, and who already fits one, get nothing, and the record says why", same(await long.places(), ["ola in By hand: stopped (org_archived)", ...(await long.places()).filter(x => / in Miss you: /.test(x))]) && (await long.places()).filter(x => /Miss you/.test(x)).every(x => /stopped \(org_archived\)/.test(x)) && (await long.places()).some(x => x.startsWith("zed in Miss you")), await long.places());
    const js = await long.one("SELECT js.status, js.error, s.status AS step FROM journey_sends js JOIN cultivation_plan_steps s ON s.id=js.step_id WHERE js.org_id=$1");
    ok("restored: a journey's email that came due is skipped, and its step is still there for a person", js.status === "skipped" && js.step === "open", js);
    ok("restored: a monthly gift that failed before it starts no journey now", same(await long.journeys(), ["joy in ct"]), await long.journeys());
    const sub = await long.one("SELECT status, dunning_step AS n, next_dunning_at AS at FROM recurring_subscriptions WHERE org_id=$1 AND donor_id=$2", long.id("rae"));
    ok("restored: a failing card has no more emails and one call", sub.status === "past_due" && sub.n === 0 && sub.at === null && (await long.call() || {}).label === "Call about their $30 monthly gift: the card failed while your organization was archived", [sub, await long.call()]);
    const words = async o => ((await api("GET", `/donors/${o.id("pim")}/pledges`, o.tok)).body || [])[0] || {};
    const pw = await words(long);
    ok("restored: the late pledge says why no reminder went, and is still open and late", pw.reminderWords === "No reminder sent: this was already late when your organization came back to Steward. Press Resend reminder to send one" && pw.status === "open", pw);
    const rs = await api("POST", `/pledges/${long.id("plpim")}/resend`, long.tok, {});
    ok("restored: Resend reminder sends it, once, when a person presses", rs.status === 200 && long.mailed().length === 1 && long.mailed()[0].startsWith("pim:"), [rs.status, rs.body, long.mailed()]);
    const pend = (await api("GET", "/qbo/pending", long.tok)).body || {}, n = keys(long).length - 1 + 2;   // the bank payment is from before the day the books start
    const src = (pend.slept || {}).source || { params: {} }, opened = (await api("GET", `/figures/${src.key}/rows?${new URLSearchParams(src.params)}`, long.tok)).body || {};
    ok("restored: the line above Pending says how many wait, and why", pend.slept && pend.slept.count === n && /^of these were made before your organization came back to Steward on [A-Z][a-z]+ \d+, \d{4}\. Auto-sync leaves them for you, because they may already have been typed into QuickBooks by hand\./.test(pend.slept.sentence), { slept: pend.slept, n });
    ok("restored: and its number opens exactly those", (opened.rows || []).length === n && opened.totalRows === n && opened.cents === pend.slept.cents, { total: opened.cents, n: (opened.rows || []).length, cents: pend.slept?.cents });
    
    await friend(long, 1); await hour(long); await tomorrow(long); await hour(long);
    ok("restored: a gift made since goes to QuickBooks by itself, alone and once", same(long.sent(), [7500]), long.sent());
    const mine = (await api("GET", "/qbo/pending", long.tok)).body.slept.count;
    const pressed = await api("POST", "/qbo/sync", long.tok, { all: true });
    ok("restored: a person's Sync sends the ones that waited, each once", mine === n && long.sent().length === n + 1 && !((await api("GET", "/qbo/pending", long.tok)).body || {}).slept, { mine, sent: long.sent(), pressed: pressed.body });
    // What comes after Restore is as it always was.
    await long.plan("joy", { at: ts(0.01), failed: ts(0.01) }); await long.pledge("zed", 2); await hour(long); await hour(long);
    const m = long.mailed();
    ok("after Restore, a first gift is welcomed, and a new failed card and a new late pledge are written to, once each", ["lee1:", "joy:", "zed:"].every(k => m.filter(x => x.startsWith(k)).length === 1) && (await long.journeys()).includes("joy in cf"), { m, j: await long.journeys() });
    await assertSurfacesAgree(long.o, { ok, api, q, token: long.tok, label: "restored: " }).catch(e => ok("restored: every surface agrees on the money", false, e.message));

    // ── RESTORED AFTER THREE DAYS ──
    await sleep(short); MAIL.length = 0; Q.calls.length = 0;
    ok("three days: the catch-up finishes", await restore(short)); await hour(short); await hour(short);
    const sm = short.mailed();
    ok("three days: everybody carries on from the same place, one email each", ["ola: By hand 2", "zed: Miss you 1", "joy: Journey note"].every(x => sm.filter(y => y === x).length === 1) && ["rae", "pim"].every(k => sm.filter(x => x.startsWith(k + ":")).length === 1), sm);
    ok("three days: the books still wait for a person", short.sent().length === 0 && (await api("GET", "/qbo/pending", short.tok)).body.slept?.count === 3, [short.sent(), (await api("GET", "/qbo/pending", short.tok)).body.slept]);
  }, cutoff: async () => {
    // ── THE CATCH-UP IS CUT OFF ── restore() without its queue, so the test holds the job.
    const A = require("../../server/orgs/comeBack"), o = await org("stop");
    await archive(o); await charge(o, "pi_stop_nia", 3000, { customer: o.id("cusnia") }); await o.settle(); await sleep(o); MAIL.length = 0; Q.calls.length = 0;
    await q("UPDATE orgs SET archived_at=NULL WHERE id=$1", [o.o]);
    await q(`INSERT INTO org_sleeps (id,org_id,slept_at,woke_at,first_day,last_day,long,created_by,created_by_name) VALUES ('slp_f203stop',$1,$2,NOW(),$3,$4,true,${by})`, [o.o, ts(120), day(120), day(1)]);
    class Cut extends Error {} const cut = () => { throw new Cut("cut off"); };
    let at = null; const whole = { processGivingSources: a => C.processGivingSources(a), processQboAutoRead: (...a) => F.processQboAutoRead(...a), processEmailMarketing: (...a) => F.processEmailMarketing(...a),
      autoEnroll: a => { if (at === "enroll") cut(); return C.autoEnroll(a); }, autoLapseOrg: (...a) => C.autoLapseOrg(...a), openSustainerLapseThread: async (...a) => { const r = await C.openSustainerLapseThread(...a); if (at === "call") cut(); return r; } };
    // before the putting away, before the sequences, and between the call and its mark
    for (const [when, deps, n] of [["before anything is put away", { ...whole, get autoEnroll() { return cut(); }, get openSustainerLapseThread() { return cut(); } }, null], ["between the call and its mark", whole, "call"], ["partway, before the sequences", whole, "enroll"]]) {
      at = n; const r = await A.comeBack(o.o, deps).then(() => null, e => e.message); await hour(o);
      ok(`cut off ${when}: nothing goes to a donor or to the books`, r === "cut off" && o.mailed().length === 0 && o.sent().length === 0 && (await o.one("SELECT caught_up_at AS c FROM org_sleeps WHERE org_id=$1")).c === null, { r, mailed: o.mailed(), sent: o.sent() });
    }
    await A.sweep(); ok("the hourly look asks for it again, and it finishes", await caught(o)); for (let i = 0; i < 2; i++) await hour(o);
    const calls = await q("SELECT 1 FROM threads WHERE org_id=$1 AND next_step_label LIKE 'Call about their%'", [o.o]);
    ok("and the end is the same: one call, each gift once, no email, nothing in the books", calls.length === 1 && same((await o.gifts()).map(x => x.k).sort(), [...keys(o), "pi_stop_nia"].sort()) && o.mailed().length === 0 && o.sent().length === 0, { calls: calls.length, g: await o.gifts(), m: o.mailed(), s: o.sent() });
    // ── ARCHIVED AGAIN BEFORE THE CATCH-UP ENDS ──
    await q("UPDATE org_sleeps SET caught_up_at=NULL WHERE org_id=$1", [o.o]); await archive(o);
    ok("archived again before it is done: it isn't called done", (await A.comeBack(o.o, whole)).done === false && (await o.one("SELECT caught_up_at AS c FROM org_sleeps WHERE org_id=$1")).c === null);
    at = null; ok("and the next Restore's catch-up is for both", await restore(o) && (await q("SELECT 1 FROM org_sleeps WHERE org_id=$1 AND caught_up_at IS NOT NULL", [o.o])).length === 2);
  }, shut: async () => {
    const o = await org("shut"); await archive(o); await sleep(o); SHUT.add("shut"); MAIL.length = 0; Q.calls.length = 0;
    ok("PayPal refuses the sign-in: the catch-up ends all the same, and the others were read", await restore(o) && o.asked().includes("QuickBooks") && o.asked().includes("Mailchimp"), o.asked());
    const s = await o.one("SELECT last_error AS e, last_synced_at AS at FROM giving_sources WHERE org_id=$1");
    ok("and its own card says what is wrong", !!s.e && (await o.bank()).state === "open", [s, await o.bank()]);
    await hour(o); SHUT.delete("shut"); await q("UPDATE giving_sources SET status='active', last_error=NULL WHERE org_id=$1", [o.o]); await C.processGivingSources({ orgId: o.o }); await o.settle(); await hour(o); await hour(o);
    ok("connected again: its gifts arrive once, the bank payment too, and start nothing", same((await o.gifts()).map(x => x.k).sort(), keys(o).sort()) && (await o.bank()).outcome === "came_in" && o.mailed().length === 0 && o.sent().length === 0, { g: await o.gifts(), bank: await o.bank(), m: o.mailed(), sent: o.sent() });
  }, books: async () => {
    // ── XERO, AND QUICKBOOKS BY WHOLE DEPOSITS, A REFUND AND A REGISTER SALE ──
    const x = await org("xero", { asleep: 2, books: "xero", all: false }), w = await org("whole", { asleep: 2, mode: "deposit", all: false }), s = await org("till", { asleep: 2, all: false });
    for (const o of [x, w, s]) { await archive(o); await sleep(o); }
    Q.calls.length = 0; XTX.length = 0; for (const o of [x, w, s]) await restore(o);
    const gift = (o, k, amt, n, more = {}) => { const r = { id: o.id(k), org_id: o.o, donor_id: o.id("nia"), amount: amt, date: day(n), type: "online", payment_method: "card", fund_id: o.id("ff"), created_by: "system:test", created_by_name: "test", ...more }, c = Object.keys(r); return q(`INSERT INTO gifts (${c}) VALUES (${c.map((_, i) => "$" + (i + 1))})`, Object.values(r)); };
    const line = (id, kind, gross, pi) => ({ id, kind, type: kind, gross, fee: 0, net: gross, pi }), payout = (o, k, c, n, lines) => q(`INSERT INTO processor_payouts (id,org_id,provider,payout_ref,amount_cents,arrived_on,lines,created_by,created_by_name) VALUES ($1,$2,'stripe',$3,$4,$5,$6::jsonb,${by})`, [o.id(k), o.o, "po_" + k, c, day(n), JSON.stringify(lines)]);
    // One payout holds a gift from before Restore and one from after: it waits whole. One is all from after: it goes.
    await gift(w, "pa", 11, 1, { stripe_payment_id: "pi_wa" }); await gift(w, "pb", 12, 0, { stripe_payment_id: "pi_wb" }); await payout(w, "mix", 2300, 0, [line("t1", "charge", 1100, "pi_wa"), line("t2", "charge", 1200, "pi_wb")]);
    await gift(w, "pc", 13, 0, { stripe_payment_id: "pi_wc" }); await payout(w, "new", 1300, 0, [line("t3", "charge", 1300, "pi_wc")]);
    // One entry each: a register sale and a refund, from before and from after.
    await q("UPDATE gifts SET date=$2 WHERE org_id=$1 AND external_id IS NOT NULL", [s.o, day(300)]); await gift(s, "ra", 31, 0); await gift(s, "rb", 32, 0); await api("POST", "/qbo/sync", s.tok, { all: true });
    await gift(s, "rabk", -5, 1, { type: "refund", refund_of: s.id("ra") }); await gift(s, "rbbk", -6, 0, { type: "refund", refund_of: s.id("rb") });
    await q("INSERT INTO pos_sales (id,org_id,external_id,occurred_on,total_cents,gift_cents,other_cents) VALUES ($1,$2,'sq_a',$3,1700,0,1700),($4,$2,'sq_b',$5,1800,0,1800)", [s.id("posa"), s.o, day(1), s.id("posb"), day(0)]);
    await gift(x, "xa", 21, 1); await gift(x, "xb", 22, 0);
    await F.processQboAutoSync(); await F.processXeroAutoSync(); await F.processQboAutoSync(); await F.processXeroAutoSync();
    ok("whole deposits: a payout with a gift from before Restore in it waits whole", same(w.sent(), [1300]), w.sent());
    ok("a refund and a register sale from before Restore wait, and the ones since go", same(s.sent(), [600, 1800, 3100, 3200]), s.sent());
    ok("Xero: only the gift made since Restore goes", same(x.sent(), [2200]), x.sent());
    const xs = ((await api("GET", "/xero", x.tok)).body || {}).pending || {};
    ok("Xero: the line says Xero, and how many", xs.slept && xs.slept.count === 4 && /typed into Xero by hand/.test(xs.slept.sentence), xs.slept);
    await api("POST", "/xero/sync", x.tok, { all: true }); await api("POST", "/qbo/sync", w.tok, { all: true }); await api("POST", "/qbo/sync", s.tok, { all: true });
    ok("a person's Sync sends all that waited", x.sent().length === 5 && w.sent().includes(2300) && same(s.sent(), [500, 600, 1700, 1800, 3100, 3200]), { x: x.sent(), w: w.sent(), s: s.sent() });
  }, sameday: async () => {
    const o = await org("same", { asleep: 1, all: false }); await archive(o); await restore(o); await q("UPDATE giving_sources SET last_synced_at=NOW() WHERE org_id=$1", [o.o]); Q.calls.length = 0; await F.processQboAutoSync();
    ok("archived and restored the same day: nothing waits for a person", o.sent().length > 0 && !((await api("GET", "/qbo/pending", o.tok)).body || {}).slept, [o.sent(), ((await api("GET", "/qbo/pending", o.tok)).body || {}).slept]);
  }, news: async () => {
    // ── WHAT COMES LATE FROM BEFORE RESTORE STARTS NOTHING, AND WHAT COMES SINCE STARTS AS ALWAYS ──
    const o = await org("news", { asleep: 120 }), journey = async (k, trig, filters) => q(`INSERT INTO cultivation_templates (id,org_id,name,steps,trigger_key,trigger_filters,journey_enabled,ever_enabled,created_by,created_by_name) VALUES ($1,$2,$3,$4::jsonb,$3,$5::jsonb,true,true,${by})`, [o.id(k), o.o, trig, JSON.stringify([{ type: "follow_up", label: "Call them", offsetDays: 0 }]), JSON.stringify(filters)]);
    const g = (await api("POST", "/groups", o.tok, { name: "Givers", kind: "dynamic", rules: { given: "ever" } })).body, started = async k => (await o.journeys()).filter(x => x.endsWith(" in " + k));
    await journey("cg", "joined_group", { groupId: g.id || g.group.id }); await journey("cl", "stage_change", {});
    const gave = async (k, n, stage) => { await q(`INSERT INTO donors (id,org_id,name,email,stage,status,person_types,gift_count,last_gift_date,first_gift_date,last_gift_amount,total_giving,created_at,created_by,created_by_name) VALUES ($1,$2,$3,$4,$7,'active','["donor"]',1,$5,$5,50,50,$6,${by})`, [o.id(k), o.o, k + " Marsh", o.mail(k), day(n), ts(900), stage]);
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,created_by,created_by_name) VALUES ($1,$2,$3,50,$4,'check','check',${by})`, [o.id("g" + k), o.o, o.id(k), day(n)]); };
    await gave("gil", 430, "steward"); await gave("pp1", 800, "lapsed");   // Gil lapses in the middle; pp1 was lapsed, and gives on PayPal meanwhile
    await q(`INSERT INTO workflows (id,org_id,name,recipe_key,trigger,enabled,conditions,actions,config) VALUES ($1,$2,'Pledge due soon','pledge_due_soon','pledge_due',true,'[]'::jsonb,'[{"type":"notify_owner","title":"A pledge is due soon","dueDays":1}]'::jsonb,'{}'::jsonb)`, [o.id("wf"), o.o]);
    await q("UPDATE donors SET assigned_to=$2 WHERE org_id=$1", [o.o, o.id("u")]);
    await api("POST", "/journeys/run-sweep", o.tok, {}); await o.settle(); await archive(o); await o.pledge("zed", -5); await sleep(o); MAIL.length = 0;
    const tasks = async () => (await q("SELECT 1 FROM tasks WHERE org_id=$1 AND title='A pledge is due soon'", [o.o])).length, D = require("../../db");
    const night = () => require("../../server/smartMoves").nightly({ query: D.query, run: D.run, autoLapseOrg: C.autoLapseOrg, orgClock: require("../../shared/numbers/orgTime").orgClock }, { force: true, onlyOrgs: [o.o] });
    // A company people connected themselves sends its gifts, so the clock looks for a late one.
    await q(`INSERT INTO giving_sources (id,org_id,provider,display_name,status,config,created_by,created_by_name) VALUES ($1,$2,'custom-f203','Own tool','active',$3,${by})`, [o.id("gc"), o.o, JSON.stringify({ onAt: ts(200) })]); await q("INSERT INTO giving_recurring (id,org_id,source_id,donor_id,provider,confidence,amount_cents,expected_next,status) VALUES ($1,$2,$3,$4,'custom-f203','inferred',3000,$5,'active')", [o.id("gr"), o.o, o.id("gc"), o.id("nia"), day(20)]);
    const looked = async () => (await require("../../server/core/missedStep").sendTheirOwn(o.o)).length; ok("archived: no look for a late gift from a company that sends its own", await looked() === 0);
    await C.processWorkflowSweeps(); ok("archived: a recipe writes no task for staff", await tasks() === 0);
    await restore(o); await hour(o); await night(); await o.settle(); await hour(o);
    ok("restored: a gift months old, read late, starts no journey for its group", (await started("cg")).length === 0, await started("cg"));
    const st = async k => (await o.one("SELECT stage FROM donors WHERE org_id=$1 AND id=$2", o.id(k))).stage;
    ok("restored: who lapsed meanwhile, and who gave again, are moved, and no stage journey starts", await st("gil") === "lapsed" && await st("pp1") === "steward" && (await started("cl")).length === 0, [await st("gil"), await st("pp1"), await started("cl")]);
    ok("and no email goes for any of it", o.mailed().length === 0, o.mailed());
    await C.processWorkflowSweeps(); ok("restored: the recipe works again, and so does that look", await tasks() === 1 && await looked() === 1, [await tasks(), await looked()]);
    // That company writes again, without the gift that is late. Nothing is ever fetched from it, so it has no "read since Restore".
    await q(`INSERT INTO source_messages (id,org_id,source_id,body,body_hash,state,received_at,created_by,created_by_name) VALUES ($1,$2,$3,'{}',$1,'done',NOW(),${by})`, [o.id("m1"), o.o, o.id("gc")]); await C.processGivingSources({ orgId: o.o }); await C.processGivingSources({ orgId: o.o });
    const plan = (await o.one("SELECT status FROM giving_recurring WHERE org_id=$1 AND id=$2", o.id("gr"))).status; ok("and a monthly gift that is late there is raised", plan === "missed", plan);
    await gave("una", 366, "steward"); await q("UPDATE org_sleeps SET last_day=$2, woke_at=$3 WHERE org_id=$1", [o.o, day(3), ts(2)]);
    PAYS.news.push(o.pay("new", "Payer Dee", 5000, 0)); await C.processGivingSources({ orgId: o.o }); await o.settle(); await night(); await o.settle(); await hour(o);
    ok("what comes after Restore starts both, once: a new giver, somebody new in the group, and somebody who lapses now", (await started("cg")).length === 2 && same(await started("cl"), ["una in cl"]), await o.journeys());
  }, slow: async () => {
    const o = await org("slow"); await archive(o); await sleep(o); MAIL.length = 0; await q("UPDATE orgs SET archived_at=NULL WHERE id=$1", [o.o]);
    await q(`INSERT INTO org_sleeps (id,org_id,slept_at,woke_at,first_day,last_day,long,created_by,created_by_name) VALUES ('slp_f203slow',$1,$2,$5,$3,$4,true,${by})`, [o.o, ts(120), day(120), day(1), ts(0.02)]);
    await o.plan("joy", { at: ts(-1), failed: ts(0.01) });
    // Two gifts that cross a milestone: one on the last day archived, one since.
    await q(`INSERT INTO sequences (id,org_id,name,trigger,status,turned_on_at,created_by,created_by_name) VALUES ($1,$2,'Milestone','milestone','active',$3,${by})`, [o.id("sqm"), o.o, ts(400)]);
    for (const [k, n] of [["nia", 1], ["pim", 0]]) { await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,created_by,created_by_name) VALUES ($1,$2,$3,600,$4,'check','check',${by})`, [o.id("gm" + k), o.o, o.id(k), day(n)]); await q("UPDATE donors SET last_gift_date=$2, gift_count=2, total_giving=650 WHERE id=$1", [o.id(k), day(n)]); }
    const quiet = async () => (await C.sweepQuietConnections({ orgId: o.o, live: true, notify: false })).checked; const before = await quiet();
    await require("../../server/orgs/comeBack").comeBack(o.o, { processGivingSources: a => C.processGivingSources(a), processQboAutoRead: (...a) => F.processQboAutoRead(...a), processEmailMarketing: (...a) => F.processEmailMarketing(...a), autoEnroll: a => C.autoEnroll(a), autoLapseOrg: (...a) => C.autoLapseOrg(...a), openSustainerLapseThread: (...a) => C.openSustainerLapseThread(...a) });
    ok("no connection is called quiet until the catch-up ends", before === 0 && await quiet() > 0, [before, await quiet()]);
    await hour(o); await hour(o); const j = await o.journeys();
    ok("a card that fails after Restore, before the catch-up ends, starts its journey, and the old one doesn't", j.includes("joy in cf") && !j.includes("rae in cf"), j);
    const m = (await o.places()).filter(x => x.includes("Milestone"));
    ok("and so does a milestone crossed since, and the one from before is passed over", m.some(x => /^pim in Milestone: (active|completed)/.test(x)) && m.some(x => x.startsWith("nia in Milestone: stopped")), m);
  }, held: async () => {
    const o = await org("held", { asleep: 2, all: false }); await archive(o); await sleep(o); await restore(o); await q("UPDATE gifts SET date=$2 WHERE org_id=$1 AND external_id IS NOT NULL", [o.o, day(300)]);
    const gift = (k, amt, n, of = null) => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,fund_id,refund_of,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,'card',$7,$8,${by})`, [o.id(k), o.o, o.id("nia"), amt, day(n), of ? "refund" : "online", o.id("ff"), of]), slept = async () => (await api("GET", "/qbo/pending", o.tok)).body.slept;
    await gift("ra", 31, 0); await api("POST", "/qbo/sync", o.tok, { all: true }); ok("nothing from before waits: no line", !(await slept()), await slept());
    await gift("rabk", -5, 1, o.id("ra")); await F.processQboAutoSync(); const s = await slept();
    ok("a refund alone that auto-sync leaves is explained, with no count", same(o.sent(), [3100]) && s && s.count === 0 && /refunds/.test(s.sentence), [o.sent(), s]);
  } };
  const only = process.env.F203_PART;
  for (const [name, f] of Object.entries(parts)) if (!only || only.split(",").includes(name)) await f().then(() => ok(`${name}: ran to the end`, true), e => ok(`${name}: ran to the end`, false, e.stack));
  ok("the made-up organizations are cleared away", await wipe(...NAMES, "org_f203ops"));
  for (const s of servers) s.close(); Q.server.close(); await closeDb(); process.exit(0);
})().catch(e => { ok("the archived part ran", false, e.stack); process.exit(1); });
