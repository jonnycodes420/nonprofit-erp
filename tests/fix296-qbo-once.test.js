// tests/fix296-qbo-once.test.js · FIX-296 part 1. A GIFT GOES TO QUICKBOOKS ONCE, FOR THE RIGHT PERSON, EVEN WHEN QUICKBOOKS
// DOESN'T ANSWER.
//
// Guards money: a gift there twice is income a nonprofit doesn't have, and an amount Steward says went that QuickBooks doesn't
// hold is a difference nobody is told about. Against tests/lib/pretendQuickBooks.js, which answers a repeated request number
// as Intuit does. After every case the two sides are compared: one entry there for each thing sent, at the amount Steward says.
//   §1  THE SIGN-IN is renewed once, for five gifts and for two servers at the same instant. Only a key QuickBooks no longer
//       takes says "connect again"; a sign-in service that is busy, down or silent doesn't.
//   §2  AN ANSWER THAT WAS LOST. The amount, fund, person or mapping changed before the next try: the first entry stands, and
//       what Steward says went is that entry. Also when QuickBooks no longer remembers the number, when the gift was deleted,
//       when a split was changed, and when another company was connected in between and then the first one again.
//   §3  A SERVER THAT STOPPED before the call, after it, and after the answer, for a gift, a deposit with a refund in it, a
//       refund and a register sale, with the mapping changed before the next try. The run is a process of its own (this file,
//       `run`), killed by its id.
//   §4  SLOW DOWN on gift 3 of 30: 2 went, 28 wait, none failed, no pause, and the next run finishes.
//   §5  TWO PRESSES AT ONCE, AND DISCONNECT in the middle of a run.
//   §6  WHOSE IT IS. Two people with one name, a couple with one email, a merge and its Undo.
//
// HOW IT GOES RED: docs/history/FIX-296.md. On main f6e7b04 every section fails.
// Standard scratch stack (tests/README.md). It boots its own two servers, so the sign-in service can be the stand-in's.
"use strict";
const net = require("net"), path = require("path"), { spawn } = require("child_process");
const ORG = "org_f296once", ROOT = path.join(__dirname, "..");

