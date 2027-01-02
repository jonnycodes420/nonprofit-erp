// tests/plan-changes.test.js · FIX-199. A MONTHLY GIFT THAT SOMEBODY STOPPED OR PAUSED IS NEVER CHARGED OR STARTED AGAIN BEHIND
// guards: INV-25 (docs/INVARIANTS.md)
// THEIR BACK, WHICHEVER SCREEN THE CHANGE CAME FROM.
// touches INV-12, INV-13, INV-14, INV-15 and INV-16; changes no sentence in docs/INVARIANTS.md
//
// Boots server.js in-process, with a mail sink and a stand-in for Stripe that keeps its own subscriptions and invoices, so after
// every case Steward's row is held against the subscription. Made-up people. It can't prove how Stripe itself behaves: what it
// assumes is written in docs/history/FIX-199.md, with Stripe's own words where they say so.
//   §1 every door against every state a plan can be in: what is saved, once, and what is refused
//   §2 every answer Stripe can give: yes, no, silence after doing it, silence after not doing it, and silence to the question too
//   §3 what Stripe tells later: failed, paid, changed and ended, late, twice and in both orders
//   §4 two people at the same moment, the same press twice, and a change that landed while a page was open
//   §5 a membership's plan, the fee somebody covered, the plan's own interval, today's draft invoice, the card link
//   §6 twenty changes at once
//   §7 a pause whose day has come, and a change nobody finished
//   §8 what its money review found: an answer that comes too late, an invoice still to be put away, an old failure, a fee, money during a stop
//   §9 FIX-235: a donor's new card, against every state a gift can be in, every answer Stripe can give, and a Stop or a Pause at the same moment
//   §10 FIX-235: what the donor reads after it: the five answers, whose session it is, and an answer that writes nothing
//   §12 FIX-199, Your page (tests/lib/fix199YourPage.js): looking writes nothing, each button once, a page out of date, whose gift it is, a fresh link, the note and the link they ask for
//   §11 FIX-239: Stripe's answer to a Stop, a Pause, a restart or a new amount starts and never finishes, at each question
//
// HOW IT GOES RED: on main §1 to §5 do (docs/history/FIX-199.md has the counts). Planted: the second read inside the lock taken
// out (§4); Stripe's refusal swallowed (§2); cancel_at_period_end put back (§1). §9 and §10: docs/history/FIX-235.md has what was planted.
// §12: docs/history/FIX-199.md, "PR 2", has the seven that were planted and what each turned red.
"use strict";

