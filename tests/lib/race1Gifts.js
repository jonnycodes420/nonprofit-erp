// tests/lib/race1Gifts.js · FIX-139, run by tests/race1-concurrency.test.js §4. TWO DOORS BRING IN ONE GIFT AT ONCE.
//
// Every door asks "is this gift already here?" and then writes. Each pair below is the same person, amount and day with
// a different payment id. The first door is stopped in the gap, its answer ("no") in hand and its gift not yet written
// (server/shared/raceHold.js, `gift-gap:<door>:…`), and the second is started meanwhile. Then both go on.
//   · one gift, one question where the door asks, the right total for the person, one line in Finance
//   · the two answers; twenty different donors; the same amount in two organizations; a slow read from Stripe
//   · a file being saved: a source waits for it, and a recent gift of a file is asked about again as it is written
//
// HOW IT GOES RED: let giftGate.js `enter` hand back without taking the lock, and every pair is two gifts. On main, with only
// the holds put in, all of them were (docs/history/FIX-139.md).
"use strict";
const http = require("http");
const { Client } = require("pg");
const bcrypt = require("bcryptjs");
const { hold, waiters, until } = require("./raceHold");
const { drainQueue } = require("./drainQueue");
const { PROVIDERS, start } = require("../fix113/providers");
const { assertSurfacesAgree } = require("./surfacesAgree");
const stripeLib = require("stripe")("sk_test_dummy");

const ORG = "org_race1g", OTHER = "org_race1h", ORGS = [ORG, OTHER];