if (process.argv[2] === "run") {   // the run that gets killed: the hourly job's own call, in a process of its own
  require(path.join(ROOT, "server/qbo/qboSync")).syncGifts({ orgId: ORG, all: true, who: { id: "system:qbo/auto-sync", name: "Steward (QuickBooks auto-sync)" }, tokenFor: null })
    .then(() => process.exit(0), e => { console.error(e); process.exit(1); });
} else (async () => {
  const { testNow } = require("./clock"), bcrypt = require("bcryptjs"), { Client } = require("pg"), Q = require("./lib/pretendQuickBooks").pretend();
  const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
  const wait = ms => new Promise(r => setTimeout(r, ms)), until = async (fn, ms = 20000) => { for (const end = testNow() + ms; testNow() < end; await wait(60)) if (await fn()) return true; return false; };
  const soon = (p, ms = 20000) => Promise.race([p.then(() => true), wait(ms).then(() => false)]);
  const books = await Q.listen(), web = await freePort(), worker = await freePort();
  process.env.BASE = `http://localhost:${web}`;
  const env = { ...process.env, TEST_MODE: "1", DISABLE_BACKGROUND_TICKS: "1", SESSION_CACHE_TTL_MS: "0", SENTRY_DSN: "", JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: process.env.RESEND_API_KEY || "re_dummy_local",
    STEWARD_CREDENTIAL_KEY: process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789", INTUIT_API_BASE: `http://localhost:${books}`, OAUTH_TOKEN_BASE: `http://localhost:${books}`,
    INTUIT_CLIENT_ID: "f296-fake-id", INTUIT_CLIENT_SECRET: "f296-fake-secret", INTUIT_REDIRECT_URI: "https://app.example/oauth/intuit/callback" };
  Object.assign(process.env, { STEWARD_CREDENTIAL_KEY: env.STEWARD_CREDENTIAL_KEY });
  const { ok, summary, login, api, q, closeDb } = require("./helpers");
  const is = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), { got, want });
  const boot = port => spawn(process.execPath, ["server.js"], { cwd: ROOT, env: { ...env, PORT: String(port) }, stdio: ["ignore", "ignore", process.env.FIX296_DEBUG ? "inherit" : "ignore"] });
  const up = port => until(() => fetch(`http://localhost:${port}/health`).then(r => r.ok).catch(() => false), 150000);

  const REALM = "9341450000000296", OTHER = "9341450000000297", D = "2026-10-10", GEN = "81", CAMP = "82", BANK = "35", FEES = "60", SALES = "83";
  const to = id => ({ accountId: id, accountName: { 81: "Donations", 82: "Camp income", 83: "Store sales" }[id] });
  const mapping = (gen = GEN, x = {}) => ({ mode: "salesreceipt", bankChosen: true, startDate: "2026-09-01", depositAccount: { id: BANK, name: "Checking" }, feeAccount: { id: FEES, name: "Fees" }, funds: { f296_gen: to(gen), f296_camp: to(CAMP) }, types: { sale: to(SALES) }, ...x });
  const TABLES = ["books_check_rows", "books_checks", "bookkeeping_entries", "gift_refund_facts", "processor_payouts", "gift_bookkeeping_syncs", "bookkeeping_customers", "pos_sales", "fin_transactions", "thank_you_drafts", "receipts", "interactions", "gift_fund_lines", "tasks", "threads", "gifts"];
  const clear = async tables => { for (const t of tables) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {}); };
  const wipe = async () => { // everything of this org's, whatever a route wrote beside it
    const tables = (await q("SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'")).map(r => r.t);
    for (let n = 0; n < 4; n++) { await clear(tables); if (await q("DELETE FROM orgs WHERE id=$1", [ORG]).then(() => true).catch(() => false)) return; } };
  const gift = (id, amount, x = {}) => { const r = { id, org_id: ORG, donor_id: "p296_ada", amount, date: D, type: "check", fund_id: "f296_gen", payment_method: "check", created_by: "system:test", created_by_name: "fix296 suite", ...x }, k = Object.keys(r);
    return q(`INSERT INTO gifts (${k}) VALUES (${k.map((_, i) => "$" + (i + 1))})`, Object.values(r)); };
  const person = (id, name, email) => q("INSERT INTO donors (id,org_id,name,email,person_types) VALUES ($1,$2,$3,$4,'[\"donor\"]'::jsonb)", [id, ORG, name, email]);
  const map = (m, realm = REALM) => q("UPDATE bookkeeping_connections SET mapping=$2::jsonb, realm_id=$3 WHERE org_id=$1", [ORG, JSON.stringify({ qbo: { ...m, realmId: undefined } }), realm]);
  // Every case starts with nothing sent and an empty company.
  const start = async (m = mapping()) => { await clear(TABLES); Q.reset();
    await q("UPDATE bookkeeping_connections SET status='active', sync_lock_until=NULL, credentials_sealed=NULL, last_error=NULL WHERE org_id=$1", [ORG]);
    await q("UPDATE bookkeeping_connections SET sync_fail_streak=0, sync_paused_at=NULL WHERE org_id=$1", [ORG]).catch(() => {});   // the first run ever makes these two columns (qboPause.js)
    await q("UPDATE bookkeeping_connections SET sync_stop=NULL WHERE org_id=$1", [ORG]).catch(() => {});
    await map(m); };
  const servers = [];
  try {
    servers.push(boot(web)); const one = await up(web);
    servers.push(boot(worker)); ok("two servers are up on one database", one && await up(worker)); if (!one) return;
    await require("../server/finance/qboPause").ready();   // its two columns are made on first use
    await wipe();
    await q("INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,qbo_sync_enabled) VALUES ($1,'Quarry Lane Arts','quarry-lane-arts-296',1,'active','team',true)", [ORG]);
    await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_f296o',$1,'admin@f296once-fixture.org',$2,'Quarry Admin','admin')", [ORG, bcrypt.hashSync("loadtest1234", 4)]);
    await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('f296_gen',$1,'General',false),('f296_camp',$1,'Camp',true)", [ORG]);
    await person("p296_ada", "Ada Quarrington", "ada@f296once-fixture.org"); await person("p296_bo", "Bo Quarrington", "bo@f296once-fixture.org");
    await q("INSERT INTO bookkeeping_connections (id,org_id,vendor,status,realm_id,mapping,created_by,created_by_name) VALUES ('bkc_f296o',$1,'quickbooks','active',$2,'{}'::jsonb,'system:test','fix296 suite')", [ORG, REALM]);
    const tok = await login("admin@f296once-fixture.org"), on = (port, method, p, body) => fetch(`http://localhost:${port}${p}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` }, body: body && JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json().catch(() => ({})) }));
    const sync = async (body = { all: true }) => (await api("POST", "/qbo/sync", tok, body)).body || {};
    const rows = () => q("SELECT gift_id AS id, status, amount_cents, qbo_id, error, error_code FROM gift_bookkeeping_syncs WHERE org_id=$1 ORDER BY 1", [ORG]);
    const entries = () => q("SELECT kind, source_key AS id, status, amount_cents, qbo_id, error, error_code FROM bookkeeping_entries WHERE org_id=$1 ORDER BY 1,2", [ORG]);
    const cents = t => t.Line.reduce((n, l) => n + Math.round(l.Amount * 100), 0), who = t => (Q.books.Customer.find(c => c.Id === t.CustomerRef.value) || {}).DisplayName;
    const acct = l => (l.DepositLineDetail ? l.DepositLineDetail.AccountRef.value : (Q.books.Item.find(i => i.Id === l.SalesItemLineDetail.ItemRef.value) || { IncomeAccountRef: {} }).IncomeAccountRef.value);
    const there = (kind = "SalesReceipt") => Q.books[kind].map(t => [cents(t), t.Line.map(acct).join("+"), t.CustomerRef ? who(t) : null]);
    const status = async () => (await rows()).reduce((m, r) => ({ ...m, [r.status]: (m[r.status] || 0) + 1 }), {});
    // An hour and a half later: a stopped server's claim and its turn have run out. `forgot`: QuickBooks keeps no number that long.
    const later = async ({ forgot = false } = {}) => { if (forgot) Q.numbers.forget();
      for (const t of ["gift_bookkeeping_syncs", "bookkeeping_entries"]) { await q(`UPDATE ${t} SET updated_at=NOW() - INTERVAL '90 minutes' WHERE org_id=$1`, [ORG]); if (forgot) await q(`UPDATE ${t} SET tried_at=NOW() - INTERVAL '90 minutes' WHERE org_id=$1 AND tried_at IS NOT NULL`, [ORG]).catch(() => {}); }
      await q("UPDATE bookkeeping_connections SET sync_lock_until=NULL WHERE org_id=$1", [ORG]); };

    // ── §1 · THE SIGN-IN ───────────────────────────────────────────────────
    const { sealBag } = await import("../shared/secretBox.js");
    const oldSignIn = async () => { await q("UPDATE bookkeeping_connections SET credentials_sealed=$2, token_expires_at=NOW() - INTERVAL '1 hour' WHERE org_id=$1", [ORG, sealBag({ accessToken: "an old one", refreshToken: Q.refresh }, { aad: ORG })]); };
    const five = async () => { await start(); await oldSignIn(); for (let i = 1; i <= 5; i++) await gift(`g296_five${i}`, 10 * i); };
    await five(); await sync();
    is("§1 five gifts with an old sign-in: five sent, one renewal", [await status(), there().length, Q.renewals], [{ synced: 5 }, 5, 1]);
    await start(); await oldSignIn();
    const both = await Promise.all([web, worker, web, worker].map(p => on(p, "POST", "/qbo/lists")));
    is("§1 two servers asking at the same instant renew it once, and all of them are answered", [both.map(r => r.status), Q.renewals], [[200, 200, 200, 200], 1]);
    await oldSignIn(); is("§1 the next old sign-in is renewed with the key it was given last", [(await on(worker, "POST", "/qbo/lists")).status, Q.renewals], [200, 2]);
    const again = /connect (it|quickbooks)? ?again|reconnect/i;
    for (const [name, how, says] of [["a key QuickBooks no longer takes", { status: 400, body: { error: "invalid_grant" } }, true], ["a rule that a person signs in again", { status: 400, body: { error: "interaction_required" } }, true],
      ["a refusal in a list of its own", { status: 401, body: { errors: [{ code: "FORBIDDEN" }] } }, true], ["a refusal of Steward's own keys", { status: 401, body: { error: "invalid_client" } }, true], ["a 400 nobody can read", { status: 400 }, true], ["a 408 from it", { status: 408 }, false], ["a 503 from its sign-in service", { status: 503 }, false], ["a 429 from it", { status: 429 }, false], ["silence from it", "silence", false]]) {
      await five(); Q.signIn = how; const r = await sync(), card = (await api("GET", "/qbo", tok)).body, said = JSON.stringify([r, card.stopped || null, (await rows()).map(x => x.error)]);
      is(`§1 ${name} ${says ? "says connect it again" : "never does"}, and fails no gift`, [again.test(said), (await status()).failed || 0, there().length], [says, 0, 0]);
      if (!says) { Q.signIn = null; await sync().then(r2 => (r2.error === "wait" ? q("UPDATE bookkeeping_connections SET sync_stop=NULL WHERE org_id=$1", [ORG]).then(() => sync()) : r2)); is(`§1 after ${name}, the next run sends all five`, [await status(), there().length], [{ synced: 5 }, 5]); }
    }

    // ── §2 · AN ANSWER THAT WAS LOST ───────────────────────────────────────
    const change = {
      amount: id => api("PUT", `/gifts/${id}`, tok, { amount: 300 }), fund: id => api("PUT", `/gifts/${id}`, tok, { amount: 100, fund_id: "f296_camp", fundId: "f296_camp" }),
      person: id => q("UPDATE gifts SET donor_id='p296_bo' WHERE id=$1", [id]), mapping: () => map(mapping(CAMP)),
      split: id => q("DELETE FROM gift_fund_lines WHERE org_id=$1 AND gift_id=$2", [ORG, id]) };
    for (const forgot of [false, true]) for (const [what, make] of Object.entries(change)) {
      const id = `g296_${what}${forgot ? "_f" : ""}`; await start(); await gift(id, 100);
      if (what === "split") await q("INSERT INTO gift_fund_lines (id,org_id,gift_id,fund_id,amount,created_by,created_by_name) VALUES ($1||'_a',$2,$1,'f296_gen',60,'system:test','fix296 suite'),($1||'_b',$2,$1,'f296_camp',40,'system:test','fix296 suite')", [id, ORG]);
      Q.lose.SalesReceipt = 1; await sync();
      const first = there(); await make(id); await later({ forgot }); await sync(); await sync();
      is(`§2 the answer is lost, the ${what} changes${forgot ? ", QuickBooks forgets the number" : ""}, and it is tried again: one entry, as it was first sent, and Steward says that amount`,
        [there(), (await rows()).map(r => [r.status, r.amount_cents, r.qbo_id])], [first, [["synced", 10000, (Q.books.SalesReceipt[0] || {}).Id]]]);
    }
    await start(); await gift("g296_gone", 100); Q.lose.SalesReceipt = 1; await sync(); await api("DELETE", "/gifts/g296_gone", tok); await later(); await sync();
    const gone = (await api("GET", "/qbo/pending", tok)).body;
    is("§2 the gift is deleted before anybody knows: one entry, and Steward says to void it there", [there().length, (gone.voided || []).map(v => [v.id, v.cents])], [1, [["g296_gone", 10000]]]);
    await start(); await gift("g296_never", 100); Q.answer.SalesReceipt = () => ({ status: 503 }); await sync(); await api("DELETE", "/gifts/g296_never", tok); Q.answer = {}; await later({ forgot: true }); await sync();
    is("§2 deleted, and it never got there: nothing is sent for it", there().length, 0);
    await start(); await gift("g296_two", 100); Q.lose.SalesReceipt = 1; await sync();
    await map(mapping(CAMP), OTHER); await later(); await sync(); await map(mapping(CAMP)); await later(); await sync();
    is("§2 another company in between, then the first again: one entry in each", Q.books.SalesReceipt.map(t => [t.realm, cents(t)]).sort(), [[REALM, 10000], [OTHER, 10000]]);

    // FIX-241: the words of the entry aren't what went any more, so the number alone is no proof, and it is looked for first.
    for (const own of [false, true]) {
      const id = own ? "p296_erased2" : "p296_erased", g = own ? "g296_erased2" : "g296_erased", called = own ? "Delphine Arkwright-Moss" : "Cyrus Quennell-Marsh";
      await person(id, called, `${id}@f296once-fixture.org`); await start(); await gift(g, 100, { donor_id: id, notes: `For ${called}'s class` });
      Q.lose.SalesReceipt = 1; await sync(); if (own) Q.touch("SalesReceipt", Q.books.SalesReceipt[0].Id, { DocNumber: "7731" });
      const er = await api("POST", `/donors/${id}/erase`, tok, { confirm: "ERASE" }), last = called.split(" ")[1];
      const named = async () => (await q("SELECT (SELECT COUNT(*) FROM gift_bookkeeping_syncs t WHERE org_id=$1 AND t::text ILIKE $2)::int + (SELECT COUNT(*) FROM bookkeeping_customers t WHERE org_id=$1 AND t::text ILIKE $2)::int AS n", [ORG, `%${last}%`]))[0].n;
      const kept = await named(); await later(); Q.numbers.forget(); await sync(); await sync();
      is(`§2 the donor is erased before anybody knows${own ? ", and QuickBooks gave it a number of its own" : ""}: one entry there, none sent twice, and nothing here has their name`,
        [er.status, there().length, (await rows()).map(r => r.status), kept, await named()], [200, 1, [own ? "failed" : "synced"], 0, 0]);
    }

    // FIX-241: erased while the entry was being made, before it went. Nothing goes, and a gift of somebody erased waits for nobody (FIX-81).
    {
      const id = "p296_during", g = "g296_during"; await person(id, "Isolde Farrant-Weir", `${id}@f296once-fixture.org`); await start(); await gift(g, 100, { donor_id: id });
      const h = Q.holdOn("Customer"), run = sync(), at = await soon(h.reached), er = await api("POST", `/donors/${id}/erase`, tok, { confirm: "ERASE" }); h.go(); await run;
      const kept = (await q("SELECT COUNT(*)::int AS n FROM gift_bookkeeping_syncs t WHERE org_id=$1 AND t::text ILIKE '%Farrant%'", [ORG]))[0].n, first = there().length;
      await q("UPDATE donors SET erased_at = erased_at - INTERVAL '5 minutes' WHERE id=$1", [id]); await later(); await sync();
      is("§2 the donor is erased while their entry is being made: nothing of it is kept or sent, then or on the next run", [at, er.status, kept, first, there().length, JSON.stringify(Q.books.SalesReceipt).includes("Farrant")], [true, 200, 0, 0, 0, false]);
    }

    // ── §3 · A SERVER THAT STOPPED ─────────────────────────────────────────
    const child = () => { const c = spawn(process.execPath, [__filename, "run"], { cwd: ROOT, env, stdio: ["ignore", "ignore", process.env.FIX296_DEBUG ? "inherit" : "ignore"] }); c.over = new Promise(r => c.on("exit", r)); return c; };
    const kill = async c => { c.kill("SIGKILL"); await c.over; };
    const stop = { // each returns true when the run was really caught there
      "before the call": async () => { const h = Q.holdOn("query"), c = child(), got = await soon(h.reached); await kill(c); h.go(); await wait(150); return got; },
      "after the call": async kind => { const h = Q.holdOn(kind), c = child(), got = await soon(h.reached); await kill(c); h.go(); return got; },
      "after the answer": async kind => { // the answer arrives, and the run stops before it can write it down
        const h = Q.holdOn(kind), c = child(), got = await soon(h.reached), db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect();
        try {
          await db.query("BEGIN"); for (const t of ["gift_bookkeeping_syncs", "bookkeeping_entries"]) await db.query(`SELECT id FROM ${t} WHERE org_id=$1 FOR UPDATE`, [ORG]);
          h.go();
          const stuck = () => q("SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%SET status=%'"), at = await until(async () => (await stuck()).length > 0);
          const pids = (await stuck()).map(r => r.pid); await kill(c); for (const p of pids) await q("SELECT pg_terminate_backend($1)", [p]);
          return got && at;
        } finally { await db.query("ROLLBACK"); await db.end(); } } };
    const deposits = m => mapping(m, { mode: "deposit" });
    const kinds = {
      "a gift": ["SalesReceipt", 10000, () => gift("g296_k", 100), mapping],
      "a deposit with a refund in it": ["Deposit", 14476, async () => {
        await gift("g296_pa", 100, { type: "online", payment_method: "card", stripe_payment_id: "pi_296a", processor_fee_amount: 3.2 }); await gift("g296_pb", 60, { type: "online", payment_method: "card", stripe_payment_id: "pi_296b", processor_fee_amount: 2.04 });
        await gift("g296_pback", -10, { type: "refund", refund_of: "g296_pb", date: "2026-10-11" });
        const l = (id, kind, gross, fee, pi) => ({ id, kind, type: kind, gross, fee, net: gross - fee, pi });
        await q("INSERT INTO processor_payouts (id,org_id,provider,payout_ref,amount_cents,arrived_on,lines,created_by,created_by_name) VALUES ('ppo_296',$1,'stripe','po_296',14476,'2026-10-12',$2::jsonb,'system:test','fix296 suite')",
          [ORG, JSON.stringify([l("t1", "charge", 10000, 320, "pi_296a"), l("t2", "charge", 6000, 204, "pi_296b"), l("t3", "refund", -1000, 0, "pi_296b")])]); }, deposits],
      "a refund": ["RefundReceipt", 4000, async () => { await gift("g296_r", 100); await sync(); await gift("g296_rback", -40, { type: "refund", refund_of: "g296_r", date: "2026-10-11" }); await map(mapping()); }, mapping],
      "a register sale": ["SalesReceipt", 1200, () => q("INSERT INTO pos_sales (id,org_id,external_id,occurred_on,total_cents,gift_cents,other_cents) VALUES ('pos_296',$1,'sq_296',$2,1200,0,1200)", [ORG, D]), mapping] };
    for (const [name, [kind, total, make, m]] of Object.entries(kinds)) for (const [when, act] of Object.entries(stop)) for (const forgot of when === "before the call" ? [false] : [false, true]) {
      await start(m()); await make(); const before = Q.books[kind].length, caught = await act(kind);
      await map(m(CAMP)); await later({ forgot }); await sync(); await sync();
      const all = [...(await rows()), ...(await entries())], mine = Q.books[kind].slice(before);
      is(`§3 the server stops ${when}, ${name}${forgot ? ", and QuickBooks forgets the number" : ""}: one entry, and Steward knows which`,
        [caught, mine.map(cents), all.every(r => r.status === "synced"), all.some(r => r.qbo_id === (mine[0] || {}).Id)], [true, [total], true, true]);
    }

    // ── §4 · SLOW DOWN ─────────────────────────────────────────────────────
    await start(); for (let i = 10; i < 40; i++) await gift(`g296_s${i}`, i);
    Q.answer.SalesReceipt = (_, n) => (n >= 3 ? { status: 429 } : null);
    const slow = await sync(), panel = (await api("GET", "/qbo", tok)).body, wants = (await api("GET", "/qbo/pending", tok)).body;
    is("§4 slow down on gift 3 of 30: two went, 28 wait, none failed, and nobody asked again", [there().length, wants.count, (await status()).failed || 0, Q.posts("SalesReceipt").length], [2, 28, 0, 3]);
    const left = (await q("SELECT SUM(amount)::numeric AS n FROM gifts WHERE org_id=$1 AND id NOT IN (SELECT gift_id FROM gift_bookkeeping_syncs WHERE org_id=$1 AND status='synced')", [ORG]))[0].n;
    is("§4 the panel says so, with the amount still waiting", [/slow down/i.test((panel.stopped || {}).sentence || ""), (panel.stopped || { waiting: {} }).waiting, slow.synced], [true, { count: 28, cents: Math.round(Number(left) * 100), since: "2026-09-01" }, 2]);
    const calls = Q.calls.length; for (let i = 0; i < 4; i++) await sync();
    const [c4] = await q("SELECT sync_paused_at FROM bookkeeping_connections WHERE org_id=$1", [ORG]);
    is("§4 pressing again inside the minute asks QuickBooks nothing, and pauses nothing", [Q.calls.length - calls, c4.sync_paused_at], [0, null]);
    Q.answer = {}; await q("UPDATE bookkeeping_connections SET sync_stop=jsonb_set(sync_stop,'{retryAt}',to_jsonb((NOW() - INTERVAL '1 second')::text)) WHERE org_id=$1", [ORG]).catch(() => {}); await sync();
    is("§4 the next run after that sends the other 28, once each", [there().length, new Set(Q.books.SalesReceipt.map(t => t.DocNumber)).size, await status()], [30, 30, { synced: 30 }]);

    // ── §4 · ONE THAT QUICKBOOKS FAILS ON, AND NOTHING WRONG WITH THE REST ─────
    const hourly = async n => { for (let i = 0; i < n; i++) { await later(); await q("UPDATE bookkeeping_connections SET sync_stop=NULL WHERE org_id=$1 AND sync_stop->>'why'='slow'", [ORG]); await sync(); } };
    const says = async () => ((await api("GET", "/qbo", tok)).body.stopped || {}).sentence || null, listed = async () => (await api("GET", "/qbo/pending", tok)).body;
    const own = { status: 500, body: { Fault: { type: "SystemFault", Error: [{ code: "10000", Message: "An application error has occurred while processing your request" }] } } };
    for (const [name, bad] of [["a 500", own], ["a 400 with no reason", { status: 400, body: {} }]]) {
      await start(); for (let i = 1; i <= 9; i++) await gift(`g296_t${i}`, i);
      Q.answer.SalesReceipt = b => (/t2$/.test(b.DocNumber) ? bad : null); await sync();
      const seen = [there().length, await says(), (await listed()).rows.map(r => [r.giftId, /problem on its side/.test(r.problem || "")])]; await sync(); const twice = await says(); await hourly(4);
      is(`§4 ${name} on one gift of nine: the other eight go in the first run, that one is on the list with its reason, and nobody says QuickBooks isn't answering`,
        [seen, twice, there().length, await says(), Q.calls.filter(c => c.kind === "SalesReceipt" && c.rid).length > 9], [[8, null, [["g296_t2", true]]], null, 8, null, true]);
      Q.answer = {}; Q.numbers.forget(); await hourly(1);
      is(`§4 …and when QuickBooks takes it, it goes once`, [there().length, new Set(Q.books.SalesReceipt.map(t => t.DocNumber)).size, await status()], [9, 9, { synced: 9 }]);
    }
    await start(); for (let i = 1; i <= 6; i++) await gift(`g296_u${i}`, i);
    Q.answer.SalesReceipt = b => (/u[12]$/.test(b.DocNumber) ? own : null); await hourly(3);
    is("§4 two of them, next to each other: the other four still go, and in the end only those two are left", [there().length, await says(), (await listed()).rows.map(r => r.giftId)], [4, null, ["g296_u1", "g296_u2"]]);
    await start(); await gift("g296_v0", 1, { donor_id: "p296_bo", date: "2026-10-01" }); await gift("g296_v1", 2, { donor_id: "p296_bo", date: "2026-10-01" }); for (let i = 2; i <= 5; i++) await gift(`g296_v${i}`, i);
    Q.answer.Customer = b => (/^Bo/.test(b.DisplayName) ? own : null); await sync();
    is("§4 a customer it fails on: the four gifts of somebody else go, and the customer is asked for once in the run", [there().length, Q.calls.filter(c => c.kind === "Customer").length, (await listed()).rows.map(r => [r.giftId, /Nothing was sent/.test(r.problem || "")])], [4, 2, [["g296_v0", true], ["g296_v1", true]]]);
    Q.answer = {}; await hourly(1); is("§4 …and theirs go when it is over", [there().length, await status()], [6, { synced: 6 }]);
    await start(); await gift("g296_w1", 1, { fund_id: "f296_camp", date: "2026-10-01" }); for (let i = 2; i <= 5; i++) await gift(`g296_w${i}`, i);
    Q.answer.Item = b => (b.IncomeAccountRef.value === CAMP ? own : null); await sync();
    is("§4 an item it fails on holds only the gifts that need it", [there().length, await says()], [4, null]);
    await start(deposits());
    for (const n of [1, 2, 3]) { await gift(`g296_x${n}`, 10 * n, { deposit_ref: `po_x${n}`, deposited_on: "2026-10-12" }); }
    Q.answer.Deposit = b => (/po_x1/.test(b.PrivateNote) ? own : null); await hourly(2);
    is("§4 a deposit it fails on: the other two go", [there("Deposit").map(x => x[0]).sort(), await says()], [[2000, 3000], null]);
    // Everything fails the same way: that is QuickBooks, not a gift.
    await start(); for (let i = 1; i <= 8; i++) await gift(`g296_y${i}`, i); Q.answer = Object.fromEntries(["Customer", "Item", "SalesReceipt", "query"].map(k => [k, () => ({ status: 503 })])); await sync();
    const down = await listed(), asked1 = Q.calls.length;
    is("§4 QuickBooks is down for all of it: the run stops, says so, and no gift is marked as having a problem", [/isn't answering/.test(await says() || ""), down.count, down.rows.filter(r => r.problem).length, asked1 <= 3], [true, 8, 0, true]);
    Q.answer = {}; await hourly(1); is("§4 …and the next run sends them all", [there().length, await status()], [8, { synced: 8 }]);
    await start(); for (let i = 1; i <= 8; i++) await gift(`g296_z${i}`, i); Q.answer.SalesReceipt = () => ({ status: 503 }); await sync();
    is("§4 it takes no entry at all: two are tried, and the run stops there", [Q.posts("SalesReceipt").length, /isn't answering/.test(await says() || "")], [2, true]);
    Q.answer = {}; await hourly(1); is("§4 …and the next run sends them all, once each", [there().length, await status()], [8, { synced: 8 }]);
    // An open try whose gift has left Pending, and QuickBooks can't say.
    await start(); await gift("g296_lost", 100); Q.lose.SalesReceipt = 1; await sync(); await q("UPDATE gifts SET date='2026-08-01' WHERE id='g296_lost'");
    Q.books.SalesReceipt.push({ ...Q.books.SalesReceipt[0], Id: "9001" }); await later({ forgot: true }); await sync();
    const lost = await listed(), row1 = (lost.open || [])[0] || {};
    is("§4 a gift that left Pending while nobody can tell whether it arrived has a row of its own", [lost.count, (lost.open || []).length, row1.cents, /Look there first/.test(row1.problem || "")], [0, 1, 10000, true]);
    const opens = await api("GET", `/figures/qbo-entry/rows?of=open-gift&id=${encodeURIComponent(((row1.source || {}).params || {}).id)}`, tok);
    await api("POST", "/qbo/skip", tok, { giftIds: ["g296_lost"] });
    is("§4 …and Skip takes it off", [((await listed()).open || []).length, (await status()).skipped], [0, 1]);
    ok("§4 …and its amount opens the row", opens.status === 200 && ((shown) => !shown.includes("9001") && /100/.test(shown))(JSON.stringify(opens.body).replace(/gbs_[0-9a-f]+/g, "")), opens);   // our own random ids can hold "9001" by chance

    // ── §5 · TWO PRESSES, AND DISCONNECT ───────────────────────────────────
    await start(); for (let i = 1; i <= 6; i++) await gift(`g296_p${i}`, i);
    await Promise.all([web, worker, web].map(p => on(p, "POST", "/qbo/sync", { all: true }))); await sync();
    is("§5 three presses on two servers send six gifts once each", [there().length, await status()], [6, { synced: 6 }]);
    await start(); for (let i = 1; i <= 6; i++) await gift(`g296_d${i}`, i);
    const h = Q.holdOn("SalesReceipt"), going = sync(); await soon(h.reached);
    const cut = await api("POST", "/bookkeeping/bkc_f296o/disconnect", tok, {}); h.go(); await going;
    is("§5 disconnecting in the middle: the one already sent is known, and nothing more goes", [cut.status, there().length, (await rows()).filter(r => r.status === "synced").length, (await status()).failed || 0], [200, 1, 1, 0]);

    // ── §6 · WHOSE IT IS ───────────────────────────────────────────────────
    await start(); await person("p296_ada2", "Ada Quarrington", "second@f296once-fixture.org"); await person("p296_cy", "Cy Quarrington", "ada@f296once-fixture.org");
    const ask = async id => (((await api("GET", "/qbo/pending", tok)).body.rows || []).find(r => r.giftId === id) || {});
    await gift("g296_n1", 10); await gift("g296_n2", 20, { donor_id: "p296_ada2" }); await gift("g296_n3", 30, { donor_id: "p296_cy" });
    await sync({ giftIds: ["g296_n1"] }); await sync();
    const n2 = await ask("g296_n2"), n3 = await ask("g296_n3");
    is("§6 a second person with the name, and a second with the email, wait and are asked about. Nothing went under the first", [there(), !!n2.ask, !!n3.ask], [[[1000, GEN, "Ada Quarrington"]], true, true]);
    const say = (id, a, same) => api("POST", "/qbo/customer", tok, { giftId: id, customerId: (a.ask || {}).customerId, same });
    const said = [(await say("g296_n2", n2, false)).status, (await say("g296_n3", n3, true)).status, (await say("g296_n3", n3, true)).status]; await sync();
    is("§6 Add a new customer makes one, Same person uses theirs, and an answered question can't be answered twice", [said, there()], [[200, 200, 409], [[1000, GEN, "Ada Quarrington"], [2000, GEN, "Ada Quarrington (second@f296once-fixture.org)"], [3000, GEN, "Ada Quarrington"]].sort((a, b) => a[0] - b[0])]);
    const merged = await api("POST", "/data-health/merge", tok, { keptId: "p296_ada", mergedId: "p296_ada2" });
    await gift("g296_n4", 40); await sync();
    const undone = await api("POST", `/data-health/merges/${merged.body && (merged.body.mergeId || merged.body.id)}/undo`, tok, {});
    await gift("g296_n5", 50); await gift("g296_n6", 60, { donor_id: "p296_ada2" }); await sync();
    is("§6 merged: the kept person's customer is used. Undone: each has their own again", [merged.status, undone.status, there().slice(3).sort((a, b) => a[0] - b[0])],
      [201, 200, [[4000, GEN, "Ada Quarrington"], [5000, GEN, "Ada Quarrington"], [6000, GEN, "Ada Quarrington (second@f296once-fixture.org)"]]]);
    is("no request number was run twice, and nothing in any case went without one", Q.calls.filter(c => c.kind && !c.rid).length, 0);
  } catch (e) { ok("the suite ran to the end", false, e.stack); }
  finally { await wipe().catch(() => {}); servers.forEach(s => s.kill()); await Q.close(); await closeDb(); }
  summary();
})();
