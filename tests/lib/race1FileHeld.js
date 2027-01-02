// tests/lib/race1FileHeld.js · FIX-233, run by tests/race1-concurrency.test.js §6. A FILE BEING IMPORTED HOLDS UP NOBODY ELSE'S GIFTS.
//
// A sheet import writes the whole file in one transaction. Whatever row it writes that others also write, they wait for until
// the file is in. The one such row was the organization's waiting "refresh the stored reports" job, asked for as each batch of
// gifts was relayed (server/shared/outbox.js). It is asked for after the commit now (server/db/query.js afterCommit).
//
//   a  a file is stopped with its first batch of gifts written and nothing committed. Meanwhile, for people not in it: a gift is
//      typed, one edited, one refunded, one comes from Stripe, and another organization types one. All are saved whole, nobody
//      waits on the import's connection, and the background work that follows them runs. Then the file goes in, whole.
//   b  a file that fails on its second batch leaves nothing: no gift, no refresh asked for, an unfinished online gift still open
//   c  afterCommit and the outbox themselves: told once an organization, after the commit, when others can see the rows and the
//      connection is back; never when it is rolled back; an error there never reaches the caller; with no transaction, at once
//
// HOW IT GOES RED (each tried, docs/history/FIX-233.md): the listeners told inside the transaction again (a, c); afterCommit
// run before the COMMIT, or for a transaction that was rolled back, or its error thrown on (c).
"use strict";
const bcrypt = require("bcryptjs");
const { hold, waiters, until } = require("./raceHold");
const { drainQueue } = require("./drainQueue");
const { assertSurfacesAgree } = require("./surfacesAgree");
const { testNow } = require("../clock");
const stripeLib = require("stripe")("sk_test_dummy");

const ORG = "org_race1w", OTHER = "org_race1x", ORGS = [ORG, OTHER];
const STOP_AT = 611, REFUSE_AT = 613;   // the amounts, in the second batch, at which the file is stopped and refused
const REFRESH = "storedReportsRefresh";

