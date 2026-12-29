// ADMIN-CLEAN · THE CONSOLE COUNTS ONLY WHAT IS REAL.
//
// THE ONE TEST THIS BUILD ADDS, and it guards money: the super-admin Metrics
// counted the two demo orgs as $998 of MRR while Steward had no paying
// customer, and its delete would remove an org with a live subscription.
//
// WHAT WOULD MAKE THIS FAIL (each planted and watched go red):
//   · MRR from a plan's list price again (PLAN_MRR[o.plan])      → §1 fails
//   · a demo org with a plan counted in MRR                       → §1 fails
//   · the webhook not recording the subscription's real amount    → §2 fails
//   · dropping the delete guard                                   → §3 fails
//   · FIX-162, the guard reading stripe_connected, not the account id        → §3a fails (disconnected)
//   · FIX-162, the guard not asking about a signed order                    → §3a fails (signed)
//   · FIX-162, the guard not read again inside the delete's transaction      → §3b fails
//   · FIX-162, one delete of the org's rows outside that transaction         → §3d fails
//   · the cleanup script writing on a dry run                     → §4 fails
//   · archive not hiding the org, or restore not bringing it back → §5 fails
//   · billing mail allowed for an internal test org               → §6 fails
//   · Kind changed off Demo while the old demo flag stays set, so
//     the Email section still says "demonstration organization"   → §7 fails
//   · the panel not re-reading its Email section after a Kind save → §7 fails
//
// Run on the scratch stack: BASE, DATABASE_URL (see tests/run-all.sh).

const bcrypt = require("bcryptjs");
const path = require("path");
const { execFileSync } = require("child_process");
const http = require("http");
const { Client } = require("pg");
const { ok, summary, login, api, q, closeDb, BASE, waitFor, SINK_PORT, STRIPE_MOCK_PORT } = require("./helpers");
const ORG_KIND = require("../server/orgs/orgKind");
const mailPolicy = require("../server/mail/mailPolicy");
const stripe = require("stripe")(process.env.STRIPE_SECRET_KEY || "sk_test_dummy");
const { testNow } = require("./clock");
const SECRET = process.env.STRIPE_BILLING_WEBHOOK_SECRET || process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";

const HQ = "org_acm_hq", PAY = "org_acm_paying", DEMO = "org_acm_demo", EMPTY = "org_acm_empty", JUNK = "org_acm_junk";
const FLAG = "org_acm_flag";
// FIX-162: S1 to S4 each connected Stripe; RACE connects it mid-delete; WHOLE and STUCK never did; G1 and G2 only signed.
const [S1, S2, S3, S4, RACE, WHOLE, STUCK, G1, G2] = ["s1", "s2", "s3", "s4", "race", "whole", "stuck", "g1", "g2"].map(k => `org_acm_${k}`);
const F162 = [S1, S2, S3, S4, RACE, WHOLE, STUCK, G1, G2];
const ORGS = [HQ, PAY, DEMO, EMPTY, JUNK, FLAG, ...F162];
const SUPER = "acm-super@t.local", PW = "loadtest1234";

async function reset() {
  await q(`DELETE FROM sequence_steps WHERE id = ANY($1)`, [F162.map(id => "ss_" + id)]).catch(() => {});
  await q(`DELETE FROM user_devices WHERE id = ANY($1)`, [F162.map(id => "ud_" + id)]).catch(() => {});
  await q(`DELETE FROM org_memberships WHERE id = 'om_acm_stuck'`).catch(() => {});
  for (const t of ["sequences", "recurring_subscriptions", "gifts", "giving_pages", "portal_settings", "order_signatures", "start_signatures"])
    await q(`DELETE FROM ${t} WHERE org_id = ANY($1)`, [F162]).catch(() => {});
  await q(`DELETE FROM platform_payments WHERE org_id = ANY($1)`, [ORGS]).catch(() => {});
  await q(`DELETE FROM users WHERE org_id = ANY($1)`, [ORGS]).catch(() => {});
  await q(`DELETE FROM donors WHERE org_id = ANY($1)`, [ORGS]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id = ANY($1)`, [ORGS]).catch(() => {});
}

async function seed() {
  await reset();
  const hash = bcrypt.hashSync(PW, 10);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,org_kind)
           VALUES ($1,'ACM Console HQ','acm-console-hq',1,'trialing','trial','internal_test')`, [HQ]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin)
           VALUES ('u_acm_super',$1,$2,$3,'Jonathan','admin',true)`, [HQ, SUPER, hash]);
  // A paying customer on the $499 plan whose Stripe subscription really
  // charges $123: MRR must say $123. Its login is a real-looking address so
  // the kind is inferred from the subscription, not set.
  // (Not "Riverbend": ONBOARD-1 seeds a demo org by that name, and two orgs
  // with one name is the cleanup's DECIDE rule, not the KEEP this checks.)
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,stripe_customer_id,stripe_subscription_id)
           VALUES ($1,'Millbrook Food Pantry','acm-millbrook',1,'trialing','team','cus_acm_paying','sub_acm_paying')`, [PAY]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_acm_pay',$1,'director@riverbend-pantry.org',$2,'Dee','admin')`, [PAY, hash]);
  // A demo org "on" Team, active, with a subscription id and an amount: the
  // exact shape that put Harborlight and CREO into MRR.
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,is_demo_org,stripe_subscription_id,billing_mrr_cents)
           VALUES ($1,'Lakeside Arts Collective','acm-lakeside',1,'active','team',true,'sub_acm_demo',49900)`, [DEMO]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_acm_demo',$1,'director@lakeside-arts.org',$2,'Lee','admin')`, [DEMO, hash]);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan)
           VALUES ($1,'Hillcrest Youth Choir','acm-hillcrest',1,'trialing','trial')`, [EMPTY]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_acm_empty',$1,'office@hillcrest-choir.org',$2,'Hal','admin')`, [EMPTY, hash]);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan)
           VALUES ($1,'ACM-9 Walk (fixture)','acm-walk',1,'trialing','trial')`, [JUNK]);
  // a pilot equine center on prod (23 Oct): a real org carrying the old demo flag,
  // donor mail on, onboarded. Kind is the one control the console shows.
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,is_demo_org,org_kind,emails_enabled,onboarded_at)
           VALUES ($1,'Corner House Ministries','acm-corner',1,'trialing','trial',true,'demo',true,NOW())`, [FLAG]);
}