module.exports = async function gifts({ ok, q, api, login, BASE, civilToday, civilPlusDays, STRIPE_MOCK_PORT }) {
  const world = Object.fromEntries(Object.keys(PROVIDERS).map(k => [k, { list: [], newKey: null, hits: [] }]));
  const providers = await start(world, Number(process.env.CALENDAR_MOCK_PORT || 5618));
  // Stripe's own API: the history a source reads, and one donation's charge, which answers when `slow` says so.
  let slow = null;
  const stripeMock = http.createServer(async (req, res) => {
    if (!req.url.startsWith("/v1/charges/ch_")) return providers.emit("request", req, res);
    if (slow) await slow;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id: "ch_race1", object: "charge", payment_method_details: { type: "card" }, balance_transaction: { id: "txn", object: "balance_transaction", fee: 103 } }));
  });
  await new Promise((r, j) => stripeMock.once("error", j).listen(STRIPE_MOCK_PORT, r));
  const day = civilToday(), tok = {};
  try {
    const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
    for (const org of ORGS) {
      for (let pass = 0; pass < 6; pass++) {
        for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [org]).catch(() => {});
        if (await q(`DELETE FROM orgs WHERE id=$1`, [org]).then(() => true).catch(() => false)) break;
      }
      await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,stripe_account_id)
               VALUES ($1,$1,$2,1,'active','team','America/New_York',$3)`, [org, org.replace(/_/g, "-"), `acct_${org}`]);
      await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rosa Admin','admin')`, [`u_${org}`, org, `admin@${org}.local`, bcrypt.hashSync("loadtest1234", 4)]);
      await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General',false)", [`ff_${org}`, org]);
      tok[org] = await login(`admin@${org}.local`);
    }
    const T = tok[ORG];

    // ── the doors ──────────────────────────────────────────────────────────
    const sources = {};
    for (const provider of ["zeffy", "stripe"]) {
      const s = (await api("POST", "/giving-sources", T, { provider, credentials: PROVIDERS[provider].creds, defaultFundId: `ff_${ORG}` })).body;
      const first = await api("POST", `/giving-sources/${s.id}/import`, T, {});   // its history, empty: what comes next is new money
      if (!first.body.ok) throw new Error(`the first read of ${provider}: ${JSON.stringify(first.body)}`);
      sources[provider] = s.id;
    }
    let n = 0;
    const who = name => ({ name, email: `${name.toLowerCase().replace(/\W+/g, ".")}@race1.test` });
    const person = async (id, name) => { await q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ($1,$2,$3,$4,'system:test','test')`, [id, ORG, name, who(name).email]); return id; };
    const source = (provider, name, cents) => ({ door: provider, gap: `gift-gap:source:${sources[provider]}`, go: () => {
      world[provider].list.push({ id: `${provider}_r${++n}`, ...who(name), cents, on: day, is: "ok" });
      return api("POST", `/giving-sources/${sources[provider]}/sync`, T, {});
    } });
    const donation = (name, cents, { org = ORG, charge = null } = {}) => ({ door: "donation", gap: `gift-gap:stripe:${org}`, go: async () => {
      const id = `pi_race1_${++n}`;
      const payload = JSON.stringify({ id: `evt_${id}`, object: "event", type: "payment_intent.succeeded", account: `acct_${org}`,
        data: { object: { id, object: "payment_intent", receipt_email: who(name).email, amount_received: cents, latest_charge: charge, metadata: { donor_name: name } } } });
      const r = await fetch(BASE + "/stripe/webhook", { method: "POST", body: payload, headers: { "Content-Type": "application/json",
        "stripe-signature": stripeLib.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest" }) } });
      return { status: r.status, body: await r.json() };
    } });
    const form = (id, cents, more = {}) => ({ door: "form", gap: `gift-gap:form:${ORG}`, go: () =>
      api("POST", `/donors/${id}/gifts`, T, { amount: cents / 100, date: day, askIfOnFile: true, idempotencyKey: `race1g-${++n}`, ...more }) });
    const conversation = (id, cents) => ({ door: "conversation", gap: `gift-gap:conversation:${ORG}`, go: () =>
      api("POST", `/donors/${id}/conversations`, T, { touch: "call_reached", line: "They told me about a gift", date: day, gift: { amount: cents / 100 }, nextStep: { skipped: true } }) });
    const key = (await api("POST", "/api-keys", T, { name: "Tool", scopes: ["read:people", "write:people", "read:gifts", "write:gifts"] })).body;
    const tool = (id, cents) => ({ door: "api", gap: `gift-gap:api:${ORG}`, go: async () => {
      const r = await fetch(`${BASE}/api/v1/gifts`, { method: "POST", headers: { "Content-Type": "application/json", "x-api-key": key.key }, body: JSON.stringify({ personId: id, amount: cents / 100, date: day, idempotencyKey: `order-${++n}` }) });
      return { status: r.status, body: await r.json() };
    } });

    // ── what is there afterwards ───────────────────────────────────────────
    const giftsOf = (cents, org = ORG) => q(`SELECT g.id, g.donor_id, d.name, d.total_giving::float AS total, (SELECT COUNT(*)::int FROM fin_transactions f WHERE f.gift_id = g.id AND f.org_id = g.org_id) AS books
        FROM gifts g JOIN donors d ON d.id = g.donor_id WHERE g.org_id=$1 AND ROUND(g.amount*100)=$2 ORDER BY g.created_at, g.id`, [org, cents]);
    const asked = (cents, org = ORG) => q("SELECT id, door, sentence FROM gift_duplicate_questions WHERE org_id=$1 AND amount_cents=$2 AND status='open'", [org, cents]);
    const answer = (id, how) => api("POST", `/giving-sources/duplicates/${id}/${how === "same" ? "same-gift" : "keep-both"}`, T, {});

    // The first door stopped in the gap, the second started; both let go once the second is in the gap too, or is waiting.
    async function together(a, b) {
      const ha = await hold(a.gap), hb = b.gap === a.gap ? ha : await hold(b.gap);
      let ra, rb;
      try {
        const first = a.go();
        const there = await until(async () => (await waiters(q, ha.key)) >= 1);
        const second = b.go();
        await until(async () => (await waiters(q, hb.key)) >= (hb === ha ? 2 : 1), 700);
        await ha.release(); await hb.release();
        [ra, rb] = await Promise.all([first, second]);
        if (!there) throw new Error(`${a.door} never came to its gap: ${JSON.stringify(ra).slice(0, 300)}`);
      } finally { await ha.release(); await hb.release(); }
      return [ra, rb];
    }
    async function pair(cents, a, b, { question = true } = {}) {
      const [ra, rb] = await together(a, b);
      const g = await giftsOf(cents), qs = await asked(cents);
      ok(`§4 ${a.door} and ${b.door} at the same moment: one gift, ${question ? "one question" : "and the second is asked"}, the right total, one line in Finance`,
         g.length === 1 && g[0].total === cents / 100 && g[0].books === 1 && (question ? qs.length === 1 : qs.length === 0 && rb.status === 409 && /already have|already exists/.test(rb.body.sentence)),
         { gifts: g, questions: qs, a: [ra.status, ra.body.error], b: [rb.status, rb.body.error, rb.body.sentence] });
      return { g, qs, ra, rb };
    }

    // ── the pairs ──────────────────────────────────────────────────────────
    const two = await pair(11100, source("zeffy", "Ada Both", 11100), source("stripe", "Ada Both", 11100));
    const f1 = await person("d_race1g_form", "Bo Twice");
    await pair(12200, form(f1, 12200), form(f1, 12200), { question: false });
    const card = await pair(13300, source("stripe", "Cy Card", 13300), donation("Cy Card", 13300));
    await pair(14400, source("zeffy", "Di Page", 14400), donation("Di Page", 14400));
    await pair(15500, donation("Ed First", 15500), source("zeffy", "Ed First", 15500));
    const f2 = await person("d_race1g_tool", "Flo Tool");
    await pair(16600, tool(f2, 16600), source("zeffy", "Flo Tool", 16600));
    const f3 = await person("d_race1g_tool2", "Gus Tool");
    const t2 = await pair(17700, source("stripe", "Gus Tool", 17700), tool(f3, 17700));
    ok("§4 the tool is told it was asked about, not added", t2.rb.status === 202 && t2.rb.body.question === true, t2.rb);
    const f4 = await person("d_race1g_talk", "Hal Talk");
    await pair(18800, form(f4, 18800), conversation(f4, 18800), { question: false });
    const again = await form(f4, 18800, { secondGift: true }).go();
    ok("§4 \"Record it anyway\" still records it: two gifts, each once in Finance", again.status === 201 && (await giftsOf(18800)).map(x => x.books).join() === "1,1", again.body);

    // ── the answers ────────────────────────────────────────────────────────
    const [q1] = two.qs, [q2] = card.qs;
    const same = q1 && await answer(q1.id, "same"), both = q2 && await answer(q2.id, "two");
    ok("§4 \"Same gift\" leaves the one gift", same && same.status === 200 && (await giftsOf(11100)).length === 1, same);
    const g2 = await giftsOf(13300);
    ok("§4 \"Two gifts\" makes two, on one person, each once in Finance", both && both.status === 200 && g2.length === 2 && g2.every(x => x.books === 1 && x.total === 266) && g2[0].donor_id === g2[1].donor_id, { both, g2 });

    // ── a file ─────────────────────────────────────────────────────────────
    // Part way through its save: the file also has a gift for a person whose record another session holds, so it stops there.
    const past = civilPlusDays(-45);
    const stop = await person("d_race1g_stop", "Ivo Stop");
    const other = new Client({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", ssl: false });
    await other.connect();
    try {
      await other.query("BEGIN"); await other.query("SELECT 1 FROM donors WHERE id=$1 FOR UPDATE", [stop]);
      const file = api("POST", "/donors/import-combined", T, { importId: "imp_race1gheld01", linkToExisting: true, donors: [who("Jo File"), who("Ivo Stop")],
        gifts: [{ donorIndex: 0, amount: 199, date: past }, { donorIndex: 1, amount: 5, date: past }] });
      const saving = await until(async () => (await q(`SELECT COUNT(*)::int AS n FROM pg_locks l WHERE NOT l.granted AND l.locktype IN ('transactionid','tuple')
        AND l.pid IN (SELECT pid FROM pg_stat_activity WHERE datname=current_database())`))[0].n > 0);
      world.zeffy.list.push({ id: "zeffy_file", ...who("Jo File"), cents: 19900, on: past, is: "ok" });
      await q("UPDATE giving_sources SET last_synced_at = NOW() - INTERVAL '50 days' WHERE id=$1", [sources.zeffy]);
      const read = api("POST", `/giving-sources/${sources.zeffy}/sync`, T, {});
      let early = null; read.then(r => { early = r; });
      const online = await donation("Kit Online", 19900).go();   // a donation never waits for a file
      await until(() => early, 700);
      const before = early, onlineSaved = (await giftsOf(19900)).some(x => x.name === "Kit Online");
      await other.query("COMMIT");
      const [f, r] = await Promise.all([file, read]);
      const g = (await giftsOf(19900)).filter(x => x.name === "Jo File"), qs = await asked(19900);
      ok("§4 a source read while a file is being saved waits for it: one gift, one question", saving && !before && f.status < 300 && r.body.ok && g.length === 1 && g[0].total === 199 && qs.length === 1, { saving, before, f: f.status, g, qs });
      ok("§4 and a donation in those seconds doesn't wait for the file", online.status === 200 && onlineSaved, online);
    } finally { await other.query("ROLLBACK").catch(() => {}); await other.end(); }

    // A recent gift of a file is written after the file is saved. Its work waits while an import request is under way
    // (and so does what follows every other write here, so nothing waits for that meanwhile).
    const { queueAutoDrain, importAutoSettle } = require("../helpers");
    queueAutoDrain(false); importAutoSettle(false);
    await q("INSERT INTO import_in_flight (id, org_id) VALUES ('iif_race1g', $1)", [ORG]);
    const late = await api("POST", "/donors/import-combined", T, { importId: "imp_race1grecent", linkToExisting: true, donors: [who("Lu Recent")], gifts: [{ donorIndex: 0, amount: 211, date: day }] });
    await source("zeffy", "Lu Recent", 21100).go();
    await q("DELETE FROM import_in_flight WHERE org_id=$1", [ORG]);
    queueAutoDrain(true); importAutoSettle(true);
    await drainQueue(q, { orgId: ORG });
    const gl = await giftsOf(21100), ql = await asked(21100);
    const said = (await api("GET", "/imports/imp_race1grecent/progress", T)).body;
    ok("§4 a source brought in a file's recent gift before the file's own turn: one gift, one question",
       late.status < 300 && gl.length === 1 && gl[0].total === 211 && ql.length === 1 && ql[0].door === "file" && /Steward asks before adding it/.test(JSON.stringify(said.errors)), { late: late.status, gl, ql, said });
    const bothToo = ql[0] && await answer(ql[0].id, "two");
    ok("§4 and \"Two gifts\" brings the file's in too", bothToo && bothToo.status === 200 && (await giftsOf(21100)).length === 2, bothToo);

    // Stopped after the question and before its work row goes, the job meets the same work again: it has been asked.
    {
      const pg = sql => { let i = 0; return sql.replace(/\?/g, () => `$${++i}`); };
      const db = { query: (sql, p = []) => q(pg(sql), p), run: (sql, p = []) => q(pg(sql), p) };
      const p = await person("d_race1g_again", "Pia Again"); await form(p, 24400).go();
      const work = { orgId: ORG, importId: "imp_race1gagain1", gift: { _workId: "irw_race1g", donorId: p, amount: 244, date: day }, since: "2000-01-01", day, who: { id: "system:import", name: "Import" } };
      const { askAgain } = require("../../server/connections/sameGiftFile");
      const said1 = await askAgain(db, work), said2 = await askAgain(db, work);
      ok("§4 the same work met twice asks once", !!said1 && said1 === said2 && (await asked(24400)).length === 1, { said1, said2 });
    }
    // The gift-only file door looks before it saves: a gift that lands in between is still asked about.
    {
      const p = await person("d_race1g_hist", "Quin History"), h = await hold(`gift-gap:history:${ORG}`);
      const file = api("POST", "/gifts/import-history", T, { importId: "imp_race1ghist01", gifts: [{ donorId: p, amount: 255, date: day, type: "cash" }] });
      const looked = await until(async () => (await waiters(q, h.key)) >= 1);
      await donation("Quin History", 25500).go();
      await h.release(); const r = await file; await drainQueue(q, { orgId: ORG });
      const g = await giftsOf(25500), qs = await asked(25500);
      ok("§4 a donation between the gift file's look and its save: one gift, one question", looked && r.status === 200 && g.length === 1 && qs.length === 1, { looked, r: r.status, g, qs });
    }

    // ── nobody waits who needn't ───────────────────────────────────────────
    // The gate opens when the gift's row is in. The first Save is stopped after that, at the person's totals.
    {
      const a = await person("d_race1g_slow", "Rae Slow"), b = await person("d_race1g_next", "Sol Next"), c = new Client({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", ssl: false });
      await c.connect();
      try {
        await c.query("BEGIN"); await c.query("SELECT 1 FROM donors WHERE id=$1 FOR NO KEY UPDATE", [a]);
        const first = form(a, 26600).go();
        const isIn = await until(async () => (await giftsOf(26600)).length === 1);
        const t = performance.now(), next = await form(b, 26600).go(), took = performance.now() - t;
        const twin = await form(a, 26600).go();
        await c.query("COMMIT"); const r = await first;
        ok("§4 the next gift of that amount waits for the row, not for the totals and the books", isIn && next.status === 201 && took < 2500 && twin.status === 409 && r.status === 201, { isIn, took, next: next.status, twin: twin.status });
      } finally { await c.query("ROLLBACK").catch(() => {}); await c.end(); }
    }
    const crowd = await Promise.all(Array.from({ length: 20 }, (_, i) => donation(`Crowd ${"ABCDEFGHIJKLMNOPQRST"[i]}`, 2500).go()));
    ok("§4 twenty donors giving the same $25 at once: twenty gifts, no question", crowd.every(r => r.status === 200) && (await giftsOf(2500)).length === 20 && !(await asked(2500)).length, (await giftsOf(2500)).length);
    {
      const h = await hold(`gift-gap:stripe:${ORG}`);
      const mine = donation("Mo Here", 22200).go();
      await until(async () => (await waiters(q, h.key)) >= 1);
      const t = performance.now(); await donation("Mo There", 22200, { org: OTHER }).go(); const took = performance.now() - t;
      const there = await giftsOf(22200, OTHER), here = await giftsOf(22200);
      await h.release(); await mine;
      ok("§4 the same amount in another organization never waits", there.length === 1 && here.length === 0 && took < 4000, { took, there, here });
    }
    {
      let answerIt; slow = new Promise(r => { answerIt = r; });
      const reading = donation("Nat Slow", 23300, { charge: "ch_race1" }).go();   // Stripe hasn't answered about its fee
      await until(() => false, 250);
      const f5 = await person("d_race1g_quick", "Ola Quick");
      const t = performance.now(), quick = await form(f5, 23300).go(), took = performance.now() - t;
      answerIt(); slow = null; await reading;
      ok("§4 nobody waits while Steward reads from Stripe", quick.status === 201 && took < 4000 && (await giftsOf(23300)).length === 2, { took, quick: quick.status });
    }

    await drainQueue(q, { orgId: ORG });
    await assertSurfacesAgree(ORG, { token: T, label: "after every pair" }).then(() => ok("§4 every screen agrees on the money", true), e => ok("§4 every screen agrees on the money", false, e.message));
  } finally { providers.close(); stripeMock.close(); }
};