module.exports = async function fileHeld({ ok, q, login, BASE, civilToday }) {
  const day = civilToday(), tok = {};
  const call = async (method, at, token, body, headers = {}) => {   // helpers' api() waits for the queue after each write, which would hide who waits
    const r = await fetch(BASE + at, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const clean = async () => {
    const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
    for (let pass = 0; pass < 6; pass++) {
      for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id = ANY($1)`, [ORGS]).catch(() => {});
      if (await q("DELETE FROM orgs WHERE id = ANY($1)", [ORGS]).then(() => true).catch(() => false)) break;
    }
  };
  const noTrigger = async () => { await q("DROP TRIGGER IF EXISTS race1_file ON gifts"); await q("DROP FUNCTION IF EXISTS race1_file()"); };
  let held = null;
  try {
    await noTrigger(); await clean();
    for (const org of ORGS) {
      await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,stripe_account_id) VALUES ($1,'File Held Test',$2,1,'active','team','America/New_York',$3)`, [org, org.replace(/_/g, "-"), `acct_${org}`]);
      await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Fay Admin','admin')`, [`u_${org}`, org, `admin@${org}.local`, bcrypt.hashSync("loadtest1234", 4)]);
      for (const [i, name] of ["Ann Typed", "Bea Edited", "Cal Refunded", "Dot Online"].entries()) await q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ($1,$2,$3,$4,'system:test','test')`, [`d_${org}_${i}`, org, name, `held${i}@${org}.test`]);
      tok[org] = await login(`admin@${org}.local`);
      await call("POST", "/onboarding/complete", tok[org], {});   // its accounts and its fund
    }
    const T = tok[ORG];
    const type = (org, i, amount, key) => call("POST", `/donors/d_${org}_${i}/gifts`, tok[org], { amount, date: day, type: "cash", paymentMethod: "Check", askIfOnFile: true, idempotencyKey: `race1w-${key}` });
    const idOf = r => (r.body.gift || r.body).id;
    const edited = idOf(await type(ORG, 1, 30, "edit")), refunded = idOf(await type(ORG, 2, 50, "refund"));
    const online = () => {
      const payload = JSON.stringify({ id: "evt_race1w", object: "event", type: "payment_intent.succeeded", account: `acct_${ORG}`, created: Math.floor(testNow() / 1000),
        data: { object: { id: "pi_race1w", object: "payment_intent", receipt_email: `held3@${ORG}.test`, amount_received: 3300, latest_charge: null, metadata: { donor_name: "Dot Online" } } } });
      return call("POST", "/stripe/webhook", null, payload, { "stripe-signature": stripeLib.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest" }) });
    };
    // Two people in the files left an online gift unfinished; a file that brings their gift finishes it.
    const start = (id, email) => q("INSERT INTO gift_starts (id,org_id,form_name,form_path,amount,email,started_at,created_by,created_by_name) VALUES ($1,$2,'Give','/give/race1w',25,$3,'2024-01-02','system:test','test')", [id, ORG, email]);
    await start("gs_race1w_in", "filo0.in@race1w.test"); await start("gs_race1w_no", "filo0.no@race1w.test");
    const startOf = async id => (await q("SELECT closed_reason FROM gift_starts WHERE id=$1", [id]))[0].closed_reason;

    // 150 gifts, two batches. The second one stops, or is refused, at its own amount.
    await q(`CREATE FUNCTION race1_file() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.amount = ${REFUSE_AT} THEN RAISE EXCEPTION 'refused for the test'; END IF;
      PERFORM pg_advisory_xact_lock(hashtext('test-hold:race1-file')); RETURN NEW; END $$`);
    await q(`CREATE TRIGGER race1_file BEFORE INSERT ON gifts FOR EACH ROW WHEN (NEW.org_id = '${ORG}' AND NEW.amount IN (${STOP_AT}, ${REFUSE_AT})) EXECUTE FUNCTION race1_file()`);
    const file = (tag, last) => call("POST", "/sheet-import/commit", T, { fileName: `${tag}.csv`, answers: {}, useModel: false, sheets: [{ name: "Sheet1", grid: [["Name", "Email", "Amount", "Date"],
      ...Array.from({ length: 150 }, (_, i) => [`Filo${tag} Lee${i}`, `filo${i}.${tag}@race1w.test`, String(i === 149 ? last : 20 + i), "2024-03-05"])] }] });
    const refreshes = async () => (await q("SELECT id FROM job_queue WHERE org_id=$1 AND name=$2", [ORG, REFRESH])).map(r => r.id);
    const quiet = async () => { await drainQueue(q); await until(async () => !(await q("SELECT 1 FROM job_queue WHERE org_id = ANY($1) AND name=$2 AND status IN ('waiting','running') LIMIT 1", [ORGS, REFRESH])).length, 20000); };
    const books = id => q(`SELECT g.id, g.amount::float AS amount, d.total_giving::float AS total, (SELECT COUNT(*)::int FROM fin_transactions t WHERE t.gift_id=g.id) AS lines,
        (SELECT SUM(t.amount)::float FROM fin_transactions t WHERE t.gift_id=g.id) AS booked, (SELECT COUNT(*)::int FROM interactions i WHERE i.gift_id=g.id) AS timeline
      FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.donor_id=$1 ORDER BY g.amount DESC`, [id]);
    await quiet();

    // ── a ──
    held = await hold("race1-file");
    let fileOver = false;
    const saving = file("in", STOP_AT).finally(() => { fileOver = true; });
    const stopped = await until(async () => fileOver || (await waiters(q, held.key)) === 1, 60000) && !fileOver;
    if (!stopped) throw new Error(`§6a the file never came to its second batch: ${JSON.stringify(await saving).slice(0, 600)}`);
    const [{ pid }] = await q("SELECT pid FROM pg_locks WHERE locktype='advisory' AND NOT granted AND objsubid=1 AND objid::text::bigint = (hashtext($1)::bigint & 4294967295) AND database=(SELECT oid FROM pg_database WHERE datname=current_database())", [held.key]);
    const waited = new Set();
    let looking = true;
    const look = (async () => { while (looking) { for (const r of await q("SELECT left(regexp_replace(query, '\\s+', ' ', 'g'), 90) AS sql FROM pg_stat_activity WHERE datname=current_database() AND $1 = ANY(pg_blocking_pids(pid))", [pid])) waited.add(r.sql); await new Promise(r => setTimeout(r, 25)); } })();
    let rs, followed, during, stillHeld;
    try {
      rs = await Promise.all([type(ORG, 0, 41, "typed"), call("PUT", `/gifts/${edited}`, T, { amount: 33 }), call("POST", `/gifts/${refunded}/refund`, T, { amount: "5", date: day, reason: "asked" }), online(), type(OTHER, 0, 44, "other")]);
      followed = await drainQueue(q, { timeout: 20000 });
      during = { typed: await books(`d_${ORG}_0`), edited: await books(`d_${ORG}_1`), refunded: await books(`d_${ORG}_2`), online: await books(`d_${ORG}_3`), other: await books(`d_${OTHER}_0`), start: await startOf("gs_race1w_in") };
      stillHeld = !fileOver;
    } finally { looking = false; await look; }
    const [{ letGo }] = await q("SELECT clock_timestamp()::text AS \"letGo\"");
    await held.release();
    const one = (rows, amount) => rows.length === 1 && rows[0].amount === amount && rows[0].total === amount && rows[0].lines === 1 && rows[0].booked === amount && rows[0].timeline === 1;
    ok("§6a while a file is still being written, nobody else waits for it", stillHeld && waited.size === 0, { stillHeld, waited: [...waited] });
    ok("§6a a gift typed, edited, refunded, given online, and one in another organization are all answered as saved", rs.every((r, i) => r.status === [201, 200, 201, 200, 201][i]), rs.map(r => [r.status, r.status >= 400 ? r.body : ""]));
    ok("§6a and each is whole before the file is in: the gift, its line in the books, its line on the timeline, the person's total",
      one(during.typed, 41) && one(during.edited, 33) && one(during.online, 33) && one(during.other, 44)
        && during.refunded.length === 2 && during.refunded.every(g => g.total === 45 && g.lines === 1) && during.refunded.map(g => g.booked).join() === "50,-5", during);
    ok("§6a and the background work that follows them runs, in both organizations", followed.drained === true, followed);
    const filed = await saving;
    await quiet();
    const [inFile] = await q("SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE relayed)::int AS relayed FROM (SELECT EXISTS (SELECT 1 FROM events_outbox e WHERE e.org_id=g.org_id AND e.payload->>'giftId'=g.id AND e.relayed_at IS NOT NULL) AS relayed FROM gifts g WHERE g.org_id=$1 AND g.import_id IS NOT NULL) x", [ORG]);
    const [after] = await q(`SELECT COUNT(*)::int AS n FROM job_queue WHERE org_id=$1 AND name=$2 AND status='done' AND created_at > $3::timestamptz`, [ORG, REFRESH, letGo]);
    ok("§6a let go, the whole file is in, each gift with what follows it", filed.status === 201 && inFile.n === 150 && inFile.relayed === 150, { filed: filed.status, inFile });
    ok("§6a and only then are the stored reports refreshed and the online gift one of them had started finished", after.n >= 1 && during.start === null && (await startOf("gs_race1w_in")) === "gave", { after, during: during.start, now: await startOf("gs_race1w_in") });

    // ── b ──
    const were = await refreshes(), had = (await q("SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1", [ORG]))[0].n;
    const no = await file("no", REFUSE_AT);
    await drainQueue(q);
    ok("§6b a file that fails is taken back whole: no gift, nothing asked for, the online gift still unfinished", no.status === 500 && /Nothing was written/.test(no.body.message)
        && (await q("SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1", [ORG]))[0].n === had && (await refreshes()).every(id => were.includes(id)) && (await startOf("gs_race1w_no")) === null,
      { no, had, now: await refreshes(), were });
    await assertSurfacesAgree(ORG, { token: T, label: "after a file and the gifts beside it" }).then(() => ok("§6 every screen agrees on the money", true), e => ok("§6 every screen agrees on the money", false, e.message));

    // ── c: this process's own copy of the code, with a listener of its own ──
    const Q = require("../../server/db/query"), OUT = require("../../server/shared/outbox");
    const told = [], T1 = "race1.told";
    let boom = false;
    OUT.onRelayed([T1], async org => { told.push({ org, inside: Q.inAmbientTransaction(), seen: (await Q.queryOutside("SELECT COUNT(*)::int AS n FROM events_outbox WHERE org_id=? AND type=?", [org, T1]))[0].n }); if (boom) throw new Error("race1: a listener failed (expected in this log)"); });
    const event = async org => OUT.relay([await OUT.write(org, T1, {})]);
    let before = null;
    await Q.withAmbientTransaction(async () => { await event(ORG); await event(ORG); await event(OTHER); before = told.length; });
    ok("§6c inside a transaction the listeners are told after it commits, once an organization, when everybody can see its rows",
      before === 0 && told.length === 2 && told.every(t => !t.inside) && told.find(t => t.org === ORG).seen === 2 && told.find(t => t.org === OTHER).seen === 1, { before, told });
    told.length = 0;
    const back = await Q.withAmbientTransaction(async () => { await event(ORG); throw new Error("taken back"); }).catch(e => e.message);
    ok("§6c and never when it is rolled back", back === "taken back" && told.length === 0, { back, told });
    await event(ORG);
    ok("§6c with no transaction they are told at once", told.length === 1, told);
    boom = true;
    const kept = await Q.withAmbientTransaction(async () => { await event(OTHER); return "in"; }).catch(e => e);
    const ran = [];
    const sync = await Q.withAmbientTransaction(async () => { Q.afterCommit("race1:a", () => { throw new Error("race1: thrown at once (expected in this log)"); }); Q.afterCommit("race1:b", () => { ran.push("b"); }); return "in"; }).catch(e => e);
    ok("§6c an error afterwards never undoes or fails what is saved, and the next one still runs", kept === "in" && sync === "in" && ran.length === 1, { kept: String(kept), sync: String(sync), ran });
    const order = [];
    await Q.withAmbientTransaction(async () => {
      Q.afterCommit("race1:outer", () => { order.push("outer"); });
      await Q.withAmbientTransaction(async () => { Q.afterCommit("race1:inner", () => { order.push(Q.inAmbientTransaction() ? "inner, inside" : "inner"); }); });
      order.push("outer still open");
    });
    ok("§6c a transaction inside another waits for the outer one, so neither keeps a row the other needs", order.join() === "outer still open,outer,inner", order);
    await Q.withPinnedClient(async () => { Q.afterCommit("race1:pin", () => { order.push("pinned"); }); order.push("after"); });
    ok("§6c on a kept connection with no transaction it runs at once", order.slice(3).join() === "pinned,after", order);
    // FIX-192: a job's few writes on the connection it keeps. Told after that commit too, by work that uses the same connection.
    boom = false; told.length = 0;
    const steps = { said: null, failed: null };
    await Q.withPinnedClient(async () => {
      steps.said = await Q.inOneStep(async () => { await event(ORG); Q.afterCommit("race1:step", async () => { steps.after = (await Q.query("SELECT 1 AS one"))[0].one; }); steps.early = told.length; return "in"; }).catch(e => e.message);
      steps.told = told.map(t => t.inside);
      steps.failed = await Q.inOneStep(async () => { await event(ORG); throw new Error("taken back"); }).catch(e => e.message);
    });
    ok("§6c in a step on a kept connection it runs once, after that step's commit, and not when the step fails",
      steps.said === "in" && steps.early === 0 && steps.after === 1 && JSON.stringify(steps.told) === "[false]" && steps.failed === "taken back" && told.length === 1, { steps, told });
  } finally {
    if (held) await held.release();
    await noTrigger(); await clean();
  }
};