async function fireBilling(id, type, object) {
  const payload = JSON.stringify({ id, type, data: { object } });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  const r = await fetch(BASE + "/billing/webhook", {
    method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": header }, body: payload,
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

const snapshot = async () => JSON.stringify(await q(
  `SELECT id, name, org_kind, archived_at, subscription_status FROM orgs ORDER BY id`));

// ── FIX-162 · an org that can still take a donor's money, and a delete that is whole or nothing ──
const F162_NAME = id => `ACM Walk ${id.slice(8)} (fixture)`;
async function makeOrg(id, { account = null, connected = !!account, people = true, trashed = true, plan = true } = {}) {
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,stripe_account_id,stripe_connected)
           VALUES ($1,$2,$3,1,'trialing','trial',$4,$5)`, [id, F162_NAME(id), id.replace(/_/g, "-"), account, connected]);
  if (!people) return;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,'x','Fixture Admin','admin')`, ["u_" + id, id, `${id}@acm.test`]);
  await q(`INSERT INTO donors (id,org_id,name,email,deleted_at) VALUES ($1,$2,'Fixture Giver',$3,${trashed ? "NOW() - INTERVAL '3 days'" : "NULL"})`, ["d_" + id, id, `giver-${id}@acm.test`]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,created_by,created_by_name) VALUES ($1,$2,$3,25,'2026-12-01','system:test','Test')`, ["g_" + id, id, "d_" + id]);
  if (plan) await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,stripe_customer_id,amount,interval,status)
           VALUES ($1,$2,$3,$4,$5,25,'month','active')`, ["rs_" + id, id, "d_" + id, "sub_" + id, "cus_" + id]);
}
// Rows the org has in every table that names one, read from the database, so a table added later is counted too.
const AUDIT_KEPT = ["fin_audit_log", "fin_audit_redactions", "erasure_records", "sample_data_audit"];
async function rowsOf(id) {
  const tables = await q(`SELECT c.table_name AS t, c.column_name AS c FROM information_schema.columns c
      JOIN information_schema.tables x ON x.table_name = c.table_name AND x.table_schema = c.table_schema
     WHERE c.column_name IN ('org_id','org_key') AND c.table_schema = 'public' AND x.table_type = 'BASE TABLE'`);
  // one statement, or a hundred round trips
  const each = await q(tables.filter(t => !AUDIT_KEPT.includes(t.t))
    .map(t => `SELECT '${t.t}' AS t, COUNT(*)::int AS n FROM "${t.t}" WHERE "${t.c}" = $1`).join(" UNION ALL ")
    + " UNION ALL SELECT 'orgs', COUNT(*)::int FROM orgs WHERE id = $1", [id]);
  // org_changes is the triggers' own running note and background work may trim it; whether any is LEFT still counts.
  return Object.fromEntries(each.filter(r => r.n > 0).map(r => [r.t, r.n]).sort());
}
const steady = o => { const { org_changes, org_summary, ...rest } = o; return JSON.stringify(rest); };
const listen = (port, log) => new Promise((yes, no) => {
  const s = http.createServer((rq, rs) => { log.push(`${rq.method} ${rq.url}`); rq.resume(); rs.setHeader("Content-Type", "application/json"); rs.end('{"id":"x","object":"list","data":[]}'); });
  s.on("error", no); s.listen(port, () => yes(s));
});