const http = require("http");
const PORT = Number(process.env.MATRIX_PORT || 5697), SINK = Number(process.env.SINK_PORT || 5619), MOCK = Number(process.env.STRIPE_MOCK_PORT || 5603);
if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || "localhost")) process.env.DB_SSL = "disable";
Object.assign(process.env, { PORT: String(PORT), BASE: `http://localhost:${PORT}`, DATABASE_URL: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest",
  DISABLE_BACKGROUND_TICKS: "1", DISABLE_RATE_LIMIT: "1", SESSION_CACHE_TTL_MS: "0", TEST_MODE: "1", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: `http://localhost:${SINK}`,
  JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", DEMO_SMTP_FROM: process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev", STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || "sk_test_dummy",
  STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest", STRIPE_API_BASE: `http://localhost:${MOCK}`,
  STEWARD_CREDENTIAL_KEY: process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789" });

const crypto = require("crypto"), bcrypt = require("bcryptjs"), lib = require("stripe")("sk_test_dummy");
const { ok, summary, login, api, q, closeDb, mailTypesOn, untilReady, waitFor, BASE } = require("./helpers");
const { testNow } = require("./clock");
const T = crypto.randomBytes(4).toString("hex"), ORG = "org_f199" + T, SLUG = "f199" + T, ACCT = "acct_f199" + T, PW = "loadtest1234", SYS = "'system:test','test'";
const wait = ms => new Promise(r => setTimeout(r, ms)), secs = () => Math.floor(testNow() / 1000), DAY = 86400;
const sha = s => crypto.createHash("sha256").update(s).digest("hex");
const only = (process.env.F199_ONLY || "").split(",").filter(Boolean), runs = n => !only.length || only.includes(String(n));

// ── the stand-in Stripe ──
const subs = new Map(), invoices = new Map(), asked = [], answered = new Map();
const setups = new Map(), sessions = new Map(), opened = [], charges = [], gates = new Set();   // FIX-235. gates: each is asked about every request, and may hold it, drop it ("drop"), do it and say nothing ("lose"), do it and stop half way through the answer ("half"), stop half way with nothing done ("half-not"), or answer it itself ([status, body])
const how = { write: "ok", read: "ok", slow: 0, hold: null };   // write: ok | no | lost-done | lost-not | busy | broken (both: nothing done yet) | noplan (invoices yes, the plan no). read: ok | down | after (down once a change was sent)
const err = (st, code, message) => [st, { error: { type: st >= 500 ? "api_error" : "invalid_request_error", code, message } }];
const shown = s => ({ ...s, latest_invoice: s.latest_invoice || null });
function write(method, path, b) {
  let m;
  if ((m = /^\/v1\/subscriptions\/([^/?]+)$/.exec(path))) {
    const s = subs.get(m[1]);
    if (!s || (method === "DELETE" && s.status === "canceled")) return err(404, "resource_missing", "No such subscription");
    if (s.status === "canceled") return err(400, "x", "A canceled subscription can only update its cancellation_details and metadata.");
    if (method === "DELETE") { s.status = "canceled"; for (const i of invoices.values()) if (i.subscription === s.id && ["open", "draft"].includes(i.status)) i.auto_advance = false; return [200, shown(s)]; }
    if (b.has("default_payment_method")) s.default_payment_method = b.get("default_payment_method");
    if (b.has("cancel_at_period_end")) s.cancel_at_period_end = b.get("cancel_at_period_end") === "true";
    if (b.get("pause_collection") === "") s.pause_collection = null;
    if (b.has("pause_collection[behavior]")) s.pause_collection = { behavior: b.get("pause_collection[behavior]"), resumes_at: Number(b.get("pause_collection[resumes_at]")) || null };
    if (b.has("items[0][price_data][unit_amount]")) s.items.data[0].price = { currency: "usd", unit_amount: Number(b.get("items[0][price_data][unit_amount]")),
      recurring: { interval: b.get("items[0][price_data][recurring][interval]"), interval_count: Number(b.get("items[0][price_data][recurring][interval_count]")) || 1 } };
    return [200, shown(s)];
  }
  if ((m = /^\/v1\/invoices\/([^/?]+)\/pay$/.exec(path))) {
    const i = invoices.get(m[1]), s = subs.get(i.subscription), pm = s.default_payment_method; if (i.status !== "open") return err(400, "x", "Invoice is " + i.status);
    if (/declined/.test(pm)) return [402, { error: { type: "card_error", code: "card_declined", message: "Your card was declined." } }];
    i.status = "paid"; if (s.status === "past_due") s.status = "active"; charges.push({ sub: s.id, pm, at: secs() }); return [200, i];
  }
  if ((m = /^\/v1\/invoices\/([^/?]+)(\/void)?$/.exec(path))) {
    const i = invoices.get(m[1]); if (!i) return err(404, "resource_missing", "No such invoice");
    if (m[2]) { if (i.status !== "open" || i.processing) return err(400, "x", "You can only void an open invoice with no payment on its way."); i.status = "void";
      const s = subs.get(i.subscription); if (s && s.status === "past_due") s.status = "active"; return [200, i]; }
    if (b.has("auto_advance")) i.auto_advance = b.get("auto_advance") === "true";
    return [200, i];
  }
  return [200, { id: "x_1", object: "thing", url: "https://checkout.stripe.test/x", data: [] }];
}
const b0 = raw => Object.fromEntries(new URLSearchParams(raw));
const mock = http.createServer((rq, rs) => { let raw = ""; rq.on("data", c => { raw += c; }); rq.on("end", async () => {
  const u = new URL(rq.url, "http://x"), say = ([st, o]) => { rs.writeHead(st, { "Content-Type": "application/json" }); rs.end(JSON.stringify(o)); };
  let gate = null; for (const g of [...gates]) gate = (await g(rq.method, u.pathname)) || gate;
  if (gate === "drop") return rs.destroy();
  if (gate === "half" || gate === "half-not") { if (gate === "half" && rq.method !== "GET") write(rq.method, u.pathname, new URLSearchParams(raw)); rs.writeHead(200, { "Content-Type": "application/json", "Content-Length": "900" }); return rs.write('{"id":"x_1",'); }
  if (Array.isArray(gate)) return say(gate);
  if (rq.method === "GET") {
    const cs = /^\/v1\/checkout\/sessions\/([^/]+)$/.exec(u.pathname); if (cs) { const c = sessions.get(cs[1]);   // a session is found only on its own account
      return say(c && c.acct === rq.headers["stripe-account"] ? [200, { ...c.session, setup_intent: u.searchParams.toString().includes("setup_intent") ? setups.get(c.session.setup_intent) || null : c.session.setup_intent }] : err(404, "resource_missing", "No such checkout.session")); }
    const si = /^\/v1\/setup_intents\/([^/]+)$/.exec(u.pathname); if (si) return say([200, setups.get(si[1])]);
    const s = /^\/v1\/subscriptions\/([^/]+)$/.exec(u.pathname), i = /^\/v1\/invoices\/([^/]+)$/.exec(u.pathname), of = (s && s[1]) || u.searchParams.get("subscription");
    const down = how.read === "down" || (how.read === "after" && asked.some(a => a.path.includes(of))), c = /^\/v1\/customers\/([^/]+)$/.exec(u.pathname);
    if ((s || i) && down) return rs.destroy();
    if (i) return say(invoices.has(i[1]) ? [200, invoices.get(i[1])] : err(404, "resource_missing", "No such invoice"));
    if (s) return say(subs.has(s[1]) ? [200, shown(subs.get(s[1]))] : err(404, "resource_missing", "No such subscription"));
    if (u.pathname === "/v1/invoices") return down ? rs.destroy() : say([200, { object: "list", data: [...invoices.values()].filter(i => i.subscription === u.searchParams.get("subscription") && (!u.searchParams.get("status") || i.status === u.searchParams.get("status"))) }]);
    if (c) return say([200, { id: c[1], object: "customer", email: `${c[1].split("_")[1]}.${T}@f199-fixture.org`, name: "Test " + c[1].split("_")[1] }]);
    return say([200, { id: "x_1", object: "list", data: [] }]);
  }
  if (u.pathname === "/v1/checkout/sessions") opened.push(b0(raw));
  const about = /subscriptions|invoices/.test(u.pathname), key = rq.headers["idempotency-key"], b = new URLSearchParams(raw);
  if (about) asked.push({ method: rq.method, path: u.pathname, body: decodeURIComponent(raw), key });
  if (about && how.slow) await wait(how.slow);
  if (about && how.hold) await how.hold;
  if (about && how.write === "no") return say(err(400, "x", "Stripe said no"));
  if (about && how.write === "lost-not") return rs.destroy();
  if (about && how.write === "busy") return say([409, { error: { type: "invalid_request_error", code: "idempotency_key_in_use", message: "There is currently another in-progress request using this Idempotent Key" } }]);
  if (about && how.write === "broken") return say(err(500, "x", "Stripe broke"));
  if (how.write === "noplan" && /subscriptions/.test(u.pathname)) return say(err(400, "x", "Stripe said no"));
  const a = key && answered.has(key) ? answered.get(key) : write(rq.method, u.pathname, b);
  if (key) answered.set(key, a);
  if (gate === "lose" || (about && how.write === "lost-done")) return rs.destroy();
  say(a);
}); });

const MAIL = [];
const sink = http.createServer((rq, rs) => { let b = ""; rq.on("data", d => { b += d; }); rq.on("end", () => { let j = {}; try { j = JSON.parse(b); } catch { /* not json */ }
  if (how.mail === "down") { rs.writeHead(503, { "Content-Type": "application/json" }); return rs.end('{"name":"internal_server_error","message":"down"}'); }
  MAIL.push({ to: [].concat(j.to || []).join(",").toLowerCase(), subject: j.subject, html: String(j.html || "") }); rs.writeHead(200, { "Content-Type": "application/json" }); rs.end(JSON.stringify({ id: "re_" + MAIL.length })); }); });

(async () => {
  console.log("plan-changes (FIX-199)");
  await new Promise(r => sink.listen(SINK, r)); await new Promise(r => mock.listen(MOCK, r));
  require("../server.js"); await untilReady();
  let PC = null; try { PC = require("../server/give/planChanges"); } catch { console.log("  (no server/give/planChanges.js: this is main)"); }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,onboarded_at,emails_enabled,staff_mail_enabled,stripe_account_id,stripe_connected) VALUES ($1,'Harbor Test',$2,1,'active','team','America/New_York',NOW(),NOW(),true,true,$3,true)`, [ORG, SLUG, ACCT]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Dana Reyes','admin')`, ["u_" + T, ORG, `admin.${T}@f199-fixture.org`, bcrypt.hashSync(PW, 4)]);
  await q(`INSERT INTO portal_settings (org_id,enabled) VALUES ($1,true) ON CONFLICT (org_id) DO UPDATE SET enabled=true`, [ORG]);
  await q(`INSERT INTO membership_levels (id,org_id,name,price,term,active) VALUES ($1,$2,'Friend',25,'1_month',true)`, ["ml_" + T, ORG]);
  await mailTypesOn(ORG, "everyone");
  const tok = await login(`admin.${T}@f199-fixture.org`, PW);

  // ── a person, their plan, and Stripe's own copy of it ──
  const D = k => `d_${k}_${T}`, R = k => `rs_${k}_${T}`, S = k => `sub_${k}_${T}`, E = k => `${k}.${T}@f199-fixture.org`;
  const HOW = { active: "active", recovered: "active", past_due: "past_due", recovering: "past_due", paused: "active", canceled: "canceled" };
  async function person(k) { await q(`INSERT INTO donors (id,org_id,name,email,stage,status,person_types,total_giving,gift_count,created_by,created_by_name) VALUES ($1,$2,$3,$4,'steward','active','["donor"]',0,0,${SYS}) ON CONFLICT DO NOTHING`, [D(k), ORG, "Test " + k, E(k)]); }
  async function plan(k, state = "active", x = {}) {
    await person(k);
    await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,stripe_customer_id,amount,interval,status,cover_fee_amount,membership_level_id,first_failed_at,last_failed_at,next_dunning_at,paused_at,resume_at,canceled_at)
      VALUES ($1,$2,$3,$4,$5,$6,'month',$7,$8,$9,${/past_due|recovering/.test(state) ? "NOW(),NOW(),NOW()+interval '3 days'" : "NULL,NULL,NULL"},${state === "paused" ? "NOW()" : "NULL"},$10,${state === "canceled" ? "NOW()" : "NULL"})`,
      [R(k), ORG, D(k), S(k), "cus_" + k + "_" + T, x.amount || 25, state, x.cover || 0, x.level ? "ml_" + T : null, x.resumeAt || null]);
    subs.set(S(k), { id: S(k), object: "subscription", status: HOW[state], cancel_at_period_end: false, customer: "cus_" + k + "_" + T, metadata: {},
      pause_collection: state === "paused" ? { behavior: "void", resumes_at: x.resumeAt ? Math.floor(new Date(x.resumeAt) / 1000) : null } : null,
      items: { data: [{ id: "si_" + k, current_period_end: secs() + 20 * DAY, price: { currency: "usd", unit_amount: Math.round((x.amount || 25) * 100), recurring: { interval: "month", interval_count: x.count || 1 } } }] } });
    if (HOW[state] === "past_due") bill(k, "open");
    if (x.pointer) await q(`INSERT INTO memberships (id,org_id,donor_id,level_id,status,starts_on,joined_on,expires_on,auto_renew_subscription_id) VALUES ($1,$2,$3,$4,'active',CURRENT_DATE,CURRENT_DATE,CURRENT_DATE+20,$5)`, ["m_" + k + T, ORG, D(k), "ml_" + T, R(k)]);
  }
  const bill = (k, status, x = {}) => { const id = `in_${k}_${T}` + (x.n || ""); invoices.set(id, { id, object: "invoice", subscription: S(k), status, auto_advance: true, amount_due: 2500, created: secs(), ...x }); subs.get(S(k)).latest_invoice = id; return id; };
  const row = async k => (await q("SELECT * FROM recurring_subscriptions WHERE id=$1", [R(k)]))[0];
  const logs = async k => (await q("SELECT kind, actor, old_amount::float AS old, new_amount::float AS new FROM recurring_change_log WHERE subscription_id=$1 ORDER BY created_at, id", [R(k)]));
  const lines = async k => (await q("SELECT note, created_by FROM interactions WHERE donor_id=$1 ORDER BY created_at, id", [D(k)]));
  const tasks = async k => (await q("SELECT title FROM tasks WHERE donor_id=$1", [D(k)])).map(t => t.title);
  const mailTo = k => MAIL.filter(m => m.to.includes(E(k)));
  // The portal answers first and sends its email after, so on a busy machine a look at a fixed moment is too early. Wait for the
  // email itself, then look for a second one as before. One that never comes is still red, after ten seconds.
  const mailCame = (...ks) => waitFor(() => ks.every(k => mailTo(k).length > 0));
  // What Steward says and what Stripe will do are the same thing.
  async function agree(k) {
    const r = await row(k), s = subs.get(S(k)), bad = [];
    if ((r.status === "canceled") !== (s.status === "canceled")) bad.push(`Steward ${r.status}, Stripe ${s.status}${s.cancel_at_period_end ? " until the period ends" : ""}`);
    if (r.status !== "canceled" && (r.status === "paused") !== !!s.pause_collection) bad.push(`Steward ${r.status}, Stripe's pause ${JSON.stringify(s.pause_collection)}`);
    if (r.status !== "canceled" && Math.round(Number(r.amount) * 100) !== s.items.data[0].price.unit_amount) bad.push(`Steward $${r.amount}, Stripe ${s.items.data[0].price.unit_amount} cents`);
    if (["canceled", "paused"].includes(r.status)) { if ([...invoices.values()].some(i => i.subscription === s.id && ["open", "draft"].includes(i.status) && i.auto_advance)) bad.push("an invoice is still being tried"); if (r.next_dunning_at) bad.push("a late-card email is due"); }
    if ((r.status === "canceled") !== !!r.canceled_at) bad.push("stop date " + r.canceled_at);
    if (r.pending_change) bad.push("still pending: " + JSON.stringify(r.pending_change).slice(0, 80));
    return bad;
  }

  // ── the four doors ──
  const cookies = new Map();
  async function portal(k, path, body = {}) {
    if (!cookies.has(k)) { const t = "p" + k + T; await q(`INSERT INTO portal_sessions (id,org_id,email,token_hash,expires_at) VALUES ($1,$2,$3,$4,NOW()+interval '1 day')`, ["ps_" + k + T, ORG, E(k), sha(t)]); cookies.set(k, t); }
    const r = await fetch(`${BASE}/portal/${SLUG}/recurring/${R(k)}/${path}`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: "steward_portal=" + cookies.get(k) }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }
  const staff = (k, path, body = {}) => api("POST", `/recurring/subs/${R(k)}/${path}`, tok, body);
  const YOU = require("./lib/fix199YourPage")({ BASE, SLUG, D, R, q, sha, T, ORG, ok, api, tok, plan, bill, row, logs, lines, tasks, mailTo, agree, subs, invoices, S, E, ACCT, PC, how, MAIL, wait, waitFor, staff, person, gates, setups, opened, asked, portal, DAY, secs, portalCookie: async k => { await portal(k, "none"); return "steward_portal=" + cookies.get(k); }, fire: (...a) => fire(...a) });
  const youCookie = k => YOU.cookieOf(k), renewOff = k => YOU.press(k, "stop");   // as a donor does it: the page is opened, and its button pressed
  const yourPage = async (k, qs = "") => (await fetch(`${BASE}/you/${SLUG}${qs}`, { headers: { Cookie: await youCookie(k) } })).text();
  let np = 0;
  async function proposal(k, kind, x = {}) {
    const t = "prop" + (++np) + T + "x".repeat(20);
    await q(`INSERT INTO recurring_proposals (id,org_id,donor_id,subscription_id,kind,proposed_amount,proposed_interval,token_hash,expires_at,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW()+interval '7 days',${SYS})`, [`rp_${np}_${T}`, ORG, D(k), R(k), kind, x.amount || null, x.interval || null, sha(t)]);
    const r = await fetch(`${BASE}/recurring/proposal/confirm`, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "token=" + t });
    return { status: r.status, text: await r.text() };
  }
  const fire = async (type, object, x = {}) => { const payload = JSON.stringify({ account: ACCT, id: x.id || `evt_${crypto.randomBytes(6).toString("hex")}`, type, created: x.at || secs(), data: { object } });
    const r = await fetch(BASE + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": lib.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET }) }, body: payload }); return r.status; };
  const invoiceEvent = (k, type, x = {}) => fire("invoice." + type, { id: `in_${k}_${T}` + (x.n || ""), object: "invoice", billing_reason: "subscription_cycle", subscription: S(k), customer: "cus_" + k + "_" + T, amount_due: x.cents || 2500, amount_paid: type === "payment_succeeded" ? x.cents || 2500 : 0,
    created: x.made || secs(), customer_email: E(k), customer_name: "Test " + k, lines: { data: [] }, ...(x.paidAt ? { status_transitions: { paid_at: x.paidAt } } : {}) }, x);
  const paid = (k, cents = 2500) => fire("payment_intent.succeeded", { id: `pi_${k}_${T}_${cents}`, object: "payment_intent", metadata: {}, amount_received: cents, customer: "cus_" + k + "_" + T });
  const tellSub = (k, type, x = {}) => fire("customer.subscription." + type, JSON.parse(JSON.stringify({ ...subs.get(S(k)), ...(x.as || {}) })), x);

  // ═══ §1 ═══
  if (runs(1)) {
    const STATES = ["active", "recovered", "past_due", "recovering", "paused", "canceled"], RUN = ["active", "recovered"], LATE = ["past_due", "recovering"];
    const PRESS = [
      ["portal", "stop", k => portal(k, "cancel"), [...RUN, ...LATE, "paused"], ["canceled"]],
      ["portal", "pause", k => portal(k, "pause"), [...RUN, ...LATE], ["paused"]],
      ["portal", "resume", k => portal(k, "resume"), ["paused"], RUN],
      ["portal", "amount", k => portal(k, "amount", { amountCents: 4000 }), [...RUN, "paused"], []],
      ["staff", "stop", k => staff(k, "cancel"), [...RUN, ...LATE, "paused"], ["canceled"]],
      ["staff", "pause", k => staff(k, "pause"), RUN, ["paused"]],
      ["staff", "resume", k => staff(k, "resume"), ["paused"], RUN],
      ["proposal", "amount", k => proposal(k, "amount", { amount: 40 }), [...RUN, ...LATE, "paused"], []],
      ["you", "stop", k => renewOff(k), [...RUN, ...LATE, "paused"], ["canceled"]],
    ];
    const END = { stop: "canceled", pause: "paused", resume: "active" }, KIND = { stop: "canceled_voluntary", pause: "paused", resume: "resumed", amount: "amount_up" };
    for (const [door, act, press, from, already] of PRESS) {
      const wrong = [];
      await Promise.all(STATES.map(async state => {
        const k = `s1${door.slice(0, 2)}${act}${state}`.replace(/_/g, ""); await plan(k, state, door === "you" ? { level: true, pointer: true } : {});
        const r = await press(k), after = await row(k), l = await lines(k), g = await logs(k), a = await agree(k), says = x => wrong.push(`${state}: ${x}`);
        const saved = door === "you" ? r.saved : r.status === 200;
        if (a.length) says(a.join("; "));
        if (from.includes(state)) {
          if (!saved) says(`answered ${r.status} ${JSON.stringify(r.body || r.to || "")}`);
          if (END[act] && after.status !== END[act]) says("is " + after.status);
          if (g.length !== 1 || g[0].kind !== KIND[act]) says("log " + JSON.stringify(g));
          if (l.length !== 1 || !l[0].created_by) says("timeline " + JSON.stringify(l));
          await mailCame(k); await wait(300); if (mailTo(k).length !== 1) says("mail " + mailTo(k).length);
        } else {
          if (already.includes(state) !== saved) says(`answered ${r.status}`);
          if (after.status !== state || Number(after.amount) !== 25) says(`became ${after.status} $${after.amount}`);
          if (g.length || l.length) says(`log ${g.length}, timeline ${l.length}`);
        }
      }));
      ok(`§1 ${door}, ${act}: ${from.length} states change it once and it agrees with Stripe, the other ${6 - from.length} change nothing`, !wrong.length, wrong);
    }
  }

  // ═══ §2 ═══
  if (runs(2)) {
    const PRESS = [["portal stop", "active", k => portal(k, "cancel")], ["portal pause", "active", k => portal(k, "pause")], ["portal resume", "paused", k => portal(k, "resume")], ["portal amount", "active", k => portal(k, "amount", { amountCents: 4000 })],
      ["staff stop", "past_due", k => staff(k, "cancel")], ["staff pause", "active", k => staff(k, "pause")], ["staff resume", "paused", k => staff(k, "resume")], ["proposal amount", "active", k => proposal(k, "amount", { amount: 40 })], ["you stop", "active", k => renewOff(k)]];
    const savedBy = r => r.saved !== undefined ? r.saved : r.status === 200;
    for (const [answer, set, doors] of [["Stripe says no", { write: "no" }, "no"], ["no answer, and it was done", { write: "lost-done" }, "yes"], ["no answer, and it wasn't", { write: "lost-not" }, "no"], ["no answer to anything", { write: "lost-done", read: "after" }, "later"]]) {
      const wrong = [], made = [];
      for (const [i, [name, state, press]] of PRESS.entries()) { const k = `s2${doors}${set.write.replace("-", "")}${i}`; await plan(k, state, name === "you stop" ? { level: true, pointer: true } : {}); made.push([k, name, state, press]); }
      Object.assign(how, set);
      const got = await Promise.all(made.map(([k, , , press]) => press(k)));
      if (doors !== "later") { Object.assign(how, { write: "ok", read: "ok" }); if (doors === "yes") await mailCame(...made.map(([k]) => k)); await wait(400); }
      for (const [i, [k, name, state]] of made.entries()) {
        const r = await row(k), a = doors === "later" ? [] : await agree(k), g = (await logs(k)).length, l = (await lines(k)).length, m = mailTo(k).length, n = doors === "yes" ? 1 : 0;
        if (savedBy(got[i]) !== (doors === "yes")) wrong.push(`${name}: answered ${got[i].status} ${got[i].to || JSON.stringify(got[i].body || "")}`);
        if (doors !== "yes" && (r.status !== state || Number(r.amount) !== 25)) wrong.push(`${name}: became ${r.status} $${r.amount}`);
        if (a.length) wrong.push(`${name}: ${a.join("; ")}`);
        if (g !== n || l !== n || m !== n) wrong.push(`${name}: log ${g}, timeline ${l}, mail ${m}`);
        if (doors === "later" && !r.pending_change) wrong.push(`${name}: nothing kept to settle`);
      }
      ok(`§2 ${answer}: ${{ yes: "it is saved, once, with its email", no: "nothing is saved and nobody is told it was", later: "nobody is told either way, and it waits" }[doors]}`, !wrong.length, wrong);
      if (doors === "later" && PC) {
        const [k0, , , press0] = made[0], again = await press0(k0); ok("§2 while it waits, another press says so and asks Stripe for nothing new", again.status === 503 && /no need to press again/.test(again.body.message), again);
        Object.assign(how, { write: "ok", read: "ok" });
        await PC.settleDue({ orgId: ORG, olderThanMs: 0 }); await mailCame(...made.map(([k]) => k)); await wait(500);
        const bad = []; for (const [k, name] of made) { const a = await agree(k), g = (await logs(k)).length, l = (await lines(k)).length, m = mailTo(k).length; if (a.length || g !== 1 || l !== 1 || m !== 1) bad.push(`${name}: ${a.join("; ")} log ${g}, timeline ${l}, mail ${m}`); }
        ok("§2 Stripe answers again: each is finished, once, with its email", !bad.length, bad);
        await PC.settleDue({ orgId: ORG, olderThanMs: 0 }); ok("§2 and settling again finds nothing to do", (await logs(k0)).length === 1);
      }
      Object.assign(how, { write: "ok", read: "ok" });
    }
    await plan("ended", "active"); subs.get(S("ended")).status = "canceled"; const r = await staff("ended", "cancel");
    ok("§2 already ended in Stripe is a success", r.status === 200 && (await row("ended")).status === "canceled" && (await logs("ended")).length === 1, r);
    await plan("noinv", "past_due"); invoices.get(`in_noinv_${T}`).processing = true; const v = await portal("noinv", "pause");
    ok("§2 a late gift whose payment can't be called off isn't paused, and says so", v.status !== 200 && (await row("noinv")).status === "past_due" && !(await agree("noinv")).length && /still being tried/.test(v.body.message || ""), v);
  }

  // ═══ §3 ═══
  if (runs(3)) {
    const before = secs() - 60;
    // stopped
    await plan("st", "past_due"); await portal("st", "cancel"); const gone = (await row("st")).canceled_at;
    for (const n of ["", "b", "b"]) await invoiceEvent("st", "payment_failed", { made: before, n, id: n ? "evt_stb" + T : undefined });
    await tellSub("st", "updated", { as: { status: "active" } }); await tellSub("st", "deleted"); await tellSub("st", "deleted");
    let r = await row("st");
    ok("§3 stopped, then Stripe tells of failures, a change and the end: it stays stopped, with its day, and no email is due", r.status === "canceled" && String(r.canceled_at) === String(gone) && !r.next_dunning_at && Number(r.amount) === 25, r);
    ok("§3 one loss, voluntary", (await logs("st")).map(x => x.kind).join() === "canceled_voluntary", await logs("st"));
    await wait(1100); await paid("st"); await invoiceEvent("st", "payment_succeeded", { id: "evt_stp" + T }); await invoiceEvent("st", "payment_succeeded", { id: "evt_stp2" + T }); await wait(300);
    const t = (await tasks("st")).filter(x => /arrived after/.test(x));
    ok("§3 money that came anyway is saved, and staff get one task", (await q("SELECT COUNT(*)::int n FROM gifts WHERE donor_id=$1", [D("st")]))[0].n === 1 && t.length === 1 && t[0] === "A $25 payment arrived after Test st stopped their gift. Check it in Stripe and decide whether to give it back." && (await row("st")).status === "canceled", t);
    await plan("st2", "active"); await wait(1100); const was = secs() - 5; await staff("st2", "cancel"); await invoiceEvent("st2", "payment_succeeded", { paidAt: was, made: was });
    ok("§3 a payment from before the stop, told after it, is no task", !(await tasks("st2")).some(x => /arrived after/.test(x)), await tasks("st2"));
    // the end told while the stop is still being answered
    await plan("mid", "past_due"); let go; how.hold = new Promise(z => { go = z; }); const p = staff("mid", "cancel"); await wait(300); await tellSub("mid", "deleted", { as: { status: "canceled" } }); go(); how.hold = null; const pr = await p; await wait(300);
    ok("§3 Stripe tells of the end before Steward has saved the stop: one loss, voluntary, one email", pr.status === 200 && (await logs("mid")).map(x => x.kind).join() === "canceled_voluntary" && !(await agree("mid")).length && mailTo("mid").length === 1 && (await lines("mid")).length === 1, { pr, logs: await logs("mid"), a: await agree("mid"), l: await lines("mid") });
    await plan("inv", "past_due"); subs.get(S("inv")).status = "canceled"; await Promise.all([tellSub("inv", "deleted"), tellSub("inv", "deleted")]);
    ok("§3 a card that never worked still ends as an involuntary loss, once", (await logs("inv")).map(x => x.kind).join() === "canceled_involuntary" && !(await agree("inv")).filter(x => !/invoice/.test(x)).length, await logs("inv"));
    // paused
    await plan("pa", "active"); await portal("pa", "pause"); await paid("pa"); await invoiceEvent("pa", "payment_succeeded"); await invoiceEvent("pa", "payment_failed", { made: before, n: "o" }); await invoiceEvent("pa", "payment_failed", { made: secs() + 5, n: "n" }); await tellSub("pa", "updated", { as: { pause_collection: null } });
    ok("§3 paused on the day it charges, and the charge goes through: the gift is saved and the pause stays", (await row("pa")).status === "paused" && !(await agree("pa")).length && (await q("SELECT COUNT(*)::int n FROM gifts WHERE donor_id=$1", [D("pa")]))[0].n === 1 && (await logs("pa")).length === 1, { r: (await row("pa")).status, l: await logs("pa") });
    how.read = "down"; const down = await invoiceEvent("pa", "payment_succeeded", { id: "evt_pad" + T, n: "z" }); how.read = "ok";
    ok("§3 when Stripe can't say whether it is still paused, the pause stays and the event is asked for again", down === 500 && (await row("pa")).status === "paused", down);
    subs.get(S("pa")).pause_collection = null; const again = await invoiceEvent("pa", "payment_succeeded", { id: "evt_pad" + T, n: "z" });
    ok("§3 told again once the pause is over: it runs", again === 200 && (await row("pa")).status === "active" && (await logs("pa")).map(x => x.kind).join() === "paused,resumed", await logs("pa"));
    // FIX-184: a pause with a day to start again says that day in words, in the email, on the timeline and to staff. Red on 80657c71: "2027-02-01".
    const till = require("./clock").dayOffset(40), words = (await import("../shared/displayDate.js")).displayDate(till), RAW = /\d{4}-\d{2}-\d{2}/, text = m => m.html.replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, " ");
    await q("UPDATE users SET notify_portfolio_gifts=true WHERE id=$1", ["u_" + T]);   // she asked to hear
    await plan("dp", "active"); await plan("ds", "active"); await portal("dp", "pause", { resumeDate: till }); await staff("ds", "pause", { resumeAt: till });
    const alert = () => MAIL.filter(m => m.to.includes(`admin.${T}@`) && m.html.includes("Test dp"));
    await mailCame("dp", "ds"); await waitFor(() => alert().length > 0);
    const told = { portal: mailTo("dp").map(text), staff: mailTo("ds").map(text), alert: alert().map(text), line: (await lines("dp")).map(l => l.note), staffLine: (await lines("ds")).map(l => l.note) };
    ok("§3 a pause until a day says the day in words to the donor, on the timeline and to staff, whoever paused it", Object.values(told).every(x => x.length === 1 && x[0].includes(words) && !RAW.test(x[0])), { words, told: Object.fromEntries(Object.entries(told).map(([n, x]) => [n, x.map(v => (v.match(/.{0,50}(\d{4}-\d\d-\d\d|resume|until).{0,40}/) || [v.slice(0, 80)])[0])])) });
    await q("UPDATE users SET notify_portfolio_gifts=false WHERE id=$1", ["u_" + T]);
    await plan("lp", "past_due"); await portal("lp", "pause"); await tellSub("lp", "updated"); await invoiceEvent("lp", "payment_failed", { made: before }); await wait(300);
    ok("§3 a late gift that is paused: its open invoice is voided first, and nobody hears that their card worked", !(await agree("lp")).length && (await row("lp")).status === "paused" && invoices.get(`in_lp_${T}`).status === "void" && !mailTo("lp").some(m => /all set/.test(m.subject)) && asked.findIndex(a => a.path.includes(`in_lp_${T}/void`)) < asked.findIndex(a => a.path.includes(S("lp")) && a.body.includes("pause_collection")), mailTo("lp"));
    // running still behaves
    await plan("ru", "active"); await invoiceEvent("ru", "payment_failed", { cents: 2400 }); r = await row("ru"); const m1 = r.status; await invoiceEvent("ru", "payment_succeeded", { n: "y" }); await tellSub("ru", "updated"); await wait(300);
    ok("§3 a running gift still goes late, keeps its own amount, and recovers once", m1 === "past_due" && Number(r.amount) === 25 && (await row("ru")).status === "recovered" && (await logs("ru")).length === 1 && mailTo("ru").length === 1, { m1, amount: r.amount, l: await logs("ru") });
    await plan("am", "active"); await portal("am", "amount", { amountCents: 4000 }); await tellSub("am", "updated"); await tellSub("am", "updated", { at: secs() - 30, as: { items: { data: [{ id: "si", price: { unit_amount: 2500, currency: "usd" } }] } } });
    ok("§3 an older message about the amount doesn't put the old amount back", Number((await row("am")).amount) === 40 && (await logs("am")).length === 1, await logs("am"));
    await plan("du", "past_due"); await q("UPDATE recurring_subscriptions SET next_dunning_at=NOW()-interval '1 minute' WHERE id=$1", [R("du")]);
    let sent; const gate = new Promise(z => { sent = z; }); const real = MAIL.push; MAIL.push = function (m) { if (m.to.includes(E("du")) && sent) { sent(); sent = null; } return real.apply(this, [m]); };
    const dun = api("POST", "/recurring/process-dunning", tok, {}); await Promise.race([gate, wait(4000)]); await staff("du", "cancel"); await dun; MAIL.push = real;
    ok("§3 stopped while its late-card email was going out: it stays stopped", (await row("du")).status === "canceled" && !(await agree("du")).length, await agree("du"));
  }

  // ═══ §4 ═══
  if (runs(4)) {
    const both = async (k, a, b) => { how.slow = 400; const x = a(); await wait(120); const y = b(); const out = [await x, await y]; how.slow = 0; await wait(300); return out; };
    await plan("ra", "paused"); let [a, b] = await both("ra", () => portal("ra", "cancel"), () => staff("ra", "resume"));
    ok("§4 staff press Resume as the donor stops: it is stopped, and staff are told who changed it", a.status === 200 && b.status === 409 && b.body.message === "Test ra just changed this gift. It is now stopped. Nothing you pressed was saved." && !(await agree("ra")).length && (await row("ra")).status === "canceled", { b, a: await agree("ra") });
    await plan("rb", "active"); [a, b] = await both("rb", () => staff("rb", "pause"), () => portal("rb", "amount", { amountCents: 4000 }));
    ok("§4 the donor changes the amount as staff pause: nothing they pressed is saved, and it says so", a.status === 200 && b.status === 409 && /^Nothing you pressed was saved\./.test(b.body.message || "") && Number((await row("rb")).amount) === 25 && !(await agree("rb")).length, b);
    await plan("rc", "active"); [a, b] = await both("rc", () => staff("rc", "pause"), () => portal("rc", "cancel"));
    ok("§4 a donor's own stop always goes through", b.status === 200 && (await row("rc")).status === "canceled" && !(await agree("rc")).length, b);
    await plan("rd", "active"); [a, b] = await both("rd", () => portal("rd", "amount", { amountCents: 4000 }), () => portal("rd", "amount", { amountCents: 4000 })); await mailCame("rd"); await wait(300);
    ok("§4 the same new amount pressed twice: saved twice, written and emailed once", a.status === 200 && b.status === 200 && (await lines("rd")).length === 1 && (await logs("rd")).length === 1 && mailTo("rd").length === 1 && asked.filter(x => x.path.includes(S("rd"))).length === 1, await lines("rd"));
    await plan("re", "active"); [a, b] = await both("re", () => staff("re", "cancel"), () => staff("re", "cancel"));
    ok("§4 staff press Stop twice: one loss, one line, one email", a.status === 200 && b.status === 200 && (await lines("re")).length === 1 && (await logs("re")).length === 1 && mailTo("re").length === 1, { l: await lines("re"), g: await logs("re") });
    await plan("rf", "active"); await portal("rf", "amount", { amountCents: 4000 }); b = await staff("rf", "pause", { seen: { status: "active", amount: 25 } });
    ok("§4 a page opened before the amount changed: staff are told, and nothing is paused", b.status === 409 && b.body.message === "Test rf just changed this gift. It is now $40 a month. Nothing you pressed was saved." && (await row("rf")).status === "active", b);
    await plan("rg", "active"); [a, b] = await both("rg", () => staff("rg", "cancel"), () => proposal("rg", "amount", { amount: 40 }));
    ok("§4 a proposal confirmed as staff stop the gift changes nothing", b.status === 409 && !(await agree("rg")).length && Number((await row("rg")).amount) === 25, b.status);
    // Something else saves the plan between a press reading it and keeping what it asks: the plan's row is held until the press is waiting for it.
    const under = async (k, set, press) => {
      const c = new (require("pg").Client)({ connectionString: process.env.DATABASE_URL }); await c.connect();
      try {
        await c.query("BEGIN"); await c.query(`UPDATE recurring_subscriptions SET ${set} WHERE id=$1`, [R(k)]); const pr = press(); let met = false;
        for (let i = 0; i < 100 && !met; i++) { await wait(30); met = (await q("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'UPDATE recurring_subscriptions SET pending_change%'")).length > 0; }
        await c.query("COMMIT"); const out = await pr; await wait(300); return { ...out, met };
      } finally { await c.end(); }
    };
    const EMAILED = "status='recovering', dunning_step=1, next_dunning_at=NOW()+interval '3 days'", FAILED = "status='past_due', next_dunning_at=NOW()+interval '3 days'", bad = [];
    for (const [k, from, set, press, at] of [["mid-a", "past_due", EMAILED, () => staff("mid-a", "cancel"), "canceled"], ["mid-b", "past_due", EMAILED, () => portal("mid-b", "cancel"), "canceled"], 
      ["mid-d", "past_due", EMAILED, () => portal("mid-d", "pause"), "paused"], ["mid-e", "active", FAILED, () => staff("mid-e", "cancel"), "canceled"], ["mid-f", "active", "amount=40", () => portal("mid-f", "cancel"), "canceled"], ["mid-g", "paused", "status='active', paused_at=NULL", () => portal("mid-g", "cancel"), "canceled"]]) {
      await plan(k, from); if (k === "mid-f") subs.get(S(k)).items.data[0].price.unit_amount = 4000; const r = await under(k, set, press); if (r.status === 200) await mailCame(k); const now = await row(k), l = await logs(k), dis = await agree(k);
      if (!r.met || r.status !== 200 || now.status !== at || l.length !== 1 || (await lines(k)).length !== 1 || mailTo(k).length !== 1 || dis.length) bad.push([k, r.met, r.status, r.body.message, now.status, l, dis, await lines(k), mailTo(k).map(m => m.subject)]);
    }
    ok("§4 a late-card email, a failed card or a message from Stripe is saved in the instant of a press: a stop still goes through, and so does a pause of a late gift, once", !bad.length, bad);
    await plan("mid-h", "active"); const hh = await under("mid-h", "status='paused', paused_at=NOW()", () => staff("mid-h", "cancel")); await plan("mid-i", "active"); const ii = await under("mid-i", "amount=40", () => staff("mid-i", "cancel"));
    ok("§4 a pause or a new amount in that instant is still a change staff are told of, and nothing is stopped", hh.met && ii.met && hh.status === 409 && ii.status === 409 && (await row("mid-h")).status === "paused" && (await row("mid-i")).status === "active" && !(await row("mid-i")).pending_change && /\$40 a month/.test(ii.body.message), [hh, ii]);
    // Stripe says no, and the late-card email was saved while it was being asked.
    const no = []; let go;
    for (const [k, act, at] of [["mid-j", "cancel", "recovering"], ["mid-k", "pause", "active"]]) {
      await plan(k, "past_due"); how.write = act === "pause" ? "noplan" : "no"; how.hold = new Promise(z => { go = z; }); const pr = portal(k, act); await wait(400); await q(`UPDATE recurring_subscriptions SET ${EMAILED} WHERE id=$1`, [R(k)]); go(); how.hold = null; const r = await pr; how.write = "ok"; await wait(200);
      const now = await row(k); if (r.status !== 502 || now.status !== at || now.pending_change || (at === "active" && now.next_dunning_at)) no.push([k, r.status, r.body.message, now.status, now.pending_change]);
    }
    ok("§4 refused by Stripe while a late-card email was going out: it is let go at once, and a gift whose unpaid invoice went isn't late", !no.length, no);
    ok("§4 every change sent to Stripe carried a key of its own", asked.filter(x => /f199|_/.test(x.path) && x.method !== "GET" && !x.key).length === 0);
  }

  // ═══ §5 ═══
  if (runs(5)) {
    await plan("me", "active", { level: true, pointer: true });
    const m1 = await portal("me", "amount", { amountCents: 500 }), m2 = await proposal("me", "amount", { amount: 5 }), m3 = await api("POST", "/recurring/proposals", tok, { donorId: D("me"), subId: R("me"), kind: "amount", amountCents: 500 }), m4 = await proposal("me", "frequency", { interval: "year" });
    ok("§5 a membership's plan can't be repriced at any door", [m1, m2, m3, m4].every(x => x.status === 409) && Number((await row("me")).amount) === 25 && !(await agree("me")).length, [m1, m2.status, m3, m4.status]);
    await portal("me", "cancel"); const [ms] = await q("SELECT status, auto_renew_subscription_id AS sub, expires_on::date > CURRENT_DATE AS left FROM memberships WHERE donor_id=$1", [D("me")]), page = await yourPage("me");
    ok("§5 stopped in the portal: Your page no longer says it renews, and the time paid for stays", ms.sub === null && ms.status === "active" && ms.left && !/Friend membership renews/.test(page) && /Friend membership/.test(page), ms);
    await plan("mf", "active", { level: true, pointer: true }); const fm = (await YOU.get(YOU.at("mf", "stop"), await youCookie("mf"))).note; how.write = "no"; const y = await YOU.send("mf", "stop", fm); how.write = "ok"; const said = await yourPage("mf", y.to.replace(/^[^?]*/, ""));
    ok("§5 renewal turned off while Stripe says no: the page says it wasn't saved, and offers it again", /That was not saved/.test(said) && !/Saved\./.test(said) && /Turn off automatic renewal/.test(said), y.to);
    await plan("fe", "active", { amount: 26, cover: 1 }); await portal("fe", "amount", { amountCents: 1000 }); await paid("fe", 1000); const [g] = await q("SELECT amount::float, COALESCE(cover_fee_amount,0)::float AS fee FROM gifts WHERE donor_id=$1", [D("fe")]);
    ok("§5 a new amount is the whole gift: the next one says no part of it covers the fee", g && g.amount === 10 && g.fee === 0, g);
    await plan("qu", "active", { count: 3 }); await portal("qu", "amount", { amountCents: 4000 });
    ok("§5 a gift every three months keeps its three months", subs.get(S("qu")).items.data[0].price.recurring.interval_count === 3 && !(await agree("qu")).length, subs.get(S("qu")).items.data[0].price);
    await plan("dr", "active"); const draft = bill("dr", "draft"), am = await portal("dr", "amount", { amountCents: 4000 });
    ok("§5 today's draft keeps the old amount, and the answer says the first day of the new one", am.status === 200 && /^\d{4}-\d\d-\d\d$/.test(am.body.firstOn || "") && /\$25/.test(am.body.message || "") && invoices.get(draft).amount_due === 2500, am.body);
    await portal("dr", "pause"); ok("§5 a pause holds today's draft too", !(await agree("dr")).length, await agree("dr"));
    for (const [c, why] of [[499, "under the smallest"], [10000001, "over $100,000"], [2500.5, "part of a cent"]]) { await plan("lim" + why.length, "active"); const x = await portal("lim" + why.length, "amount", { amountCents: c }); ok(`§5 an amount ${why} is refused`, x.status === 400); }
    await plan("ca", "active"); const u = (await portal("ca", "update-card")).body.url, path = u && new URL(u).pathname.replace(/^\/api/, "") + new URL(u).search; const live = await fetch(BASE + path, { redirect: "manual" }); await staff("ca", "cancel");
    const dead = await fetch(BASE + path, { redirect: "manual" }), txt = await dead.text(), pc = await portal("ca", "update-card"), cp = await proposal("ca", "card_update");
    ok("§5 the card link of a stopped gift says so, and opens nothing", live.status === 303 && dead.status !== 303 && /This gift has stopped, so there is no card to change\./.test(txt) && pc.status === 409 && cp.status === 409 && /no card to change/.test(cp.text), [live.status, dead.status, pc.status, cp.status]);
  }

  // ═══ §6 ═══
  if (runs(6)) {
    const ks = Array.from({ length: 20 }, (_, i) => "tw" + i); for (const k of ks) { await plan(k, "active"); await portal(k, "nothing"); }
    how.slow = 1500; const t0 = performance.now(), all = Promise.all(ks.map(k => portal(k, "cancel"))); await wait(700);
    const t1 = performance.now(), other = await api("GET", "/recurring/roster", tok), ms = performance.now() - t1; const got = await all, took = performance.now() - t0; how.slow = 0;
    const bad = []; for (const k of ks) { const a = await agree(k); if (a.length || (await logs(k)).length !== 1) bad.push(k + a.join()); }
    ok(`§6 twenty stops at once are twenty stops (${Math.round(took)} ms with a Stripe that takes 1,500)`, got.every(r => r.status === 200) && !bad.length && took < 8000, { got: got.map(r => r.status), bad, took });
    ok(`§6 and another page opens meanwhile (${Math.round(ms)} ms)`, other.status === 200 && ms < 1000, ms);
  }

  // ═══ §7 ═══
  if (runs(7) && PC) {
    const past = new Date(testNow() - 3600e3).toISOString();
    await plan("d1", "paused", { resumeAt: past }); await plan("d2", "paused", { resumeAt: past }); await plan("d3", "paused", { resumeAt: past }); subs.get(S("d1")).pause_collection = null; subs.get(S("d3")).pause_collection = null;
    await tellSub("d3", "updated"); const byEvent = (await row("d3")).status;
    await PC.settleDue({ orgId: ORG }); await PC.settleDue({ orgId: ORG });
    ok("§7 the day has come and Stripe has started it: it says running, once, by the message or by the job", byEvent === "active" && (await row("d1")).status === "active" && (await logs("d1")).length === 1 && (await logs("d3")).length === 1 && !(await agree("d1")).length, [byEvent, (await row("d1")).status]);
    ok("§7 Stripe still has it paused: so does Steward", (await row("d2")).status === "paused" && !(await logs("d2")).length);
    how.read = "down"; await plan("d4", "paused", { resumeAt: past }); await PC.settleDue({ orgId: ORG }); how.read = "ok"; ok("§7 Stripe can't be asked: nothing changes", (await row("d4")).status === "paused");
    await plan("vo", "past_due"); invoices.get(`in_vo_${T}`).processing = true; const r = await portal("vo", "cancel"), open = (await row("vo")).pending_change; invoices.get(`in_vo_${T}`).processing = false; await PC.settleDue({ orgId: ORG, olderThanMs: 0 });
    ok("§7 a stop whose last invoice couldn't be voided is a stop, and the job voids it later", r.status === 200 && open && open.action === "clean" && invoices.get(`in_vo_${T}`).status === "void" && !(await row("vo")).pending_change, open);
  }

  // ═══ §8 ═══
  if (runs(8) && PC) {
    const does = { pause: s => { s.pause_collection = { behavior: "void", resumes_at: null }; }, cancel: s => { s.status = "canceled"; } };
    const late = async (k, at, act, set) => { await plan(k, at); Object.assign(how, set); const r = await portal(k, act); const second = await portal(k, act); Object.assign(how, { write: "ok", read: "ok", slow: 0 });
      const held = (await row(k)).pending_change; does[act](subs.get(S(k))); await tellSub(k, act === "cancel" ? "deleted" : "updated"); await PC.settleDue({ orgId: ORG, olderThanMs: 0 }); await mailCame(k); await wait(300);
      const a = await agree(k), g = (await logs(k)).map(x => x.kind).join(), m = mailTo(k).length, t = await tasks(k);
      return r.status === 503 && second.status === 503 && /no need to press again/.test(r.body.message || "") && held && held.action !== "clean" && !a.length && g === (act === "cancel" ? "canceled_voluntary" : "paused") && m === 1 && !t.some(x => /card failed/.test(x)) ? null : { k, r, second, held, a, g, m, t }; };
    const bad = [];
    for (const write of ["busy", "broken"]) for (const [act, at] of [["pause", "active"], ["cancel", "past_due"]]) bad.push(await late("la" + write + act, at, act, { write }));
    const askMs = PC.LIMITS && PC.LIMITS.askMs; if (askMs) PC.LIMITS.askMs = 300;
    for (const [act, at] of [["pause", "active"], ["cancel", "past_due"]]) bad.push(await late("laslow" + act, at, act, { write: "lost-not", slow: 700 }));
    if (askMs) PC.LIMITS.askMs = askMs;
    ok("§8 Stripe does it only after Steward gave up waiting: \"can't tell yet\", at the first press and the second, and then it is saved, once, with its email", !bad.filter(Boolean).length, bad.filter(Boolean));
    await plan("nv", "active"); how.write = "busy"; await portal("nv", "pause"); how.write = "ok"; await PC.settleDue({ orgId: ORG, olderThanMs: 0 });
    ok("§8 and when Stripe never does it, the job lets it go", (await row("nv")).status === "active" && !(await agree("nv")).length && !(await logs("nv")).length, await agree("nv"));

    // an invoice of a paused gift that is still to be put away outlives whatever is pressed next
    const wrong = [];
    for (const [n, press, by] of [["amount", k => portal(k, "amount", { amountCents: 4000 }), "no"], ["resume", k => portal(k, "resume"), "no"], ["later", k => portal(k, "amount", { amountCents: 4000 }), "busy"], ["saved", k => portal(k, "amount", { amountCents: 4000 }), "lost"]]) {
      const k = "cl" + n; await plan(k, "paused"); const inv = bill(k, "open"); invoices.get(inv).processing = true;
      await q("UPDATE recurring_subscriptions SET pending_change=$2::jsonb WHERE id=$1", [R(k), JSON.stringify({ action: "clean", key: "chg_x" + k, tries: 1, at: new Date(testNow()).toISOString() })]);
      Object.assign(how, by === "lost" ? { write: "lost-done", read: "after" } : { write: by }); const r = await press(k); Object.assign(how, { write: "ok", read: "ok" });
      if (by !== "no") { invoices.get(inv).processing = true; await PC.settleDue({ orgId: ORG, olderThanMs: 0 }); }
      const kept = (await row(k)).pending_change; invoices.get(inv).processing = false; await PC.settleDue({ orgId: ORG, olderThanMs: 0 });
      if (!kept || kept.action !== "clean" || invoices.get(inv).status !== "void" || (await agree(k)).length) wrong.push({ n, r, kept, inv: invoices.get(inv).status, a: await agree(k) });
    }
    ok("§8 a paused gift's unpaid invoice is still put away after another press was refused, or settled later", !wrong.length, wrong);

    // an old failure
    const made = secs() - 60; await plan("of", "past_due"); await portal("of", "pause"); await portal("of", "resume");
    how.read = "down"; const c1 = await invoiceEvent("of", "payment_failed", { made, id: "evt_of" + T }); how.read = "ok"; const c2 = await invoiceEvent("of", "payment_failed", { made, id: "evt_of" + T }); await wait(200);
    ok("§8 the failure of an invoice that was voided since is no failure: asked for again while Stripe can't say, then nothing", c1 === 500 && c2 === 200 && (await row("of")).status === "active" && !(await tasks("of")).some(x => /declined/.test(x)) && !mailTo("of").some(m => !/paused|resumed/.test(m.subject)), [c1, c2, (await row("of")).status, await tasks("of")]);
    await plan("op", "active"); bill("op", "paid"); await invoiceEvent("op", "payment_failed", { made }); const stays = (await row("op")).status; bill("op", "open", { n: "2" }); await invoiceEvent("op", "payment_failed", { n: "2" });
    ok("§8 a failure told after the same invoice was paid changes nothing, and one still open is a failure", stays === "active" && (await row("op")).status === "past_due", [stays, (await row("op")).status]);

    // the covered fee
    await plan("fq", "active", { amount: 26, cover: 1 }); const f = await proposal("fq", "frequency", { interval: "year" }), fr = await row("fq");
    ok("§8 monthly to yearly keeps the part that covers the fee", f.status === 200 && fr.interval === "year" && Number(fr.amount) === 26 && Number(fr.cover_fee_amount) === 1, [f.status, fr.interval, fr.cover_fee_amount]);

    // refused after its invoice was voided
    await plan("rv", "active"); await invoiceEvent("rv", "payment_failed"); bill("rv", "open"); const had = (await q("SELECT id FROM tasks WHERE donor_id=$1 AND COALESCE(done,0)=0", [D("rv")])).length;
    how.write = "noplan"; const v = await portal("rv", "pause"); how.write = "ok"; await wait(200); const [who] = await q("SELECT stripe_subscription_status AS s FROM donors WHERE id=$1", [D("rv")]);
    ok("§8 a pause refused after its unpaid invoice was voided: the gift runs, the person isn't late, and the card's task is closed", had === 1 && /won't be tried again/.test(v.body.message || "") && (await row("rv")).status === "active" && who.s === "active" && !(await q("SELECT id FROM tasks WHERE donor_id=$1 AND COALESCE(done,0)=0", [D("rv")])).length, [had, v, (await row("rv")).status, who]);

    // money while a stop waits for its answer
    await plan("ms", "past_due"); Object.assign(how, { write: "lost-done", read: "after" }); await portal("ms", "cancel"); Object.assign(how, { write: "ok", read: "ok" });
    invoices.get(`in_ms_${T}`).status = "paid"; await wait(1100); const paidAt = secs(); await wait(1100);
    const e1 = await invoiceEvent("ms", "payment_succeeded", { paidAt, id: "evt_ms" + T }); await PC.settleDue({ orgId: ORG, olderThanMs: 0 }); const e2 = await invoiceEvent("ms", "payment_succeeded", { paidAt, id: "evt_ms" + T }); await wait(300);
    ok("§8 money taken while a stop waited: no \"all set\" email, and staff get the task", e1 === 500 && e2 === 200 && (await row("ms")).status === "canceled" && !mailTo("ms").some(m => /all set/.test(m.subject)) && (await tasks("ms")).filter(x => /arrived after/.test(x)).length === 1, [e1, e2, (await row("ms")).status, mailTo("ms"), await tasks("ms")]);
  }

  // ═══ §9 ═══  FIX-235
  if (runs(9)) {
    let nc = 0;
    // The donor saves a new card on Stripe's page, and Stripe tells Steward.
    const newCard = (k, x = {}) => { const id = x.si || `seti_${k}_${T}_${++nc}`; setups.set(id, { id, object: "setup_intent", metadata: { subscription_id: S(k), org_id: ORG, ...(x.proposal ? { proposal_id: x.proposal } : {}) }, payment_method: x.pm || "pm_new_" + k });
      return fire("checkout.session.completed", { id: "cs_" + id, object: "checkout.session", mode: "setup", setup_intent: id, metadata: {} }, x); };
    const took = k => charges.filter(c => c.sub === S(k)), saved = async k => (await q("SELECT COUNT(*)::int n FROM payment_recovery_events WHERE subscription_id=$1 AND type='card_updated'", [S(k)]))[0].n;
    const told = async k => { for (const c of took(k)) { await paid(k); await invoiceEvent(k, "payment_succeeded", { paidAt: c.at }); } await wait(300); };   // Stripe tells of what it took
    const holdAt = (m, re) => { let go, at; const seen = new Promise(z => { at = z; }), open = new Promise(z => { go = z; }); const g = async (mm, p) => { if (mm === m && re.test(p)) { at(); await open; } }; gates.add(g);
      return { seen: Promise.race([seen, wait(3000)]), go: () => { go(); gates.delete(g); } }; };
    const INV = k => `in_${k}_${T}`;
    // What is on file against what was charged: `want` is { n, at: Steward's status, card: the new one in Stripe, says: "card updated" lines, answer }
    async function is(k, answer, want) {
      await told(k); const r = await row(k), s = subs.get(S(k)), g = (await q("SELECT COUNT(*)::int n FROM gifts WHERE donor_id=$1", [D(k)]))[0].n, set = mailTo(k).filter(m => /all set/.test(m.subject)).length;
      const got = { n: took(k).length, at: r.status, card: s.default_payment_method === "pm_new_" + k, says: await saved(k), answer: [].concat(answer).join() }, w = { ...want, answer: [].concat(want.answer || 200).join() }, bad = [];
      for (const f of Object.keys(got)) if (got[f] !== w[f]) bad.push(`${f} ${got[f]}, not ${w[f]}`);
      if (g !== got.n) bad.push(`${g} gifts saved for ${got.n} payments`);
      if (set !== (want.n && r.status === "recovered" ? 1 : 0)) bad.push(`${set} "all set" emails`);
      return bad.length ? [`${k}: ${bad.join("; ")}`] : [];
    }
    const NO = { n: 0, card: false, says: 0 }, KEPT = { n: 0, card: true, says: 1 };

    // running
    await plan("vlate", "past_due"); await plan("vfine", "active"); await plan("vdec", "past_due"); await plan("vtwin", "past_due");
    const bad1 = [...await is("vlate", await newCard("vlate"), { ...KEPT, n: 1, at: "recovered" }), ...await is("vfine", await newCard("vfine"), { ...KEPT, at: "active" }),
      ...await is("vdec", await newCard("vdec", { pm: "pm_declined" }), { ...KEPT, card: false, at: "past_due" }),
      ...await is("vtwin", await Promise.all([1, 2].map(() => newCard("vtwin", { id: "evt_vtwin" + T, si: "seti_vtwin" + T }))), { ...KEPT, n: 1, at: "recovered", answer: [200, 200] })];
    ok("§9 a running gift: the late payment is tried once on the new card, even told twice at once, and nothing is charged when nothing is owed or the card is declined", !bad1.length, bad1);

    // stopped
    await plan("vhalt", "past_due"); await portal("vhalt", "cancel"); invoices.get(INV("vhalt")).status = "open";
    await plan("vearly", "past_due"); await q("UPDATE recurring_subscriptions SET status='canceled', canceled_at=NOW()-interval '2 days', next_dunning_at=NULL WHERE id=$1", [R("vearly")]); subs.get(S("vearly")).cancel_at_period_end = true;
    await plan("vgone", "past_due"); subs.get(S("vgone")).status = "canceled";
    await plan("vend", "past_due"); subs.get(S("vend")).cancel_at_period_end = true;
    const endAt = k => subs.get(S(k)).items.data[0].current_period_end;   // Stripe's newer way to say "ends at the end of its period" is a day, and a day further on is a gift still running
    await plan("vendat", "past_due"); subs.get(S("vendat")).cancel_at = endAt("vendat"); await plan("vfar", "past_due"); subs.get(S("vfar")).cancel_at = endAt("vfar") + 90 * DAY;
    const bad2 = [...await is("vendat", await newCard("vendat"), { ...KEPT, at: "past_due" }), ...await is("vfar", await newCard("vfar"), { ...KEPT, n: 1, at: "recovered" }), ...await is("vhalt", await newCard("vhalt"), { ...NO, at: "canceled" }), ...await is("vearly", await newCard("vearly"), { ...NO, at: "canceled" }), ...await is("vgone", await newCard("vgone"), { ...NO, at: "past_due" }),
      ...await is("vend", await newCard("vend"), { ...KEPT, at: "past_due" })];
    ok("§9 a stopped gift with an unpaid invoice still open: no card is saved and nothing is charged. One ending in Stripe by itself isn't charged either", !bad2.length, bad2);

    // paused, here or in Stripe
    const past = new Date(testNow() - 3600e3).toISOString();
    await plan("vheld", "paused"); bill("vheld", "open"); await plan("vpage", "past_due"); subs.get(S("vpage")).pause_collection = { behavior: "void", resumes_at: null }; await plan("vnewp", "past_due"); subs.get(S("vnewp")).status = "paused";
    await plan("vday", "paused", { resumeAt: past }); bill("vday", "open"); subs.get(S("vday")).pause_collection = null;
    const bad3 = [...await is("vheld", await newCard("vheld"), { ...KEPT, at: "paused" }), ...await is("vpage", await newCard("vpage"), { ...KEPT, at: "past_due" }), ...await is("vnewp", await newCard("vnewp"), { ...KEPT, at: "past_due" }),
      ...await is("vday", await newCard("vday"), { ...KEPT, at: "paused" })];
    ok("§9 a paused gift, in Steward or in either of Stripe's two ways: the card is kept for when it starts again, and nothing is charged", !bad3.length, bad3);
    if (PC) { await plan("vnday", "paused", { resumeAt: past }); subs.get(S("vnday")).status = "paused"; subs.get(S("vnday")).pause_collection = null; await PC.settleDue({ orgId: ORG });
      ok("§9 a gift Stripe calls paused is still paused when its day has come", (await row("vnday")).status === "paused", (await row("vnday")).status); }

    // a stop or a pause whose answer hasn't come
    const bad4 = [];
    for (const [k, act, at] of [["vwstop", "cancel", "canceled"], ["vwpause", "pause", "paused"]]) {
      await plan(k, "past_due"); if (act === "pause") invoices.get(INV(k)).status = "paid"; how.write = "busy"; const w = await portal(k, act); how.write = "ok"; invoices.get(INV(k)).status = "open";
      const x = { id: `evt_${k}${T}`, si: `seti_${k}${T}` }, a = await newCard(k, x); bad4.push(...await is(k, [w.status, a], { ...NO, at: "past_due", answer: [503, 500] }));
      if (act === "cancel") subs.get(S(k)).status = "canceled"; else subs.get(S(k)).pause_collection = { behavior: "void", resumes_at: null };
      if (PC) await PC.settleDue({ orgId: ORG, olderThanMs: 0 }); if (invoices.get(INV(k)).status === "void") invoices.get(INV(k)).status = "open";
      bad4.push(...await is(k, await newCard(k, x), act === "cancel" ? { ...NO, at } : { ...KEPT, at }));
    }
    ok("§9 a stop or a pause still waiting for Stripe's answer: nothing is saved or charged, the message is asked for again, and once it is settled nothing is charged either", !bad4.length, bad4);

    // at the same moment
    const bad5 = [];
    for (const [k, act, at] of [["vastop", "cancel", "canceled"], ["vapause", "pause", "paused"]]) {   // the money is being asked for when it is pressed
      await plan(k, "past_due"); const h = holdAt("POST", new RegExp(INV(k) + "/pay$")), c = newCard(k); await h.seen; const p = portal(k, act); await wait(400); const early = (await row(k)).status; h.go(); const [a, b] = await Promise.all([c, p]);
      bad5.push(...await is(k, [a, b.status, early], { ...KEPT, n: 1, at, answer: [200, 200, "past_due"] }), ...(await agree(k)).map(x => `${k}: ${x}`));
    }
    ok("§9 Stop or Pause pressed while the payment is being asked for: that one payment is taken, once, and then the gift is stopped or paused", !bad5.length, bad5);
    const bad6 = [];
    for (const [k, act, at, m, re] of [["vbstop", "cancel", "canceled", "DELETE", new RegExp(S("vbstop"))], ["vbpause", "pause", "paused", "POST", new RegExp(INV("vbpause") + "/void$")]]) {
      await plan(k, "past_due"); const h = holdAt(m, re), p = portal(k, act); await h.seen; const c = newCard(k); await wait(700); h.go(); const [b, a] = await Promise.all([p, c]);
      bad6.push(...await is(k, [a, b.status], { ...(act === "cancel" ? NO : KEPT), at, answer: [200, 200] }), ...(await agree(k)).map(x => `${k}: ${x}`));
    }
    ok("§9 Stop or Pause pressed first: it wins, and nothing is charged", !bad6.length, bad6);

    // Stripe can't say, at each question before the payment
    const bad7 = [], down = [500, { error: { type: "api_error", message: "Stripe broke" } }], full = [429, { error: { type: "invalid_request_error", code: "rate_limit", message: "Too many requests" } }];
    for (const [k, m, re, answer] of [["vqsetup", "GET", /setup_intents/, "drop"], ["vqplan", "GET", new RegExp(S("vqplan") + "$"), "drop"], ["vqsave", "POST", new RegExp(S("vqsave") + "$"), "drop"], ["vqsavb", "POST", new RegExp(S("vqsavb") + "$"), down], ["vqowed", "GET", new RegExp(INV("vqowed") + "$"), "drop"],
      ["vqbusy", "POST", new RegExp(INV("vqbusy") + "/pay$"), full]]) {
      await plan(k, "past_due"); const g = (mm, p) => (mm === m && re.test(p) ? answer : undefined), x = { id: `evt_${k}${T}`, si: `seti_${k}${T}` }; gates.add(g); const a = await newCard(k, x); gates.delete(g);
      const then = [took(k).length, await saved(k)].join(); bad7.push(...await is(k, [a, then, await newCard(k, x), await newCard(k, x)], { ...KEPT, n: 1, at: "recovered", answer: [500, "0,0", 200, 200] }));
    }
    ok("§9 Stripe can't say how the gift is, whether the card was saved or what is owed: nothing is charged and the message is asked for again. Told again, the payment is tried, once", !bad7.length, bad7);

    // the payment itself is never answered
    const bad8 = [], hit = new Map(), asks = k => hit.get(k) || 0;
    for (const [k, answer, n] of [["vpdone", "lose", 1], ["vpnot", "drop", 0], ["vpbroke", down, 0]]) {
      await plan(k, "past_due"); const g = (m, p) => (m === "POST" && p === `/v1/invoices/${INV(k)}/pay` ? (hit.set(k, asks(k) + 1), answer) : undefined), x = { id: `evt_${k}${T}`, si: `seti_${k}${T}` };
      gates.add(g); const a = await newCard(k, x), was = asks(k), b = await newCard(k, x); gates.delete(g);
      bad8.push(...await is(k, [a, b], { ...KEPT, n, at: n ? "recovered" : "past_due", answer: [200, 200] }), ...(!was || asks(k) !== was ? [`${k}: asked ${was} times, then ${asks(k)}`] : []));
    }
    ok("§9 the payment is never answered: it may have been taken, so it isn't asked for a second time", !bad8.length, bad8);

    // two cards, a proposal, and somebody else's plan
    await plan("vtwo", "past_due"); const t0 = secs(); await Promise.all([newCard("vtwo", { pm: "pm_first", at: t0 - 5 }), newCard("vtwo", { at: t0 })]); const two = await is("vtwo", 200, { ...KEPT, n: 1, at: "recovered", says: await saved("vtwo") });
    await plan("vold", "active"); await newCard("vold", { at: t0 }); const old = await is("vold", await newCard("vold", { pm: "pm_first", at: t0 - 60 }), { ...KEPT, at: "active" });
    ok("§9 two different cards at once: one payment, and the newer card stays, also when the older one is told later", !two.length && !old.length, [two, old]);
    await plan("vprop", "past_due"); await q(`INSERT INTO recurring_proposals (id,org_id,donor_id,subscription_id,kind,token_hash,expires_at,created_by,created_by_name) VALUES ($1,$2,$3,$4,'card_update',$1,NOW()+interval '7 days',${SYS})`, ["rp_v" + T, ORG, D("vprop"), R("vprop")]);
    const pr = await is("vprop", await newCard("vprop", { proposal: "rp_v" + T }), { ...KEPT, n: 1, at: "recovered" }), [ps] = await q("SELECT status FROM recurring_proposals WHERE id=$1", ["rp_v" + T]);
    ok("§9 a card asked for in a proposal: the same, and the proposal is done", !pr.length && ps.status === "completed", [pr, ps]);

    // an answer that starts and never finishes
    const badH = [];
    await Promise.all([["vhplan", "GET", `/v1/subscriptions/${S("vhplan")}`, 0], ["vhpay", "POST", `/v1/invoices/${INV("vhpay")}/pay`, 1]].map(async ([k, m, path, n]) => {
      await plan(k, "past_due"); let first = true, at; const seen = new Promise(z => { at = z; }), g = (mm, p) => { if (first && mm === m && p === path) { first = false; at(); return "half"; } }; gates.add(g);
      const c = newCard(k); await Promise.race([seen, wait(3000)]); const t = performance.now(), b = await portal(k, "cancel"), ms = Math.round(performance.now() - t), a = await Promise.race([c, wait(3000).then(() => "nothing")]); gates.delete(g);
      if (b.status !== 200) badH.push(`${k}: Stop answered ${b.status} after ${ms} ms`);
      badH.push(...await is(k, a, { ...(n ? KEPT : NO), n, at: "canceled", answer: n ? 200 : 500 }));
    }));
    ok("§9 Stripe's answer starts and never finishes, for the plan and for the payment: the gift is let go, Stop goes through, and at most the payment already asked for is taken", !badH.length, badH);

    // a Stripe that takes 20 seconds
    const slow = [["vsplan", "GET", new RegExp(S("vsplan") + "$")], ["vssave", "POST", new RegExp(S("vssave") + "$")], ["vspay", "POST", new RegExp(INV("vspay") + "/pay$")]], bad9 = [];
    await Promise.all(slow.map(async ([k, m, re]) => {
      await plan(k, "past_due"); let first = true, at; const seen = new Promise(z => { at = z; }); const g = async (mm, p) => { if (first && mm === m && re.test(p)) { first = false; at(); if (k === "vspay") invoices.get(INV(k)).processing = true; await wait(20000); } }; gates.add(g);
      const c = newCard(k); await Promise.race([seen, wait(3000)]); const t = performance.now(), b = await portal(k, "cancel"), ms = Math.round(performance.now() - t), a = await c; await wait(Math.max(0, 21500 - (performance.now() - t))); gates.delete(g);
      const n = k === "vspay" ? 1 : 0; if (n) { invoices.get(INV(k)).processing = false; if (PC) await PC.settleDue({ orgId: ORG, olderThanMs: 0 }); }
      if (b.status !== 200 || ms >= 20000) bad9.push(`${k}: Stop answered ${b.status} after ${ms} ms: ${b.body.message || ""}`);
      bad9.push(...await is(k, a, { ...(n ? KEPT : NO), n, at: "canceled", answer: n ? 200 : 500 }), ...(await agree(k)).map(x => `${k}: ${x}`));
    }));
    ok("§9 a Stripe that takes 20 seconds while the donor presses Stop: Stop goes through before the donor is told to wait, and at most the payment already asked for is taken", !bad9.length, bad9);
    ok("§9 every card saved and every payment asked for carried a key made from its message", asked.filter(r => /\/pay$/.test(r.path) || /default_payment_method/.test(r.body)).every(r => /^card:evt_/.test(r.key || "")));

    // the read-only count of what may already have happened
    await plan("vktry", "paused"); bill("vktry", "open"); await plan("vkheld", "paused"); bill("vkheld", "open", { auto_advance: false }); await plan("vkapart", "past_due"); subs.get(S("vkapart")).pause_collection = { behavior: "void", resumes_at: null };
    for (const [k, kinds, giftAt] of [["vkpast", ["paused"], 1], ["vkrun", ["paused", "resumed"], 1], ["vknone", ["paused"], 0]]) {
      await plan(k, "paused");
      for (const [i, kind] of kinds.entries()) await q("INSERT INTO recurring_change_log (id,org_id,subscription_id,donor_id,kind,actor,created_at) VALUES ($1,$2,$3,$4,$5,'donor',NOW()-make_interval(mins => $6))", [`rcl_${k}${i}${T}`, ORG, R(k), D(k), kind, 300 - i * 60]);
      await q("INSERT INTO payment_recovery_events (id,org_id,donor_id,subscription_id,type,stripe_event_id,detail,created_at) VALUES ($1,$2,$3,$4,'card_updated',$1,'{}'::jsonb,NOW()-interval '2 hours')", ["pre_" + k + T, ORG, D(k), S(k)]);
      if (giftAt) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,recurring_subscription_id,created_at,created_by,created_by_name) VALUES ($1,$2,$3,25,CURRENT_DATE::text,'online',$4,NOW()-interval '119 minutes',${SYS})`, ["g_" + k + T, ORG, D(k), R(k)]);
    }
    const said = await new Promise(z => require("child_process").execFile(process.execPath, [require("path").join(__dirname, "../scripts/ops/fix235-paused-plans-readonly.js")], { env: process.env }, (e, out, er) => z(out + er)));
    const listed = n => (said.split(new RegExp(`^${n}\\. `, "m"))[1] || "").split(/^\d\. /m)[0], has = (n, k) => listed(n).includes(R(k));
    ok("§9 the count lists a paused gift still being tried, one that Stripe has paused and Steward hasn't, and a card change that may have charged a paused one, and nothing else of these", has(1, "vktry") && !has(1, "vkheld") && has(2, "vkapart") && !has(2, "vlate") && has(3, "vkpast") && !has(3, "vkrun") && !has(3, "vknone") && !/\$|@/.test(said), said);
  }

  // ═══ §10 ═══  FIX-235, what the donor reads
  if (runs(10)) {
    // Back from Stripe's page, usually before Stripe's own message: the session as Stripe has it, and nothing told to Steward.
    let ns = 0;
    const back = (k, x = {}) => { const id = `cs_test_${k}${T}${++ns}`, si = "seti_" + id; setups.set(si, { id: si, object: "setup_intent", metadata: { subscription_id: S(k), org_id: x.org || ORG }, payment_method: "pm_new_" + k });
      sessions.set(id, { acct: x.acct || ACCT, session: { id, object: "checkout.session", mode: x.mode || "setup", status: x.status || "complete", setup_intent: si, url: null } }); return id; };
    const page = async (s, slug = SLUG, method = "GET") => { const r = await fetch(`${BASE}/give/${slug}/card-change${s === null ? "" : "?s=" + encodeURIComponent(s)}`, { method }), text = await r.text(); let b = null; try { b = JSON.parse(text); } catch { /* not json */ } return { status: r.status, text, b }; };
    const st = k => subs.get(S(k)), INV = k => `in_${k}_${T}`, end = k => st(k).items.data[0].current_period_end, bad = {};
    const want = async (group, k, is, x = {}) => { const r = await page(x.s === undefined ? back(k, x) : x.s, x.slug), w = JSON.stringify(x.late ? { is, late: x.late } : { is }); if (r.status !== 200 || r.text !== w) (bad[group] = bad[group] || []).push(`${k}: ${r.status} ${r.text.slice(0, 120)}, not ${w}`); };
    const say = (group, name) => ok("§10 " + name, !bad[group], bad[group]);

    await plan("wrun", "active"); await plan("wrec", "recovered"); await plan("wfar", "active"); st("wfar").cancel_at = end("wfar") + 40 * DAY;
    await plan("wpaid", "past_due"); invoices.get(INV("wpaid")).status = "paid"; st("wpaid").status = "active";   // Stripe has taken it, and Steward isn't told yet
    await plan("wnew", "active"); bill("wnew", "open", { attempted: false });   // this month's, a minute old: nothing has failed
    for (const k of ["wrun", "wrec", "wfar", "wpaid", "wnew"]) await want("run", k, "running"); say("run", "a gift that is running, also when its late payment is already in");

    await plan("wlate", "past_due"); await plan("wrecing", "recovering"); await plan("wcents", "past_due", { amount: 26.05 }); Object.assign(invoices.get(INV("wcents")), { amount_due: 2605, amount_remaining: 2605 });
    await plan("wahead", "active"); bill("wahead", "open", { attempted: true }); st("wahead").status = "past_due";   // Steward hasn't heard of the failure yet
    await plan("wpart", "past_due"); Object.assign(invoices.get(INV("wpart")), { amount_due: 2500, amount_remaining: 1000 });
    for (const [k, late] of [["wlate", "$25"], ["wrecing", "$25"], ["wcents", "$26.05"], ["wahead", "$25"], ["wpart", "$10"]]) await want("late", k, "late", { late }); say("late", "a late gift, with what is still owed of the payment that didn't go through");

    await plan("wpau", "paused"); await plan("wpaulate", "paused"); bill("wpaulate", "open"); await plan("wpcol", "past_due"); st("wpcol").pause_collection = { behavior: "void", resumes_at: null }; await plan("wpst", "active"); st("wpst").status = "paused";
    for (const k of ["wpau", "wpaulate", "wpcol", "wpst"]) await want("pau", k, "paused"); say("pau", "a paused gift, in Steward or in either of Stripe's two ways, never \"tried again\"");

    await plan("wstop", "canceled"); await plan("wstopbill", "canceled"); bill("wstopbill", "open"); await plan("wsthere", "past_due"); st("wsthere").status = "canceled"; await plan("wsteward", "canceled"); st("wsteward").status = "active";
    for (const k of ["wstop", "wstopbill", "wsthere", "wsteward"]) await want("stop", k, "stopped"); say("stop", "a stopped gift, in Steward or in Stripe");

    // can't tell
    const hold = async (k, action) => { await plan(k, "past_due"); await q("UPDATE recurring_subscriptions SET pending_change=$2::jsonb WHERE id=$1", [R(k), JSON.stringify({ action, key: "k", at: new Date(testNow()).toISOString() })]); };
    await hold("wwstop", "stop"); await hold("wwpause", "pause"); await plan("wends", "past_due"); st("wends").cancel_at_period_end = true; await plan("wsoon", "active"); st("wsoon").cancel_at = end("wsoon"); await plan("wunpaid", "past_due"); invoices.get(INV("wunpaid")).status = "void"; st("wunpaid").status = "unpaid";
    await plan("wgone", "active"); subs.delete(S("wgone"));
    for (const k of ["wwstop", "wwpause", "wends", "wsoon", "wunpaid", "wgone"]) await want("dunno", k, "saving");
    for (const [k, re] of [["wdropplan", x => new RegExp(S(x) + "$")], ["wdropbill", x => new RegExp(INV(x) + "$")], ["wdropcs", () => /checkout\/sessions\//]]) for (const how2 of ["drop", [500, { error: { type: "api_error", message: "no" } }]]) {
      const x = k + (how2 === "drop" ? "a" : "b"); await plan(x, "past_due"); const s = back(x), g = async (m, p) => (re(x).test(p) ? how2 : null); gates.add(g); await want("dunno", x, "saving", { s }); gates.delete(g); }
    say("dunno", "a change still waiting, a gift about to end, or a Stripe that can't say: only that the card is being saved");
    await plan("whalf", "past_due"); { const s = back("whalf"), g = async (m, p) => (p.endsWith(S("whalf")) ? "half" : null); gates.add(g); const t = performance.now(); await want("half", "whalf", "saving", { s }); gates.delete(g); const ms = Math.round(performance.now() - t); if (ms > 9500) (bad.half = bad.half || []).push(`${ms} ms`); } say("half", "a Stripe that never finishes its answer: the donor isn't kept waiting");

    // whose session it is
    const O2 = "org_f199b" + T, S2 = "f199b" + T;
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,stripe_account_id,stripe_connected) VALUES ($1,'Other Test',$2,1,'active','team','America/New_York',$3,true)`, [O2, S2, ACCT + "b"]);
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,'No Stripe Test',$2,1,'active','team','America/New_York')`, [O2 + "n", S2 + "n"]);
    const mine = back("wlate"); asked.length = 0;
    await want("who", "wlate", "saving", { s: mine, slug: S2 });                     // this one's session at another organization's address
    await want("who", "wlate", "saving", { acct: ACCT + "b", slug: S2 });            // a session there that names a gift here
    await want("who", "wlate", "saving", { org: O2 });                               // a session here that names the other organization
    await want("who", "wlate", "saving", { s: mine, slug: S2 + "n" }); await want("who", "wlate", "saving", { s: mine, slug: "nobody" + T });
    await want("who", "wlate", "saving", { s: "cs_test_madeup" + T }); await want("who", "wlate", "saving", { s: null }); await want("who", "wlate", "saving", { s: "" }); await want("who", "wlate", "saving", { s: "../subscriptions/" + S("wlate") }); await want("who", "wlate", "saving", { s: mine + "&x=1" });
    await want("who", "wlate", "saving", { mode: "subscription" }); await want("who", "wlate", "saving", { status: "open" });
    say("who", "another organization's session, a made-up one, one that isn't finished and none at all get the same answer, and it tells nothing");

    // a GET that writes nothing: every row this organization has, before and after
    const tables = (await q("SELECT c.table_name t FROM information_schema.columns c JOIN information_schema.tables b USING (table_schema, table_name) WHERE c.table_schema='public' AND c.column_name='org_id' AND b.table_type='BASE TABLE' ORDER BY 1")).map(r => r.t);
    const all = async () => JSON.stringify(await q(tables.map(t => `SELECT '${t}' t, COUNT(*)::int n, md5(COALESCE(string_agg(x::text, '|' ORDER BY x::text), '')) h FROM "${t}" x WHERE org_id::text = $1`).join(" UNION ALL ") + " ORDER BY 1", [ORG]));   // in one order: Postgres answers a long UNION in whichever part is done first
    await plan("wgrun", "active"); await plan("wglate", "past_due"); await plan("wgpau", "paused"); await plan("wgstop", "canceled"); await hold("wgask", "stop");   // never read before, so a write made only the first time shows too
    const ids = ["wgrun", "wglate", "wgpau", "wgstop", "wgask"].map(k => back(k)); await wait(500); asked.length = 0; const before = await all(), mails = MAIL.length, heads = [];
    for (const s of ids) for (const m of ["GET", "HEAD", "GET"]) heads.push((await page(s, SLUG, m)).status);
    await wait(500); let after = null; ok(`§10 GET and HEAD write nothing in any of ${tables.length} tables, ask Stripe to do nothing and send nothing`, tables.length > 100 && heads.every(h => h === 200) && (after = await all()) === before && !asked.length && MAIL.length === mails, { wrote: after === null ? "not read" : JSON.parse(after).filter((x, i) => JSON.stringify(x) !== JSON.stringify(JSON.parse(before)[i])).map(x => `${x.t}: ${JSON.parse(before).find(y => y.t === x.t).n} rows, now ${x.n}`), mail: MAIL.length - mails, heads, asked });

    // both ways a donor comes to Stripe's page, and back
    await plan("wlink", "active"); await plan("wlend", "active"); st("wlend").status = "canceled"; await plan("wlpau", "active"); st("wlpau").pause_collection = { behavior: "void", resumes_at: null };
    const link = async k => { const u = new URL((await portal(k, "update-card")).body.url), r = await fetch(BASE + u.pathname.replace(/^\/api/, "") + u.search, { redirect: "manual" }); return { status: r.status, text: await r.text() }; };
    opened.length = 0; const a = await link("wlink"), b = await proposal("wlink", "card_update"), c = await link("wlpau"), d = await proposal("wlpau", "card_update"), n = opened.length;
    ok("§10 both card links bring the donor back with Stripe's own number for the visit, a paused gift's too", [a, b, c, d].every(r => r.status === 303) && n === 4 && opened.every(o => o.success_url.endsWith(`/give/${SLUG}?card_updated=true&s={CHECKOUT_SESSION_ID}`)), [[a, b, c, d].map(r => r.status), opened.map(o => o.success_url)]);
    const e = await link("wlend"), f = await proposal("wlend", "card_update");
    ok("§10 the card link of a gift that ended in Stripe says it has stopped, and opens nothing", [e, f].every(r => r.status === 409 && /This gift has stopped, so there is no card to change\./.test(r.text)) && opened.length === n, [e.status, f.status, opened.length - n]);
    await plan("wldown", "active"); how.read = "down"; const g1 = await link("wldown"); how.read = "ok"; ok("§10 and when Stripe can't say, the link opens as before", g1.status === 303, g1.status);
  }

  // ═══ §11 ═══  FIX-239
  if (runs(11)) {
    const L = (PC && PC.LIMITS) || {}, were = { ...L }; Object.assign(L, { askMs: 700, readMs: 500 });
    const SUB = k => new RegExp(`/subscriptions/${S(k)}$`), LIST = /^\/v1\/invoices$/, stuck = [], turnedAway = [], wrong = [];
    // One question about this plan is answered half way, once or every time. `half-not`: Stripe didn't do it either.
    const cases = [
      ["hstop", "past_due", "cancel", {}, "DELETE", SUB, "half", 200, "canceled"], ["hpause", "active", "pause", {}, "POST", SUB, "half", 200, "paused"], ["hresume", "paused", "resume", {}, "POST", SUB, "half", 200, "active"],
      ["hamount", "active", "amount", { amountCents: 4000 }, "POST", SUB, "half", 200, "active"], ["hvoid", "past_due", "pause", {}, "POST", k => new RegExp(`in_${k}_${T}/void$`), "half", 200, "paused"], ["hread", "active", "amount", { amountCents: 4000 }, "GET", SUB, "half", 502, "active"],
      ["hnot", "active", "pause", {}, "POST", SUB, "half-not", 503, "active"], ["hboth", "active", "cancel", {}, null, SUB, "half-not", 503, "active"]];
    for (const [k, from] of cases) await plan(k, from);
    await Promise.all(cases.map(async ([k, , act, body, m, at, how_, status, then]) => {
      let left = m ? 1 : Infinity; const g = (mm, path) => (left > 0 && (!m || mm === m) && at(k).test(path) ? (left--, how_) : undefined); gates.add(g);
      const a = await Promise.race([portal(k, act, body), wait(9000).then(() => ({ status: "nothing" }))]); gates.delete(g);
      if (a.status === "nothing") return stuck.push(k);
      if (a.status !== status || (await row(k)).status !== then) wrong.push([k, a.status, a.body.message, (await row(k)).status]);
      if (status === 503) { if (PC) await PC.settleDue({ orgId: ORG, olderThanMs: 0 }); await wait(300); }
      const b = then === "canceled" ? { status: 200 } : await portal(k, "cancel"), dis = await agree(k); if (b.status !== 200 || (await row(k)).status !== "canceled" || dis.length) turnedAway.push([k, b.status, b.body.message, dis]);
    }));
    ok("§11 Stripe's answer starts and never finishes: the person hears back, and what Stripe did is what is saved", !stuck.length && !wrong.length, { stuck, wrong });
    ok("§11 the gift isn't kept locked: a donor's Stop afterwards goes through", !stuck.length && !turnedAway.length, { stuck, turnedAway });
    // An unpaid invoice that can't be listed, before a pause and after a stop, and the payment company's list of products.
    const odd = [];
    for (const [k, from, act, body, re, status, then] of [["hlist", "past_due", "pause", {}, LIST, 409, "past_due"], ["haway", "past_due", "cancel", {}, LIST, 200, "canceled"], ["hprod", "active", "amount", { amountCents: 4000 }, /products/, 502, "active"]]) {
      await plan(k, from); let left = 1; const g = (mm, path) => (left > 0 && re.test(path) ? (left--, "half") : undefined); gates.add(g);
      const a = await Promise.race([portal(k, act, body), wait(9000).then(() => ({ status: "nothing", body: {} }))]); gates.delete(g); if (a.status === "nothing") { odd.push([k, "nothing"]); continue; }
      if (PC) await PC.settleDue({ orgId: ORG, olderThanMs: 0 }); if (a.status !== status || (await row(k)).status !== then || (await agree(k)).length) odd.push([k, a.status, a.body.message, (await row(k)).status, await agree(k)]);
    }
    ok("§11 the same for its unpaid invoices and its list of products", !odd.length, odd);
    if (PC) {   // the job goes on to the next plan
      const past = new Date(testNow() - 3600e3).toISOString(); await plan("hjob1", "paused", { resumeAt: past }); await plan("hjob2", "paused", { resumeAt: past }); await q("UPDATE recurring_subscriptions SET resume_at=resume_at-interval '1 hour' WHERE id=$1", [R("hjob2")]);
      for (const k of ["hjob1", "hjob2"]) subs.get(S(k)).pause_collection = null; const g = (mm, path) => (SUB("hjob1").test(path) ? "half" : undefined); gates.add(g);
      const j = await Promise.race([PC.settleDue({ orgId: ORG }).then(() => "done"), wait(9000)]); gates.delete(g);
      ok("§11 the job that finishes what was left isn't held up by one of them", j === "done" && (await row("hjob1")).status === "paused" && (await row("hjob2")).status === "active", [j, (await row("hjob1")).status, (await row("hjob2")).status]);
    }
    Object.assign(L, were);
  }

  // ═══ §12 ═══  FIX-199 PR 2
  if (runs(12)) await YOU.run();

  sink.close(); mock.close(); await closeDb(); summary();
})().catch(e => { console.error(e); process.exit(1); });