async function fix162(supr) {
  const stripeCalls = [], mail = [];
  const servers = [await listen(STRIPE_MOCK_PORT, stripeCalls), await listen(SINK_PORT, mail)];
  const del = id => api("DELETE", "/admin/orgs/" + id, supr, { confirm: true, confirmName: F162_NAME(id) });
  const REASON = "it has connected Stripe, and a donor's card could still be charged through it";
  const { decide } = require("../scripts/ci/admin-clean");
  try {
    console.log("\n§3a · FIX-162 · an org that ever connected Stripe is archived, never deleted");
    await makeOrg(S1, { account: "acct_acm_s1" });
    await makeOrg(S2, { account: "acct_acm_s2", plan: false });
    await makeOrg(S3, { account: "acct_acm_s3", connected: false });
    await makeOrg(S4, { account: "acct_acm_s4", people: false });
    const STATES = [[S1, "the giver is in the Trash with a running plan"], [S2, "the plan's row is gone"], [S3, "Stripe was disconnected in Settings"], [S4, "nobody is in it"]];
    const listed = (await api("GET", "/admin/orgs", supr)).body;
    for (const [id, state] of STATES) {
      const had = steady(await rowsOf(id));
      const r = await del(id);
      ok(`refused when ${state}, with the sentence`, r.status === 409 && r.body.error === "delete_refused"
        && r.body.message === `Steward will not delete ${F162_NAME(id)} because ${REASON}. Archive it instead; that hides it and can be undone.`, `${r.status} ${JSON.stringify(r.body)}`);
      const now = steady(await rowsOf(id));
      const [o] = await q(`SELECT archived_at, stripe_account_id FROM orgs WHERE id=$1`, [id]);
      ok("…everything in it is still there, and it was not archived by itself", now === had && o && o.archived_at === null && !!o.stripe_account_id, `${had} → ${now}`);
      ok("…the console's line has the same reason", (listed.find(x => x.id === id) || {}).delete_blockers?.join() === REASON, (listed.find(x => x.id === id) || {}).delete_blockers);
    }
    const dry = execFileSync("node", [path.join(__dirname, "..", "scripts", "ci", "admin-clean.js")], { env: { ...process.env }, encoding: "utf8", timeout: 60000 });
    for (const [id, state] of STATES)
      ok(`admin-clean says archive when ${state}`, new RegExp(`ARCHIVE\\s+Fixture\\s+${id}\\s`).test(dry) && !new RegExp(`DELETE\\s+Fixture\\s+${id}\\s`).test(dry), dry.split("\n").filter(l => l.includes(id)));
    ok("…and its decide gives the same reason", decide({ id: "x", name: "ACM-9 Walk", stripe_account_id: "acct_x" }, { users: [], payments: 0, realDonors: 0 }).blockers.join() === REASON);

    // Signed, no card saved yet: no subscription, no invoice, no Stripe. The signed paper is the only thing that says so.
    const SIGNED = "it has a signed order or agreement with Steward";
    for (const id of [G1, G2]) await makeOrg(id, { people: false });
    await q(`INSERT INTO order_signatures (id,org_id,start_link_id,order_number,order_version,snapshot,snapshot_sha256,terms_version,signer_name,signer_title,signer_email,signed_at,first_charge_at,created_by,created_by_name)
             VALUES ('os_acm',$1,'sl_acm_g1','SW-TEST-ACM',1,'{}','x','test','Fixture Signer','Director','signer@acm.test',NOW(),NOW() + INTERVAL '30 days','system:test','Test')`, [G1]);
    await q(`INSERT INTO start_signatures (id,org_id,start_link_id,signer_name,signer_title,signer_email,signed_at,agreement_version,text_sha256,rendered_text,price_cents,first_charge_at,created_by,created_by_name)
             VALUES ('st_acm',$1,'sl_acm_g2','Fixture Signer','Director','signer@acm.test',NOW(),'test','x','The agreement',12300,NOW() + INTERVAL '30 days','system:test','Test')`, [G2]);
    const papers = async () => (await q(`SELECT (SELECT COUNT(*) FROM order_signatures WHERE org_id=$1)::int AS o, (SELECT COUNT(*) FROM start_signatures WHERE org_id=$2)::int AS s`, [G1, G2]))[0];
    const seen = (await api("GET", "/admin/orgs", supr)).body;
    const dry2 = execFileSync("node", [path.join(__dirname, "..", "scripts", "ci", "admin-clean.js")], { env: { ...process.env }, encoding: "utf8", timeout: 60000 });
    for (const [id, paper] of [[G1, "order"], [G2, "agreement"]]) {
      ok(`…the console's line says a signed ${paper} keeps the org`, (seen.find(x => x.id === id) || {}).delete_blockers?.join() === SIGNED, (seen.find(x => x.id === id) || {}).delete_blockers);
      ok(`admin-clean says archive for a signed ${paper}`, new RegExp(`ARCHIVE\\s+Fixture\\s+${id}\\s`).test(dry2) && !new RegExp(`DELETE\\s+Fixture\\s+${id}\\s`).test(dry2), dry2.split("\n").filter(l => l.includes(id)));
      // its --apply reads the reasons again: a plan made before she signed must not go through
      const db = require("../db"), CLEAN = require("../scripts/ci/admin-clean");
      const { orgs, facts } = await CLEAN.gather(db.query);
      const before = CLEAN.plan(orgs.filter(o => o.id === id), x => ({ ...facts(x), signed: 0 }), {});
      await CLEAN.apply(before, orgs, db);
      const r = await del(id);
      ok(`a delete is refused with a signed ${paper}, by both doors`, before[0]?.action === "delete" && r.status === 409 && (r.body.blockers || []).join() === SIGNED, `${before[0]?.action} ${r.status} ${JSON.stringify(r.body)}`);
    }
    ok("…and the signed order and the signed agreement are still there", (await papers()).o === 1 && (await papers()).s === 1, await papers());

    console.log("\n§3b · FIX-162 · Connect Stripe pressed while the delete runs");
    await makeOrg(RACE);
    const other = new Client({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", ssl: false });
    await other.connect();
    try {
      await other.query("BEGIN");
      await other.query(`UPDATE orgs SET stripe_account_id='acct_acm_race', stripe_connected=true WHERE id=$1`, [RACE]);
      const going = del(RACE);   // its first look sees no account yet, then it waits for the row
      const waits = await waitFor(async () => (await q(`SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND $1::int = ANY(pg_blocking_pids(pid))`, [other.processID])).length > 0, { timeout: 15000 });
      await other.query("COMMIT");
      const r = await going;
      ok("the delete waited for it, read the reasons again and refused", !!waits && r.status === 409 && (r.body.blockers || []).join() === REASON, `${!!waits} ${r.status} ${JSON.stringify(r.body)}`);
      ok("…and nothing in the org is gone", (await rowsOf(RACE)).users === 1 && (await rowsOf(RACE)).recurring_subscriptions === 1, JSON.stringify(await rowsOf(RACE)));
    } finally { await other.query("ROLLBACK").catch(() => {}); await other.end(); }

    console.log("\n§3c · FIX-162 · an org that never connected Stripe is deleted whole");
    for (const id of [WHOLE, STUCK]) {
      await makeOrg(id);
      await q(`INSERT INTO giving_pages (id,org_id,title,slug,status) VALUES ($1,$2,'Give','give','active')`, ["gp_" + id, id]);
      await q(`INSERT INTO portal_settings (org_id, enabled) VALUES ($1,true)`, [id]);
      await q(`INSERT INTO sequences (id,org_id,name,trigger) VALUES ($1,$2,'A journey','manual')`, ["sq_" + id, id]);
      await q(`INSERT INTO sequence_steps (id,sequence_id,step_order,delay_days,subject,body) VALUES ($1,$2,1,0,'Hello','Hello')`, ["ss_" + id, "sq_" + id]);
      await q(`INSERT INTO user_devices (id,user_id,device_hash) VALUES ($1,$2,'h')`, ["ud_" + id, "u_" + id]);
      await q(`INSERT INTO fin_audit_log (id,org_id,user_id,user_name,actor_kind,action,entity_type,entity_id,summary) VALUES ($1,$2,'system:test','Test','system','created','donor',$3,'Added a person') ON CONFLICT (id) DO NOTHING`, ["al_" + id, id, "d_" + id]);
    }
    // Rows a login leaves in tables that name no org: every table with a user_id and no org's id (sales_* is Steward's own).
    const loginTables = (await q(`SELECT c.table_name AS t FROM information_schema.columns c JOIN information_schema.tables x ON x.table_name=c.table_name AND x.table_schema=c.table_schema
      WHERE c.table_schema='public' AND x.table_type='BASE TABLE' AND c.column_name='user_id' AND c.table_name NOT LIKE 'sales\\_%'
        AND NOT EXISTS (SELECT 1 FROM information_schema.columns y WHERE y.table_schema='public' AND y.table_name=c.table_name AND y.column_name IN ('org_id','org_key'))`)).map(r => r.t).sort();
    const { LOGIN_TABLES } = require("../server/core/removeOrg");
    ok("every table that hangs off a login is one the delete empties", JSON.stringify(loginTables) === JSON.stringify([...LOGIN_TABLES].sort()), loginTables);
    const whole = await del(WHOLE), after = await rowsOf(WHOLE);
    ok("the delete answers, and no table has a row of it left", whole.status === 200 && whole.body.deleted === true && Object.keys(after).length === 0, `${whole.status} ${JSON.stringify(whole.body)} ${JSON.stringify(after)}`);
    const hang = (await q(`SELECT (SELECT COUNT(*) FROM sequence_steps WHERE id=$1)::int + (SELECT COUNT(*) FROM user_devices WHERE id=$2)::int AS n`, ["ss_" + WHOLE, "ud_" + WHOLE]))[0].n;
    ok("…nor the rows that hang off a journey or a login", hang === 0, hang);
    ok("…its audit log stays", (await q(`SELECT 1 FROM fin_audit_log WHERE id=$1`, ["al_" + WHOLE])).length === 1);
    ok("…and the org beside it lost nothing", (await rowsOf(STUCK)).giving_pages === 1 && (await rowsOf(STUCK)).users === 1);

    console.log("\n§3d · FIX-162 · a delete that can't finish deletes nothing");
    // A real way it can't: the org's login also works in another org, whose membership points at it.
    await q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by,created_by_name) VALUES ('om_acm_stuck',$1,$2,'staff','system:test','Test')`, ["u_" + STUCK, HQ]);
    const had = steady(await rowsOf(STUCK));
    const stuck = await del(STUCK);
    ok("it says so, and that nothing was deleted", stuck.status === 409 && stuck.body.message === `Steward couldn't delete ${F162_NAME(STUCK)}, so nothing was deleted. Archive it instead; that hides it and can be undone.`, `${stuck.status} ${JSON.stringify(stuck.body)}`);
    const now = steady(await rowsOf(STUCK));
    ok("…every count is what it was", now === had, `${had} → ${now}`);
    ok("…and so are the rows that hang off a journey and a login", (await q(`SELECT (SELECT COUNT(*) FROM sequence_steps WHERE id=$1)::int + (SELECT COUNT(*) FROM user_devices WHERE id=$2)::int AS n`, ["ss_" + STUCK, "ud_" + STUCK]))[0].n === 2);

    // The script's own delete, on these two fixtures only.
    const db = require("../db"), CLEAN = require("../scripts/ci/admin-clean");
    await makeOrg(WHOLE);
    const { orgs, facts } = await CLEAN.gather(db.query);
    const rows = CLEAN.plan(orgs.filter(o => [WHOLE, STUCK].includes(o.id)), facts, {});
    ok("admin-clean would delete both", rows.length === 2 && rows.every(r => r.action === "delete"), JSON.stringify(rows));
    await CLEAN.apply(rows, orgs, db);
    ok("…it deletes the one that can go, whole", Object.keys(await rowsOf(WHOLE)).length === 0, JSON.stringify(await rowsOf(WHOLE)));
    const [kept] = await q(`SELECT archived_at FROM orgs WHERE id=$1`, [STUCK]);
    ok("…and leaves the other exactly as it was, not archived either", steady(await rowsOf(STUCK)) === had && kept.archived_at === null, JSON.stringify(await rowsOf(STUCK)));

    ok("nothing but reads reached Stripe, and nobody was emailed", stripeCalls.every(c => c.startsWith("GET ")) && mail.length === 0, JSON.stringify({ stripeCalls, mail }));
  } finally { servers.forEach(s => s.close()); }
}

(async () => {
  await seed();
  const supr = await login(SUPER);

  console.log("§2 · the webhook records what Stripe really charges");
  const evt = "evt_acm_" + testNow();
  const sub = await fireBilling(evt + "_sub", "customer.subscription.updated", {
    id: "sub_acm_paying", object: "subscription", customer: "cus_acm_paying", status: "active",
    current_period_end: Math.floor(testNow() / 1000) + 20 * 86400,
    items: { data: [{ quantity: 1, price: { id: "price_test_team", unit_amount: 12300, recurring: { interval: "month", interval_count: 1 } } }] },
  });
  ok("the subscription event is accepted", sub.status === 200, sub.status + " " + JSON.stringify(sub.body));
  const inv = await fireBilling(evt + "_inv", "invoice.payment_succeeded", {
    id: "in_acm_paying_1", object: "invoice", customer: "cus_acm_paying", amount_paid: 12300, billing_reason: "subscription_cycle",
    created: Math.floor(testNow() / 1000) - 5 * 86400,
    lines: { data: [{ amount: 12300, period: { start: Math.floor(testNow() / 1000) - 10 * 86400, end: Math.floor(testNow() / 1000) + 20 * 86400 },
                      price: { unit_amount: 12300, recurring: { interval: "month", interval_count: 1 } } }] },
  });
  ok("the paid invoice is accepted", inv.status === 200, inv.status);
  const [paid] = await q(`SELECT billing_mrr_cents, subscription_status FROM orgs WHERE id=$1`, [PAY]);
  ok("the org's MRR is the subscription's $123, not Team's $499 list price", Number(paid.billing_mrr_cents) === 12300, paid.billing_mrr_cents);
  ok("…and it is active", paid.subscription_status === "active", paid.subscription_status);
  const pays = await q(`SELECT amount_paid_cents, monthly_cents, created_by FROM platform_payments WHERE org_id=$1`, [PAY]);
  ok("one platform payment row, $123, stamped with a system actor",
     pays.length === 1 && Number(pays[0].amount_paid_cents) === 12300 && pays[0].created_by === "system:billing-webhook", JSON.stringify(pays));
  const again = await fireBilling(evt + "_inv2", "invoice.payment_succeeded", {
    id: "in_acm_paying_1", object: "invoice", customer: "cus_acm_paying", amount_paid: 12300, billing_reason: "subscription_cycle", lines: { data: [] } });
  const pays2 = await q(`SELECT COUNT(*)::int AS c FROM platform_payments WHERE org_id=$1`, [PAY]);
  ok("the same invoice twice is still one payment", again.status === 200 && pays2[0].c === 1, pays2[0].c);
  const zero = await fireBilling(evt + "_inv0", "invoice.payment_succeeded", {
    id: "in_acm_empty_0", object: "invoice", customer: "cus_none", metadata: { orgId: EMPTY }, amount_paid: 0, billing_reason: "subscription_create", lines: { data: [] } });
  const pays0 = await q(`SELECT COUNT(*)::int AS c FROM platform_payments WHERE org_id=$1`, [EMPTY]);
  ok("a $0 trial-start invoice is not a payment", zero.status === 200 && pays0[0].c === 0, pays0[0].c);

  console.log("\n§1 · Metrics counts the paying customer and ignores the demo");
  const m = await api("GET", "/admin/metrics", supr);
  ok("Metrics answers", m.status === 200, m.status);
  const mrrRows = m.body.rows?.mrr || [];
  const payRow = mrrRows.find(r => r.id === PAY);
  ok("the paying customer is in MRR's rows at $123", payRow && payRow.monthly_revenue_cents === 12300, JSON.stringify(payRow));
  ok("…as a Customer, inferred from the subscription", payRow && payRow.kind === "customer", payRow && payRow.kind);
  ok("the demo org with a plan, a subscription id and $499 is NOT in MRR", !mrrRows.some(r => r.id === DEMO), mrrRows.map(r => r.id));
  ok("…it is in the left-out rows as a Demo", (m.body.rows?.left_out || []).some(r => r.id === DEMO && r.kind === "demo"));
  ok("…and so is Jonathan's own org, as an Internal test", (m.body.rows?.left_out || []).some(r => r.id === HQ && r.kind === "internal_test"));
  ok("…and the walk fixture, as a Fixture", (m.body.rows?.left_out || []).some(r => r.id === JUNK && r.kind === "fixture"));
  ok("MRR foots to its rows to the cent", m.body.mrr_cents === mrrRows.reduce((s, r) => s + r.monthly_revenue_cents, 0),
     m.body.mrr_cents + " vs rows");
  ok("paying customers is the count of those rows", m.body.paying_customers === (m.body.rows?.paying || []).length);
  ok("ARR is MRR times twelve", Math.abs(m.body.arr - m.body.mrr * 12) < 0.001);
  ok("Metrics says in one line how many it left out",
     /^Left out \d+ org/.test(m.body.left_out_sentence || "") && m.body.left_out_count === (m.body.rows?.left_out || []).length,
     m.body.left_out_sentence);
  // main-fix: the month MRR by month calls "this month" is Steward's own calendar's (routes/billing.js monthKey,
  // orgTime.DEFAULT_TZ), not UTC's: from 7 PM in New York on a month's last day, UTC is already in the next month.
  const OT = require("../shared/numbers/orgTime");
  const month = OT.orgToday({ timezone: OT.DEFAULT_TZ }, new Date(testNow())).slice(0, 7);
  const thisMonth = (m.body.by_month || []).find(r => r.month === month);
  ok("MRR by month counts the paid invoice this month", thisMonth && thisMonth.customers >= 1 && thisMonth.mrr_cents >= 12300, JSON.stringify(thisMonth));
  const dec = (m.body.by_month || []).find(r => r.month === "2026-12");
  ok("the default plan line reads 8 customers at December 2026", dec && dec.target === 8, JSON.stringify(dec));
  const tgt = await api("POST", "/admin/metrics/target", supr, { startMonth: "2026-12", startCustomers: 10, monthlyNet: 4, through: "2027-12" });
  const m2 = await api("GET", "/admin/metrics", supr);
  const feb = (m2.body.by_month || []).find(r => r.month === "2027-02");
  ok("Jonathan can set the plan line (10 by Dec, then 4 a month: 18 by Feb)", tgt.status === 200 && feb && feb.target === 18, JSON.stringify(feb));
  await q(`DELETE FROM admin_settings WHERE key='mrr_target'`);
  const list = await api("GET", "/admin/orgs", supr);
  const demoRow = (list.body || []).find(o => o.id === DEMO);
  ok("the org list shows the demo org's MRR as $0, not $499", demoRow && demoRow.monthly_revenue === 0 && demoRow.kind === "demo", JSON.stringify(demoRow && { k: demoRow.kind, m: demoRow.monthly_revenue }));

  console.log("\n§3 · an org with a Stripe subscription can't be deleted");
  const del = await api("DELETE", "/admin/orgs/" + PAY, supr, { confirm: true, confirmName: "Millbrook Food Pantry" });
  const still = await q(`SELECT id FROM orgs WHERE id=$1`, [PAY]);
  ok("delete is refused with 409 and says why", del.status === 409 && /subscription/.test(del.body.message || ""), del.status + " " + JSON.stringify(del.body));
  ok("…and the org is still there", still.length === 1);
  const noName = await api("DELETE", "/admin/orgs/" + EMPTY, supr, { confirm: true });
  ok("an empty org asks twice: without its name typed, nothing is deleted",
     noName.status === 400 && (await q(`SELECT id FROM orgs WHERE id=$1`, [EMPTY])).length === 1, noName.status);
  await q(`INSERT INTO donors (id, org_id, name, is_sample) VALUES ('d_acm_real', $1, 'Real Person', false)`, [EMPTY]);
  const realDel = await api("DELETE", "/admin/orgs/" + EMPTY, supr, { confirm: true, confirmName: "Hillcrest Youth Choir" });
  ok("an org with one real donor can't be deleted either", realDel.status === 409 && /real/.test(realDel.body.message || ""), realDel.status);
  await q(`DELETE FROM donors WHERE id='d_acm_real'`);
  await fix162(supr);

  console.log("\n§4 · the cleanup dry run changes nothing");
  const before = await snapshot();
  const auditBefore = (await q(`SELECT COUNT(*)::int AS c FROM fin_audit_log WHERE user_id='system:scripts/ci/admin-clean'`))[0].c;
  const out = execFileSync("node", [path.join(__dirname, "..", "scripts", "ci", "admin-clean.js")],
    { env: { ...process.env }, encoding: "utf8", timeout: 60000 });
  ok("the dry run says it is a dry run", /DRY RUN/.test(out) && /nothing was changed/i.test(out), out.slice(0, 200));
  ok("…prints the walk fixture for delete, by name and id", new RegExp(`DELETE\\s+Fixture\\s+${JUNK}\\s+ACM-9 Walk`).test(out));
  ok("…never proposes deleting the paying customer", !new RegExp(`DELETE\\s+\\S+( \\S+)?\\s+${PAY}`).test(out)
     && new RegExp(`KEEP\\s+Customer\\s+${PAY}`).test(out));
  ok("…and keeps the internal test org", new RegExp(`KEEP\\s+Internal test\\s+${HQ}`).test(out));
  // ONBOARD-1: Riverbend is a demo seeded BEFORE setup, so it has no donor;
  // the cleanup proposed deleting it until it joined the demo list.
  ok("…and keeps the Riverbend demo, which is empty on purpose",
     !/DELETE\s+\S+\s+org_riverbend_demo/.test(out) && (!/org_riverbend_demo/.test(out) || /KEEP\s+Demo\s+org_riverbend_demo/.test(out)), out.split("\n").filter(l => /riverbend/.test(l)));
  // A long list into a reader that starts late: every line arrives, the last one too (it exited with some still unsent).
  await q(`INSERT INTO orgs (id,name,org_slug) SELECT 'org_acm_long'||i, 'ACM-9 Walk '||repeat('x',300)||i, 'acm-long-'||i FROM generate_series(1,1200) i`);
  const long = await new Promise(done => {
    const p = require("child_process").spawn("node", [path.join(__dirname, "..", "scripts", "ci", "admin-clean.js")], { env: { ...process.env }, stdio: ["ignore", "pipe", "inherit"] });
    let text = ""; p.stdout.on("data", d => { text += d; }).pause(); setTimeout(() => p.stdout.resume(), 4000);
    p.on("close", () => done(text));
  }).finally(() => q(`DELETE FROM orgs WHERE id LIKE 'org\\_acm\\_long%'`));
  ok("…and a long list is printed to its last line, however late it is read", long.length > 400000 && /nothing was changed/i.test(long.slice(-200)), { length: long.length, end: long.slice(-80) });
  ok("nothing in orgs changed", (await snapshot()) === before);
  ok("…and no audit row was written",
     (await q(`SELECT COUNT(*)::int AS c FROM fin_audit_log WHERE user_id='system:scripts/ci/admin-clean'`))[0].c === auditBefore);
  const plan = require("../scripts/ci/admin-clean").decide;
  const guarded = plan({ id: "org_x", name: "f", stripe_subscription_id: "sub_1" }, { users: [{ email: "xjca2006+f@gmail.com" }], payments: 0, realDonors: 0 });
  ok("a junk org with a Stripe subscription is archived, never deleted", guarded.action === "archive", JSON.stringify(guarded));

  console.log("\n§5 · archive hides an org and undo brings it back");
  const [{ t0 }] = await q(`SELECT NOW() AS t0`);   // this run's rows only: the trail is append-only and keeps every earlier run's
  const arc = await api("POST", `/admin/orgs/${EMPTY}/archive`, supr, {});
  const l1 = await api("GET", "/admin/orgs", supr);
  const m3 = await api("GET", "/admin/metrics", supr);
  const e1 = l1.body.find(o => o.id === EMPTY);
  ok("archive answers", arc.status === 200, arc.status);
  ok("the org is archived and no longer counted", e1.archived === true && e1.counted === false);
  ok("…Metrics leaves it out as archived", !(m3.body.rows?.counted || []).some(r => r.id === EMPTY)
     && (m3.body.rows?.left_out || []).some(r => r.id === EMPTY));
  const un = await api("POST", `/admin/orgs/${EMPTY}/unarchive`, supr, {});
  const l2 = await api("GET", "/admin/orgs", supr);
  const e2 = l2.body.find(o => o.id === EMPTY);
  ok("undo brings it back, counted again", un.status === 200 && e2.archived === false && e2.counted === true, JSON.stringify({ a: e2.archived, c: e2.counted }));
  // ARCH-1: the audit row is written when the response finishes, after the
  // client already has its answer, so the trail is read until both rows are
  // there (a ceiling, not a sleep). CI read 1 on a busy runner (run 41249704829).
  const readAudit = () => q(`SELECT action FROM fin_audit_log WHERE request_path LIKE $1 AND created_at >= $2 ORDER BY created_at`, [`/admin/orgs/${EMPTY}/%archive`, t0]).catch(() => []);
  const audit = (await waitFor(async () => { const a = await readAudit(); return a.length >= 2 && a; }, { timeout: 15000 })) || await readAudit();
  ok("both are on the audit trail", audit.length >= 2, audit.length);

  console.log("\n§6 · Jonathan's orgs never get billing mail");
  ok("billing mail to an internal test org is refused",
     mailPolicy.orgMailDecision({ id: HQ, org_kind: "internal_test", onboarded_at: new Date(testNow()) }, "billing").send === false);
  ok("…and to a fixture", mailPolicy.orgMailDecision({ id: JUNK, org_kind: "fixture" }, "billing").send === false);
  ok("…but a customer still gets it", mailPolicy.orgMailDecision({ id: PAY, org_kind: "customer", onboarded_at: new Date(testNow()) }, "billing").send === true);
  ok("a +alias of Jonathan's address is Jonathan",
     ORG_KIND.inferKind({ id: "o", name: "Lit & culture" }, { users: [{ email: "xjca2006+lit@gmail.com" }] }).kind === "internal_test");
  const kindSet = await api("POST", `/admin/orgs/${EMPTY}/kind`, supr, { kind: "fixture" });
  const l3 = await api("GET", "/admin/orgs", supr);
  ok("a kind set in /admin wins over the guess", kindSet.status === 200 && l3.body.find(o => o.id === EMPTY).kind_source === "set"
     && l3.body.find(o => o.id === EMPTY).kind === "fixture");

  // §7 · KIND AND THE DEMO FLAG ARE ONE THING. Turning an org's Kind off Demo
  // must unlock its Email section; the old is_demo_org flag cannot keep it
  // locked behind the operator's back, and the mail it reads is read again.
  const s7m0 = await api("GET", `/admin/orgs/${FLAG}/mail`, supr);
  ok("§7 a demo-flagged org starts locked", s7m0.status === 200 && s7m0.body.locked === true);
  const toCustomer = await api("POST", `/admin/orgs/${FLAG}/kind`, supr, { kind: "customer" });
  const s7m1 = await api("GET", `/admin/orgs/${FLAG}/mail`, supr);
  ok("§7 Kind set to Customer unlocks the Email section", toCustomer.status === 200 && s7m1.body.locked === false && s7m1.body.demo === false,
     JSON.stringify({ locked: s7m1.body.locked, sentence: s7m1.body.lockedSentence }));
  const [f1] = await q(`SELECT is_demo_org, emails_enabled FROM orgs WHERE id=$1`, [FLAG]);
  ok("§7 …and clears the old demo flag", f1.is_demo_org === false);
  ok("§7 …but donor mail waits for the switch: it does not turn on by itself", f1.emails_enabled === false
     && s7m1.body.donorMailOn === false && s7m1.body.families.donor.sends === false);
  ok("§7 the /kind answer carries the Email section, so the panel can show it", toCustomer.body.mail && toCustomer.body.mail.locked === false);
  await api("POST", `/admin/orgs/${FLAG}/kind`, supr, { kind: "demo" });
  const [f2] = await q(`SELECT is_demo_org FROM orgs WHERE id=$1`, [FLAG]);
  const s7m2 = await api("GET", `/admin/orgs/${FLAG}/mail`, supr);
  ok("§7 Kind set back to Demo locks it again and sets the flag", f2.is_demo_org === true && s7m2.body.locked === true);
  await api("POST", `/admin/orgs/${FLAG}/kind`, supr, { kind: null });
  const s7m3 = await api("GET", `/admin/orgs/${FLAG}/mail`, supr);
  // FIX-50: an org is a demo only if its Kind is Demo, and a guess is never Demo.
  ok("§7 Steward's guess on a demo org is not a demo (FIX-50: only Kind = Demo is)", s7m3.body.locked === false);
  const panel = require("fs").readFileSync(path.join(__dirname, "../client/src/pages/AdminDashboard.jsx"), "utf8");
  const saveKind = (panel.match(/async function saveKind\([\s\S]*?\n  \}\n/) || [""])[0];
  ok("§7 the panel re-reads its Email section after a Kind save", /setMail\(/.test(saveKind) && /\/mail/.test(saveKind));

  await reset();
  await closeDb();
  summary();
})().catch(async e => { console.error(e); await closeDb().catch(() => {}); process.exit(1); });
