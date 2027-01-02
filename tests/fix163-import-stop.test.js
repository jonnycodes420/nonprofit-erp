// FIX-163 · A GIFT FROM A FILE IS ADDED ONCE, EVEN IF STEWARD RESTARTS PARTWAY.
//
// An import's gifts from the last 30 days are written by a job after the file is saved (server/imports/recentGifts.js). A deploy
// or a crash in the middle wrote some of them twice, and lost the soft credits, tributes and matches of every one saved so far.
// "Two gifts" had the same gap: stopped before the question was marked answered, a second press made a third gift.
//
// A web process that is never stopped, and a worker that is, on this suite's own database (another server on it would do the
// worker's work). Each stopped import is compared with the same file brought in by a worker nobody stopped:
//   §1 no gift IDs: the worker dies as it writes gifts, twice over. Two equal gifts of one person on one day stay two
//   §2 the same with gift IDs
//   §3 stopped between two batches of 50 gifts, then undone
//   §4 stopped with the gifts in and none of what their rows said; with all of it in and no row cleared; and with 50 cleared
//   §5 one row's credit can't be written: the others are, and it is listed
//   §6 a match whose pledge was made and not yet put on its gift
//   §7 "Two gifts" pressed again after a stop, for a file with and without gift IDs and for the spreadsheet reader
//   §8 no stop: a company's check more than a batch below the gift it matches pays the match
//   §9 no stop: somebody credited in the first part of a long file, on a row of her own in the second, comes in whole
//   §10 a gift deleted between the stop and the restart stays deleted
//   §11 stopped inside a match, with its pledge saved and its installment not
//   §13 a file's older gifts, whose credits are written after the file is saved: stopped before any, and with 50 of 61 written
//   §12 a gift that was in and not finished: its pledge payment, membership renewal, donor role, timeline line and audit row
//   §14 to §19 FIX-237: a spreadsheet whose server stopped as it was saved, before, or during its last steps (lib/fix237Checks.js)
//   §20 to §26 FIX-237: the same for a workbook, a notes file and an older gift file (lib/fix237bChecks.js)
//
// Proven able to fail (2026-12-28): on main 20 of 41 are red, in every section from §1 to §8 and §10. What the rows said written
// after each batch, as this build first did: §3, §4, §8, §9. Planted: the key taken out, §1, §3, §4 and §5 (and §0); the work
// rows cleared before what they said is written, §4 and §5. A match's pledge and installment saved apart: §11, both. A stopped gift
// left as it is: 6 of §12. One that was finished looked at again: the last of §12. What an older gift's row said not finished by the job, or cleared before
// it is written: §13. The second press not finishing the gift: §7, once for each kind of file. Who was merged not looked up: §13.
"use strict";
const { spawn } = require("child_process");
const path = require("path");
const net = require("net");
const { Client, Pool } = require("pg");
const bcrypt = require("bcryptjs");

const ROOT = path.join(__dirname, "..");
const DB = `steward_f163_${Math.random().toString(36).slice(2, 8)}`;
const ADMIN_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
const URL_ = ADMIN_URL.replace(/\/[^/?]+(\?|$)/, `/${DB}$1`);
const PORTS = new Set();   // a port is handed out once: two servers on one, and the import reached the one not told to stop (1227, 2027-01-02)
const freePort = async () => {
  for (;;) {
    const p = await new Promise(res => { const s = net.createServer(); s.listen(0, () => { const n = s.address().port; s.close(() => res(n)); }); });
    if (!PORTS.has(p)) { PORTS.add(p); return p; }
  }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const admin = async sql => { const c = new Client({ connectionString: ADMIN_URL, ssl: false }); await c.connect(); try { return await c.query(sql); } finally { await c.end(); } };
const kids = [];

async function boot(role, port, extra = {}) {
  const dead = await freePort();
  const child = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env,
    DATABASE_URL: URL_, PORT: String(port), STEWARD_PROCESS: role, TEST_MODE: "1", DISABLE_RATE_LIMIT: "1", DISABLE_BACKGROUND_TICKS: "1",
    JOB_POLL_MS: "50", JOB_BACKOFF_MS: "50", JOB_STALE_MS: "1000", OUTBOX_STALE_MS: "500", OUTBOX_SWEEP_MS: "250", IMPORT_BATCH_PAUSE_MS: "0", SCORE_DEBOUNCE_MS: "300", SCORE_IMPORT_DEBOUNCE_MS: "300",
    JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", STEWARD_CREDENTIAL_KEY: process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: `http://localhost:${dead}`,
    STRIPE_API_BASE: `http://localhost:${dead}`, STRIPE_BILLING_API_BASE: `http://localhost:${dead}`, SENTRY_DSN: "", ...extra } });
  let log = "";
  child.stdout.on("data", d => { log += d; }); child.stderr.on("data", d => { log += d; });
  const p = { child, base: `http://localhost:${port}`, log: () => log, exited: new Promise(r => child.once("exit", code => r(code))) };
  kids.push(p);
  for (let i = 0; i < 480; i++) {
    // Somebody else on the machine took the port first: it is their server that answers, so this one starts again on another.
    if (/\[port\] not ours/.test(log)) { await kill(p); return boot(role, await freePort(), extra); }
    if ((!extra.KILL_AT_COMMIT || /running on port/.test(log)) && (await fetch(`${p.base}/ready`).catch(() => null))?.status === 200) return p;
    if (child.exitCode !== null) return p;   // the one told to die may be gone already
    await sleep(250);
  }
  throw new Error(`${role} did not start: ${log.slice(-1500)}`);
}
async function kill(p) { if (p.child.exitCode === null && !p.child.signalCode) p.child.kill("SIGKILL"); await p.exited; }

(async () => {
  await admin(`CREATE DATABASE ${DB}`);
  const webPort = await freePort();
  Object.assign(process.env, { DATABASE_URL: URL_, BASE: `http://localhost:${webPort}` });   // read by helpers and the holds as they load
  const H = require("./helpers"), { ok, summary, api, login } = H;
  const { testNow, dayOffset } = require("./clock");
  const { hold, until } = require("./lib/raceHold");
  const { holdImport } = require("./lib/importHold");
  const { undoAndWait } = require("./lib/undoWait");
  const { assertSurfacesAgree } = require("./lib/surfacesAgree");
  const db = new Pool({ connectionString: URL_, ssl: false, max: 4 });
  db.on("error", () => {});
  const q = async (sql, params) => (await db.query(sql, params)).rows, one = async (sql, params) => (await q(sql, params))[0];
  H.queueAutoDrain(false); H.importAutoSettle(false);
  const back = n => dayOffset(-n, testNow(), "UTC");
  const worker = async extra => boot("worker", await freePort(), extra);
  // Postgres finishes a save the dead worker's other lanes had sent. Counted before that, a gift is in that nobody saw, and the
  // next worker has nothing left to die on.
  const lastSaves = () => until(async () => (await one("SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND state<>'idle'")).n === 0, 10000, 25);
  const dying = async () => { const w = await worker({ JOBS_TEST_CRASH_AFTER_OUTBOX: "1" }); const code = await Promise.race([w.exited, sleep(60000).then(() => "still running")]); await kill(w); await lastSaves(); return code; };

  let n = 0;
  async function org() {
    const me = ++n, id = `org_f163_${me}`, em = `admin@f163-${me}.example`;
    await q("INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,$1,$2,1,'active','team','UTC')", [id, id.replace(/_/g, "-")]);
    await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rosa Admin','admin')", [`u_${id}`, id, em, bcrypt.hashSync("loadtest1234", 4)]);
    return { id, tok: await login(em), mail: k => `${k}@f163-${me}.example` };
  }
  // `count` people with a gift from this week each, and one of them the same gift again: every row says who else to credit, some
  // whose memory it is in and who to tell, some which company matches it, and each has an answer to a question of her own.
  let runs = 0;
  async function bring(o, count, ids) {
    const run = `imp_f163${++runs}${testNow().toString(36)}abcdef`;
    const donors = Array.from({ length: count }, (_, i) => ({ name: `Person ${i}`, email: o.mail(`p${i}`) }));
    const gift = (i, k = "") => ({ donorIndex: i, amount: 100 + i / 100, date: back(3), softCredit: { name: "Sol Spouse" },
      ...(i % 3 ? {} : { tribute: { type: "in memory of", name: `Grandma ${i}`, notifyName: "The family" } }), ...(i % 4 ? {} : { matchEmployer: "Acme Works" }),
      ...(ids ? { externalId: `F163-${i}${k}` } : {}) });
    const gifts = [...donors.map((_, i) => gift(i)), gift(1, "b")];
    const f = await api("POST", "/donors/import-combined", o.tok, { importId: run, linkToExisting: true, donors, gifts });
    if (f.status !== 200 || f.body.recentQueued !== gifts.length) throw new Error(`import: ${f.status} ${f.text.slice(0, 300)}`);
    await q("UPDATE import_recent_work SET gift = gift || jsonb_build_object('customFields', jsonb_build_object('cf_color', 'Blue')) WHERE import_id=$1", [run]);
    return { run, gifts: gifts.length, cents: gifts.reduce((t, g) => t + Math.round(g.amount * 100), 0) };
  }
  const finished = run => until(async () => (await one("SELECT finished_at FROM import_recent_jobs WHERE import_id=$1", [run]))?.finished_at, 90000, 50);
  const settle = async o => { await H.drainQueue({ orgId: o.id, scores: true }); };
  // Everything an import is meant to leave behind.
  const facts = o => one(`SELECT COUNT(*)::int AS gifts, ROUND(SUM(amount)*100)::int AS cents, COUNT(DISTINCT external_id)::int AS ids,
      COUNT(*) FILTER (WHERE tribute_name IS NOT NULL)::int AS tributes, COUNT(*) FILTER (WHERE match_pledge_id IS NOT NULL)::int AS matched,
      COUNT(*) FILTER (WHERE custom_fields->>'cf_color' = 'Blue')::int AS answers,
      (SELECT COUNT(*) FROM gift_soft_credits WHERE org_id=$1)::int AS credits, (SELECT COUNT(DISTINCT gift_id) FROM gift_soft_credits WHERE org_id=$1)::int AS credited,
      (SELECT COUNT(*) FROM tribute_notices WHERE org_id=$1)::int AS notices, (SELECT COUNT(*) FROM pledges WHERE org_id=$1 AND matches_gift_id IS NOT NULL)::int AS matches,
      (SELECT COUNT(*) FROM donors WHERE org_id=$1 AND deleted_at IS NULL)::int AS people, (SELECT ROUND(SUM(total_giving)*100) FROM donors WHERE org_id=$1)::int AS lifetime,
      (SELECT SUM(gift_count) FROM donors WHERE org_id=$1)::int AS counted, (SELECT COUNT(*) FROM import_recent_work WHERE org_id=$1)::int AS waiting,
      (SELECT status || ' ' || done || '/' || total || ' ' || jsonb_array_length(errors) || ' errors' FROM import_recent_jobs WHERE org_id=$1) AS job
    FROM gifts WHERE org_id=$1`, [o.id]);
  const same = (what, got, want) => ok(what, JSON.stringify(got) === JSON.stringify(want), { got, want });

  // A gift's work row put back, as a stop before it was cleared leaves it, and the job with it.
  async function again(o, f, g, said) {
    await q("INSERT INTO import_recent_work (id,org_id,import_id,seq,gift) VALUES ($1,$2,$3,1,$4)", [String(g.idempotency_key || "import-work:none").slice(12), o.id, f.run,
      JSON.stringify({ donorId: g.donor_id, amount: g.amount, date: g.date, type: "cash", ...said })]);
    await q("UPDATE import_recent_jobs SET status='running', finished_at=NULL, done=done-1 WHERE import_id=$1", [f.run]);
    await q(`INSERT INTO job_queue (id,name,org_id,key,payload,status,priority,run_after,created_by,created_by_name) VALUES ($1,'importRecent',$2,$3,$4,'waiting',5,NOW(),'system:test','fix163')`,
      [`job_${f.run}`, o.id, `importRecent:${f.run}`, JSON.stringify({ orgId: o.id, runId: f.run })]);
  }

  try {
    const web = await boot("web", webPort);
    const tools = { ok, same, q, one, org, boot, kill, freePort, until, settle, api, login, back, undoAndWait, assertSurfacesAgree,
      said: re => kids.flatMap(k => k.log().split("\n").filter(l => re.test(l) && /fail|error|not written/i.test(l))).slice(-20).map(l => l.slice(0, 300)) };
    if (process.env.FIX237 !== "2") await require("./lib/fix237Checks").fix237Checks(tools);
    if (process.env.FIX237 === "1") throw null;   // only this part
    await require("./lib/fix237bChecks").fix237bChecks(tools);
    if (process.env.FIX237 === "2") throw null;

    // What the two files leave when nothing stops them.
    let w = await worker();
    const whole = {}; let big = null;
    for (const [key, count, ids] of [["plain", 20, false], ["ids", 20, true], ["big", 60, false]]) {
      const o = await org(), f = await bring(o, count, ids);
      await finished(f.run); await settle(o);
      whole[key] = await facts(o); if (key === "big") big = [o, f];
      ok(`§0 ${key}: a worker nobody stops brings in the whole file`, whole[key].gifts === f.gifts && whole[key].cents === f.cents && whole[key].lifetime === f.cents && whole[key].credits === f.gifts
        && whole[key].answers === f.gifts && whole[key].matches === whole[key].matched && whole[key].matches === Math.ceil(count / 4) && whole[key].job === `done ${f.gifts}/${f.gifts} 0 errors`, whole[key]);
    }
    await kill(w);

    // ── §1, §2 · the worker dies straight after a gift's INSERT, twice ─────
    for (const [s, key, ids] of [["§1 no gift IDs", "plain", false], ["§2 with gift IDs", "ids", true]]) {
      const o = await org(), f = await bring(o, 20, ids);
      const codes = [await dying(), await dying()], mid = await facts(o);
      ok(`${s}: it died twice with gifts written and work left`, codes.join() === "86,86" && mid.gifts > 0 && mid.waiting > 0, { codes, mid });
      w = await worker(); ok(`${s}: the work finishes after the restart`, await finished(f.run)); await settle(o);
      same(`${s}: every gift once, with everything its row said, as if nobody had stopped it`, await facts(o), whole[key]);
      ok(`${s}: two equal gifts of one person on one day are still two`, (await one("SELECT COUNT(*)::int AS n FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND d.name='Person 1'", [o.id])).n === 2);
      const r = await assertSurfacesAgree(o.id, { token: o.tok, q, soft: true, label: s });
      ok(`${s}: every screen agrees on the money`, r.ok, r.diffs.slice(0, 4));
      await kill(w);
    }

    // ── §3 · between two batches ───────────────────────────────────────────
    {
      const o = await org(), f = await bring(o, 60, false), h = await holdImport(f.run);
      w = await worker();
      await until(async () => (await one("SELECT done FROM import_recent_jobs WHERE import_id=$1", [f.run])).done >= 50, 60000, 25);
      await kill(w); await h.release();
      const mid = await facts(o);
      ok("§3 it stopped after the first 50, which are counted, and no row is cleared before the last gift is in", mid.gifts === 50 && mid.credits === 0 && mid.waiting === 61 && mid.job === "running 50/61 0 errors", mid);
      w = await worker(); await finished(f.run); await settle(o);
      same("§3 the rest come in after the restart, and nothing twice", await facts(o), whole.big);
      const undone = async (x, fx) => {
        await api("POST", "/imports", x.tok, { id: fx.run, name: "this week.csv", sourceFilename: "this week.csv", shape: "transaction", rowsIn: fx.gifts, giftsCreated: fx.gifts, donorsCreated: 60 });
        const u = await undoAndWait(H.BASE, x.tok, fx.run); await settle(x);
        return { status: u.status, ...await facts(x) };
      };
      const left = await undone(o, f);
      ok("§3 Undo still takes every gift and credit", left.status === 200 && left.gifts === 0 && left.credits === 0 && left.waiting === 0 && left.lifetime === 0, left);
      same("§3 …and leaves what undoing the import nobody stopped leaves", left, await undone(...big));
      await kill(w);
    }

    // ── §4 · before and after what the rows said is written ────────────────
    for (const [at, what] of [["import-facts", "with the gifts in and nothing their rows said"], ["import-rows", "with all of it in and the rows not cleared"]]) {
      const o = await org(), f = await bring(o, 20, false), h = await hold(`${at}:${f.run}`);
      w = await worker();
      const there = await until(async () => { const x = await facts(o); return x.gifts === f.gifts && (at === "import-facts" || (x.credits === f.gifts && x.matched === whole.plain.matched)); }, 60000, 25);
      await sleep(300);   // held here, it goes no further
      await kill(w); await h.release();
      const mid = await facts(o);
      ok(`§4 it stopped ${what}`, there && mid.gifts === f.gifts && mid.credits === (at === "import-facts" ? 0 : f.gifts) && mid.waiting === f.gifts, { there, mid });
      w = await worker(); await finished(f.run); await settle(o);
      same(`§4 stopped ${what}, it ends as the whole file does`, await facts(o), whole.plain);
      await kill(w);
    }

    // Every gift is in, and what the first 50 rows said is written and cleared.
    {
      const o = await org(), f = await bring(o, 60, false), h = await hold(`import-cleared:${f.run}`);
      w = await worker();
      await until(async () => (await facts(o)).waiting === 11, 60000, 25);
      await kill(w); await h.release();
      const mid = await facts(o);
      ok("§4 it stopped with 50 rows cleared and 11 left", mid.gifts === 61 && mid.credits === 50 && mid.waiting === 11 && mid.job === "running 61/61 0 errors", mid);
      w = await worker(); await finished(f.run); await settle(o);
      same("§4 stopped with 50 rows cleared and 11 left, it ends as the whole file does, each counted once", await facts(o), whole.big);
      await kill(w);
    }

    // ── §5 · one credit can't be written ───────────────────────────────────
    {
      await q(`CREATE FUNCTION f163_refuse() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW.amount = 100.05 THEN RAISE EXCEPTION 'planted: this credit is refused'; END IF; RETURN NEW; END $f$`);
      await q("CREATE TRIGGER f163_refuse BEFORE INSERT ON gift_soft_credits FOR EACH ROW EXECUTE FUNCTION f163_refuse()");
      const o = await org(), f = await bring(o, 20, false);
      w = await worker(); await finished(f.run); await settle(o);
      const p = await api("GET", `/imports/${f.run}/progress`, o.tok), after = await facts(o);
      same("§5 one row's credit fails: only that credit is missing", after, { ...whole.plain, credits: whole.plain.credits - 1, credited: whole.plain.credited - 1, job: whole.plain.job.replace("0 errors", "1 errors") });
      ok("§5 …and it is listed with the import's errors", p.body.errors.length === 1 && /planted/.test(p.body.errors[0].error) && p.body.errors[0].rows === `recent gift ${back(3)}` && p.body.errors[0].saved === true, p.body.errors);
      await q("DROP FUNCTION f163_refuse() CASCADE");

      // ── §6 · a match's pledge was made, and the stop came before it was put on the gift ──
      const o2 = await org(), f2 = await bring(o2, 4, false);
      await finished(f2.run); await settle(o2);
      const was = await facts(o2), g = await one("SELECT id, donor_id, match_employer_id, match_pledge_id, idempotency_key, amount::float AS amount, date FROM gifts WHERE org_id=$1 AND match_pledge_id IS NOT NULL", [o2.id]);
      await q("UPDATE gifts SET match_employer_id=NULL, match_pledge_id=NULL WHERE id=$1", [g.id]);
      await again(o2, f2, g, { customFields: { cf_color: "Blue" }, credit: { softCredit: { name: "Sol Spouse" }, tribute: { type: "in memory of", name: "Grandma 0", notifyName: "The family" }, matchEmployer: "Acme Works" } });
      await until(async () => (await facts(o2)).waiting === 0, 30000); await finished(f2.run); await settle(o2);
      same("§6 the match is put on its gift, and is still one match", await facts(o2), was);
      const g2 = await one("SELECT match_employer_id, match_pledge_id FROM gifts WHERE id=$1", [g.id]);
      ok("§6 …the same company and the same pledge", g2.match_employer_id === g.match_employer_id && g2.match_pledge_id === g.match_pledge_id, { g, g2 });
    }

    // ── §8, §9 · nothing stops, and the file is longer than one batch ───────
    {
      // A company's own check, in the same file as the gift it matches and more than 50 rows after it.
      const o = await org(), run = `imp_f163${++runs}match${testNow().toString(36)}ab`;
      const donors = [{ name: "Ann Giver", email: o.mail("ann") }, { name: "Acme Works", email: o.mail("acme"), kind: "organisation" }, ...Array.from({ length: 60 }, (_, i) => ({ name: `Row ${i}`, email: o.mail(`r${i}`) }))];
      const gifts = [{ donorIndex: 0, amount: 500, date: back(6), matchEmployer: "Acme Works" }, ...Array.from({ length: 60 }, (_, i) => ({ donorIndex: i + 2, amount: 20 + i, date: back(4) })), { donorIndex: 1, amount: 500, date: back(2) }];
      const sent = await api("POST", "/donors/import-combined", o.tok, { importId: run, linkToExisting: true, donors, gifts });
      await finished(run); await settle(o);
      const match = () => one(`SELECT p.status, c.type, c.pledge_id = p.id AS "paidBy", g.match_pledge_id = p.id AS "onGift" FROM pledges p JOIN gifts g ON g.id=p.matches_gift_id
        LEFT JOIN gifts c ON c.org_id=p.org_id AND c.donor_id=p.donor_id WHERE p.org_id=$1`, [o.id]);
      const paid = await match();
      ok("§8 the company's check, 61 rows further down, pays the match", sent.body.recentQueued === 62 && paid?.status !== "open" && paid?.paidBy === true && paid?.onGift === true, paid);
      // Stopped with the match on the gift and not yet marked paid.
      await q("UPDATE pledges SET status='open' WHERE org_id=$1", [o.id]);
      await again(o, { run }, await one("SELECT donor_id, idempotency_key, amount::float AS amount, date FROM gifts WHERE org_id=$1 AND match_pledge_id IS NOT NULL", [o.id]), { credit: { matchEmployer: "Acme Works" } });
      await until(async () => (await facts(o)).waiting === 0, 30000); await finished(run); await settle(o);
      same("§8 a match that was paid and not yet marked paid is marked", await match(), paid);
    }
    {
      // The screen sends a long file in parts. Somebody credited in the first part has her own row in the second.
      const o = await org(), run = `imp_f163${++runs}parts${testNow().toString(36)}ab`, h = await holdImport(run);
      const send = (donors, gifts) => api("POST", "/donors/import-combined", o.tok, { importId: run, identityResolved: true, donors, gifts });
      await send(Array.from({ length: 60 }, (_, i) => ({ name: `Row ${i}`, email: o.mail(`r${i}`) })), Array.from({ length: 60 }, (_, i) => ({ donorIndex: i, amount: 20 + i, date: back(4), softCredit: { name: "Sol Spouse" } })));
      await until(async () => (await one("SELECT done FROM import_recent_jobs WHERE import_id=$1", [run])).done >= 50, 60000, 25);
      await send([{ name: "Sol Spouse", email: o.mail("sol"), phone: "555-0142", address: "12 Elm St", city: "Troy" }], [{ donorIndex: 0, amount: 75, date: back(3) }]);
      await h.release(); await finished(run); await settle(o);
      const sol = await q(`SELECT email, phone, address, created_import_id AS file, (SELECT COUNT(*)::int FROM gift_soft_credits c WHERE c.donor_id=d.id) AS credits FROM donors d WHERE org_id=$1 AND name='Sol Spouse'`, [o.id]);
      ok("§9 credited in part 1, on a row of part 2: one person, with everything her row said", sol.length === 1 && sol[0].email === o.mail("sol") && !!sol[0].phone && sol[0].address === "12 Elm St" && sol[0].file === run && sol[0].credits === 60, sol);
      ok("§9 …and both parts are in, each gift counted once", (await facts(o)).job === "done 61/61 0 errors", (await facts(o)).job);
    }

    // ── §11 · the stop lands inside a match: its pledge is saved and its installment isn't ──
    await kill(w);
    // The worker is killed while the first `write` on `table` waits: what it had saved before stays, and that write is gone.
    // `only`: which of those writes. A caller that needs the other lanes further along than that says so with `ready`; on a busy machine no fixed wait is enough.
    async function stoppedAt(write, table, start, ready, only = "TRUE") {
      const h = await hold("f163-write"), lock = "hashtext('test-hold:f163-write')";
      const waiting = `SELECT pid FROM pg_locks WHERE locktype='advisory' AND NOT granted AND objid::text::bigint = (${lock}::bigint & 4294967295) AND database = (SELECT oid FROM pg_database WHERE datname=current_database())`;
      await q(`CREATE FUNCTION f163_wait() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF ${only} THEN PERFORM pg_advisory_xact_lock(${lock}); END IF; RETURN NEW; END $f$`);
      await q(`CREATE TRIGGER f163_wait BEFORE ${write} ON ${table} FOR EACH ROW EXECUTE FUNCTION f163_wait()`);
      await start();
      const doomed = await worker(), there = await until(async () => (await q(waiting)).length > 0, 60000, 25) && (!ready || await until(ready, 60000, 25));
      await sleep(300);   // the other lanes get as far as they can
      await kill(doomed);
      await q(`SELECT pg_terminate_backend(pid) FROM (${waiting}) x`);
      await until(async () => (await q(waiting)).length === 0, 10000);
      await h.release(); await q("DROP FUNCTION f163_wait() CASCADE");
      return there;
    }
    for (const later of [false, true]) {
      const o = await org(), run = `imp_f163${++runs}half${testNow().toString(36)}ab`;
      const check = { amount: 500, date: back(2) };
      const there = await stoppedAt("INSERT", "pledge_installments", () => api("POST", "/donors/import-combined", o.tok, { importId: run, linkToExisting: true, donors: [{ name: "Ann Giver", email: o.mail("ann") }, { name: "Acme Works", email: o.mail("acme"), kind: "organisation" }],
        gifts: [{ donorIndex: 0, amount: 500, date: back(6), matchEmployer: "Acme Works" }, ...(later ? [] : [{ donorIndex: 1, ...check }])] }));
      w = await worker(); await finished(run); await settle(o);
      if (later) await api("POST", `/donors/${(await one("SELECT id FROM donors WHERE org_id=$1 AND name='Acme Works'", [o.id])).id}/gifts`, o.tok, { ...check, type: "cash" });
      const m = await q(`SELECT p.status, g.match_pledge_id = p.id AS "onGift", c.pledge_id = p.id AS "paidBy", i.amount::float AS due, i.paid_gift_id = c.id AS "installmentPaid" FROM pledges p JOIN gifts g ON g.id=p.matches_gift_id
        LEFT JOIN gifts c ON c.org_id=p.org_id AND c.donor_id=p.donor_id LEFT JOIN pledge_installments i ON i.pledge_id=p.id WHERE p.org_id=$1`, [o.id]);
      ok("§11 it stopped while the match was being saved", there);
      same(`§11 the match is whole after the restart, and the company's check ${later ? "typed in later" : "in the same file"} pays it`, m, [{ status: "fulfilled", onGift: true, paidBy: true, due: 500, installmentPaid: true }]);
      await kill(w);
    }

    // ── §12 · a stopped gift gets the rest of its own steps ────────────────
    // Four people whose gift does something besides being saved, and one new to Steward.
    async function doers() {
      const o = await org(), id = k => `${k}_${o.id}`, sys = "'system:test','test'";
      const person = (k, name, types) => q("INSERT INTO donors (id,org_id,name,email,person_types,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5::jsonb,'system:test','test')", [id(k), o.id, name, o.mail(k), JSON.stringify(types)]);
      await person("vera", "Vera Volunteer", ["volunteer"]); await person("pia", "Pia Parts", ["donor"]); await person("paul", "Paul Pledger", ["donor"]); await person("mo", "Mo Member", ["donor"]);
      const pledge = async (k, amount, parts) => {
        await q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status,first_overdue_at,next_reminder_at,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'open',NOW() - INTERVAL '20 days',NOW() - INTERVAL '1 hour',${sys})`, [`pl_${id(k)}`, o.id, id(k), amount, back(20)]);
        for (const [i, a] of parts.entries()) await q("INSERT INTO pledge_installments (id,org_id,pledge_id,seq,due_date,amount) VALUES ($1,$2,$3,$4,$5,$6)", [`pi_${id(k)}_${i}`, o.id, `pl_${id(k)}`, i + 1, back(20 - 40 * i), a]);
      };
      await pledge("pia", 300, [100, 200]); await pledge("paul", 40, [40]);
      await q("INSERT INTO membership_levels (id,org_id,name,price,fmv,term) VALUES ($1,$2,'Friend',60,10,'12_months')", [id("lvl"), o.id]);
      await q(`INSERT INTO threads (id,org_id,donor_id,next_step_type,next_step_label,due_date,opened_on,owner_id,owner_name,created_by,created_by_name) VALUES ($1,$2,$3,'call','Ask Mo to renew',$4,$5,$6,'Rosa Admin',${sys})`, [id("th"), o.id, id("mo"), back(0), back(2), `u_${o.id}`]);
      await q(`INSERT INTO memberships (id,org_id,donor_id,level_id,joined_on,starts_on,expires_on,status,renewal_thread_id,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$5,$6,'active',$7,${sys})`, [id("mb"), o.id, id("mo"), id("lvl"), back(360), back(-5), id("th")]);
      const run = `imp_f163${++runs}steps${testNow().toString(36)}ab`, amounts = { vera: 25, pia: 100, paul: 40, mo: 60, nell: 15 }, names = { vera: "Vera Volunteer", pia: "Pia Parts", paul: "Paul Pledger", mo: "Mo Member", nell: "Nell New" };
      const send = async () => { const r = await api("POST", "/donors/import-combined", o.tok, { importId: run, linkToExisting: true, donors: Object.entries(names).map(([k, name]) => ({ name, email: o.mail(k) })), gifts: Object.values(amounts).map((amount, i) => ({ donorIndex: i, amount, date: back(3) })) });
        if (r.body.recentQueued !== 5) throw new Error(`import: ${r.status} ${r.text.slice(0, 300)}`); };
      return { ...o, run, send };
    }
    // Each person as the screens read them: what the gift did to their record, their pledge and their membership.
    const did = o => q(`SELECT d.name, d.person_types AS types, d.total_giving::float AS lifetime,
        (SELECT jsonb_agg(jsonb_build_array(g.amount, g.type, g.pledge_id IS NOT NULL, g.quid_pro_quo_value, g.deductible_amount,
            (SELECT COUNT(*) FROM interactions i WHERE i.gift_id=g.id), (SELECT COUNT(*) FROM fin_audit_log a WHERE a.entity_id=g.id AND a.action='created'),
            (SELECT COUNT(*) FROM events_outbox e WHERE e.type='gift.recorded' AND e.payload->>'giftId'=g.id AND NOT e.ready)) ORDER BY g.amount DESC) FROM gifts g WHERE g.donor_id=d.id) AS gifts,
        (SELECT jsonb_agg(jsonb_build_array(p.status, p.next_reminder_at IS NULL, (SELECT jsonb_agg(i.paid_gift_id IS NOT NULL ORDER BY i.seq) FROM pledge_installments i WHERE i.pledge_id=p.id))) FROM pledges p WHERE p.donor_id=d.id) AS pledge,
        (SELECT jsonb_agg(jsonb_build_array(m.status, m.starts_on, m.expires_on, m.gift_id IS NOT NULL) ORDER BY m.starts_on) FROM memberships m WHERE m.donor_id=d.id) AS membership,
        (SELECT jsonb_agg(jsonb_build_array(t.close_kind, t.closing_interaction_id IS NOT NULL)) FROM threads t WHERE t.donor_id=d.id) AS step,
        (SELECT COUNT(*)::int FROM thank_you_drafts y WHERE y.donor_id=d.id) AS drafts
      FROM donors d WHERE d.org_id=$1 AND d.deleted_at IS NULL ORDER BY d.name`, [o.id]);
    // The first write after a gift is saved: its person is a donor too. (FIX-97: its timeline line, which used to be the first, is saved with it.)
    const afterItsGift = (o, start) => stoppedAt("UPDATE", "donors", start, fiveIn(o), `EXISTS (SELECT 1 FROM gifts g WHERE g.donor_id = NEW.id AND g.org_id = '${o.id}')`);
    const fiveIn = o => async () => (await one("SELECT COUNT(DISTINCT donor_id)::int AS n FROM gifts WHERE org_id=$1 AND amount>0", [o.id])).n === 5;
    const eachStep = [
      ["as each gift was saved", async o => { await o.send(); let codes = []; while ((await facts(o)).gifts < 5 && codes.length < 6) codes.push(await dying()); if (codes.some(c => c !== 86)) console.log("  how each worker ended:", codes.join()); return codes.length > 0 && codes.every(c => c === 86); }],
      ["with an installment paid and its pledge still open", o => stoppedAt("UPDATE", "pledges", o.send)],
      ["with the old term ended and no new one", o => stoppedAt("INSERT", "memberships", o.send)],
    ];
    {
      const undo = async o => { await api("POST", "/imports", o.tok, { id: o.run, name: "steps.csv", sourceFilename: "steps.csv", shape: "transaction", rowsIn: 5, giftsCreated: 5, donorsCreated: 1 }); const u = await undoAndWait(H.BASE, o.tok, o.run); await settle(o); return { status: u.status, people: await did(o) }; };
      const o = await doers(); await o.send(); w = await worker(); await finished(o.run); await settle(o); await kill(w);
      const want = await did(o), of = n => want.find(x => x.name === n) || {};
      ok("§12 nobody stops it: the pledges are paid, the membership renewed and the volunteer is a donor too", of("Paul Pledger").pledge?.[0][0] === "fulfilled" && of("Pia Parts").pledge?.[0][2].join() === "true,false"
        && of("Mo Member").membership?.map(m => m[0]).join() === "renewed,active" && of("Mo Member").step?.[0][0] === "outcome" && of("Vera Volunteer").types.join() === "volunteer,donor" && want.every(x => x.gifts?.length === 1 && x.gifts[0][5] === 1 && x.gifts[0][6] === 1 && x.gifts[0][7] === 0), want);
      w = await worker(); const undone = await undo(o); await kill(w);
      for (const [what, stop] of eachStep) {
        const x = await doers();
        ok(`§12 it stopped ${what}`, await stop(x));
        w = await worker(); await finished(x.run); await settle(x);
        same(`§12 stopped ${what}, everybody ends as if nobody had stopped it`, await did(x), want);
        const r = await assertSurfacesAgree(x.id, { token: x.tok, q, soft: true, label: "§12" });
        ok(`§12 …and every screen agrees on the money`, r.ok, r.diffs.slice(0, 4));
        same(`§12 …and Undo leaves what it leaves for the import nobody stopped`, await undo(x), undone);
        await kill(w);
      }
    }

    {
      // What a person did while Steward was stopped stands, and a gift that was finished isn't looked at again.
      const x = await doers();
      ok("§12 it stopped with all five gifts in, and none past its totals", await afterItsGift(x, x.send));
      await q("UPDATE pledges SET status='cancelled' WHERE org_id=$1 AND donor_id LIKE 'paul%'", [x.id]);
      const h = await hold(`import-facts:${x.run}`);
      w = await worker(); await until(async () => (await q("SELECT 1 FROM events_outbox WHERE org_id=$1 AND type='gift.recorded' AND NOT ready", [x.id])).length === 0, 60000, 25);
      await sleep(300); await kill(w); await h.release();   // every gift finished, and nothing cleared
      const nell = (await one("SELECT id FROM donors WHERE org_id=$1 AND name='Nell New'", [x.id])).id;
      await q("INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status,created_by,created_by_name) VALUES ($1,$2,$3,15,$4,'open','system:test','test')", [`pl_new_${x.id}`, x.id, nell, back(0)]);
      await q("INSERT INTO pledge_installments (id,org_id,pledge_id,seq,due_date,amount) VALUES ($1,$2,$3,1,$4,15)", [`pi_new_${x.id}`, x.id, `pl_new_${x.id}`, back(0)]);
      w = await worker(); await finished(x.run); await settle(x); await kill(w);
      const p = Object.fromEntries((await did(x)).map(r => [r.name, [r.pledge?.[0][0], r.pledge?.[0][2].join(), r.gifts?.[0][2]]]));
      same("§12 a pledge she closed meanwhile stays closed, and a gift that was finished doesn't pay a pledge made since", [p["Paul Pledger"], p["Nell New"], p["Pia Parts"]], [["cancelled", "false", false], ["open", "false", false], ["open", "true,false", true]]);
    }

    {
      // What staff did to the gift or the person while Steward was stopped: it ends as the same act after an import nobody stopped.
      const meanwhile = async stop => {
        const x = await doers(), gift = async k => (await one("SELECT id FROM gifts WHERE org_id=$1 AND donor_id LIKE $2 AND amount>0", [x.id, `${k}%`])).id;
        const act = async () => {
          const full = await api("POST", `/gifts/${await gift("paul")}/refund`, x.tok, { amount: 40, reason: "asked" }), part = await api("POST", `/gifts/${await gift("vera")}/refund`, x.tok, { amount: 10, reason: "asked" });
          await q("INSERT INTO donors (id,org_id,name,email,person_types,created_by,created_by_name) VALUES ($1,$2,'Pia Parts Two',$3,'[\"donor\"]','system:test','test')", [`two_${x.id}`, x.id, x.mail("two")]);
          const merged = await api("POST", "/donors/merge", x.tok, { primaryId: `two_${x.id}`, secondaryId: `pia_${x.id}` });
          return [full.status, part.status, merged.status];
        };
        // Vera has a pledge of her gift's amount too: the one refunded in part.
        await q("INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status,created_by,created_by_name) VALUES ($1,$2,$3,25,$4,'open','system:test','test')", [`pl_vera_${x.id}`, x.id, `vera_${x.id}`, back(9)]);
        await q("INSERT INTO pledge_installments (id,org_id,pledge_id,seq,due_date,amount) VALUES ($1,$2,$3,1,$4,25)", [`pi_vera_${x.id}`, x.id, `pl_vera_${x.id}`, back(9)]);
        let did_;
        if (stop) { ok("§12 it stopped with all five gifts in", await afterItsGift(x, x.send)); did_ = await act(); }
        else { await x.send(); w = await worker(); await finished(x.run); await settle(x); await kill(w); did_ = await act(); }
        w = await worker(); await finished(x.run); await settle(x); await kill(w);
        return { did: did_, people: (await did(x)).filter(r => r.name !== "Mo Member" && r.name !== "Nell New") };
      };
      const whole12 = await meanwhile(false), stopped = await meanwhile(true), money = r => r.people.map(p => [p.name, p.gifts.map(g => [g[0], g[2], g[7]]), p.pledge]);
      ok("§12 nobody stops it: a pledge whose payment is given back, whole or in part, is open again", whole12.did.every(c => c < 300) && whole12.people.length === 3 && whole12.people.every(p => p.pledge?.[0][0] === "open"), whole12);
      same("§12 a gift refunded, or its person merged, between the stop and the restart ends the same", [stopped.did, money(stopped)], [whole12.did, money(whole12)]);
      ok("§12 …and nobody is thanked for finishing a pledge whose money went back", stopped.people.every(p => p.drafts === 0), stopped.people.map(p => [p.name, p.drafts]));
    }

    // ── §13 · a file's older gifts: saved with the file, their credits written after it ──
    {
      await kill(w);
      const run = () => `imp_f163${++runs}older${testNow().toString(36)}ab`;
      const send = (o, id, base = H.BASE) => fetch(`${base}/donors/import-combined`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + o.tok }, body: JSON.stringify({ importId: id, linkToExisting: true,
        donors: Array.from({ length: 60 }, (_, i) => ({ name: `Person ${i}`, email: o.mail(`p${i}`) })), gifts: Array.from({ length: 61 }, (_, i) => ({ donorIndex: i % 60, amount: 100 + i / 100, date: back(60), softCredit: { name: i % 2 ? "Sol Spouse" : `Friend ${i}` },
          ...(i % 3 ? {} : { tribute: { type: "in memory of", name: `Grandma ${i}`, notifyName: "The family" } }), ...(i % 4 ? {} : { matchEmployer: "Acme Works" }) })) }) }).then(async r => ({ status: r.status, body: await r.json() }), () => ({ status: "no answer" }));
      const left = async o => (await one("SELECT COUNT(*)::int AS n FROM import_owed_credits WHERE org_id=$1", [o.id])).n;
      const o = await org(), id = run(), sent = await send(o, id);
      w = await worker(); await finished(id); await settle(o); await kill(w);
      const whole13 = await facts(o);
      same("§13 nobody stops it: the answer the screen gets is the count of what was written", sent.body.giftCredit, { softCredits: 61, tributes: 21, tributeNotices: 21, matches: 16, peopleCreated: 33, unresolved: [] });
      ok("§13 …which is all there, with nothing owed, and none of it counted as a recent gift", whole13.gifts === 61 && whole13.credits === 61 && whole13.tributes === 21 && whole13.notices === 21 && whole13.matches === 16 && whole13.matched === 16
        && whole13.job === "done 0/0 0 errors" && (await left(o)) === 0, { whole13, left: await left(o) });
      for (const [batch, credits, what] of [[1, 0, "with the file saved and no credit written"], [2, 50, "with 50 credits written and 11 left"]]) {
        const x = await org(), xid = run(), h = await hold(`import-owed:${xid}:${batch}`), doomed = await boot("web", await freePort());
        const answer = send(x, xid, doomed.base);
        const there = await until(async () => { const m = await facts(x); return m.gifts === 61 && m.credits === credits && (await left(x)) === 61 - credits; }, 60000, 25);
        await sleep(300);   // held here, it goes no further
        await kill(doomed); await h.release();
        ok(`§13 it stopped ${what}`, there && (await answer).status === "no answer" && (await left(x)) === 61 - credits, { there, left: await left(x), mid: await facts(x) });
        const p = await api("GET", `/imports/${xid}/progress`, x.tok);
        ok("§13 …the screen counts no recent gifts", p.body.total === 0 || /\b0 recent gifts/.test(p.body.sentence || ""), p.body);
        await q("UPDATE import_in_flight SET started_at = started_at - INTERVAL '11 minutes' WHERE org_id=$1", [x.id]);   // a request that went away counts as gone after ten minutes
        w = await worker(); await finished(xid); await settle(x); await kill(w);
        same(`§13 stopped ${what}, it ends as the file nobody stopped`, [await facts(x), await left(x)], [whole13, 0]);
        const r = await assertSurfacesAgree(x.id, { token: x.tok, q, soft: true, label: "§13" });
        ok("§13 …and every screen agrees on the money", r.ok, r.diffs.slice(0, 4));
      }
      {
        // Somebody credited is merged into another record between the stop and the restart.
        const x = await org(), xid = run(), h = await hold(`import-owed:${xid}:2`), doomed = await boot("web", await freePort()), answer = send(x, xid, doomed.base);
        const there = await until(async () => (await left(x)) === 11, 60000, 25); await kill(doomed); await h.release(); await answer;
        const sol = await one("SELECT id FROM donors WHERE org_id=$1 AND name='Sol Spouse'", [x.id]), kept = await one("SELECT id FROM donors WHERE org_id=$1 AND name='Person 1'", [x.id]);
        const m = await api("POST", "/donors/merge", x.tok, { primaryId: kept.id, secondaryId: sol.id });
        await q("UPDATE import_in_flight SET started_at = started_at - INTERVAL '11 minutes' WHERE org_id=$1", [x.id]);
        w = await worker(); await finished(xid); await settle(x); await kill(w);
        const who = (await q("SELECT d.name, COUNT(*)::int AS n FROM gift_soft_credits s JOIN donors d ON d.id=s.donor_id WHERE s.org_id=$1 AND d.name NOT LIKE 'Friend %' GROUP BY 1", [x.id]));
        ok("§13 somebody merged between the stop and the restart isn't made again: the credits are the kept record's", there && m.status === 200 && who.length === 1 && who[0].name === "Person 1" && who[0].n === 29 && (await left(x)) === 0
          && !(await one("SELECT 1 FROM donors WHERE org_id=$1 AND name='Sol Spouse' AND deleted_at IS NULL", [x.id])), { there, m: m.status, who, left: await left(x) });
      }
      {
        // Undone after the stop: what was owed goes with the gifts, and nothing comes back for them.
        const x = await org(), xid = run(), h = await hold(`import-owed:${xid}:1`), doomed = await boot("web", await freePort()), answer = send(x, xid, doomed.base);
        await until(async () => (await left(x)) === 61, 60000, 25); await kill(doomed); await h.release(); await answer;
        await q("UPDATE import_in_flight SET started_at = started_at - INTERVAL '11 minutes' WHERE org_id=$1", [x.id]);
        await api("POST", "/imports", x.tok, { id: xid, name: "older.csv", sourceFilename: "older.csv", shape: "transaction", rowsIn: 61, giftsCreated: 61, donorsCreated: 60 });
        const h2 = await hold(`import-owed:${xid}:1`);   // the job is about to write them as she presses Undo
        w = await worker(); await until(async () => (await one("SELECT status FROM job_queue WHERE key=$1", [`importRecent:${xid}`]))?.status === "running", 30000, 25); await sleep(500);
        const undo = undoAndWait(H.BASE, x.tok, xid); await until(async () => (await one("SELECT status FROM import_recent_jobs WHERE import_id=$1", [xid])).status === "cancelled", 30000, 25);
        await h2.release(); const u = await undo; await settle(x);
        const after = await facts(x);
        ok("§13 undone after a stop: no gift, no credit, and nothing left owed", u.status === 200 && after.gifts === 0 && after.credits === 0 && after.matches === 0 && (await left(x)) === 0, { u: u.status, after, left: await left(x) });
        await kill(w);
      }
      {
        // One credit is refused as the request writes them: the job writes the rest, and lists that one.
        await q(`CREATE FUNCTION f163_refuse() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW.amount = 100.05 THEN RAISE EXCEPTION 'planted: this credit is refused'; END IF; RETURN NEW; END $f$`);
        await q("CREATE TRIGGER f163_refuse BEFORE INSERT ON gift_soft_credits FOR EACH ROW EXECUTE FUNCTION f163_refuse()");
        const x = await org(), xid = run(), said = await send(x, xid);
        w = await worker(); await finished(xid); await settle(x); await kill(w);
        await q("DROP FUNCTION f163_refuse() CASCADE");
        const p = await api("GET", `/imports/${xid}/progress`, x.tok);
        ok("§13 the answer says a credit failed, as it did", said.status === 200 && /planted/.test((said.body.giftCredit || {}).error || ""), said.body.giftCredit);
        same("§13 …only that credit is missing", [await facts(x), await left(x)], [{ ...whole13, credits: 60, credited: 60, job: "done 0/0 1 errors" }, 0]);
        ok("§13 …and it is listed with the import's errors", p.body.errors.length === 1 && /planted/.test(p.body.errors[0].error) && p.body.errors[0].rows === `gift ${back(60)}` && p.body.errors[0].saved === true, p.body.errors);
      }
    }

    // ── §10 · a gift she deletes while Steward is stopped stays deleted ────
    {
      await kill(w);
      const o = await org(), f = await bring(o, 20, false);
      await dying();
      const g = await one("SELECT id, idempotency_key FROM gifts WHERE org_id=$1 ORDER BY id LIMIT 1", [o.id]);
      const del = await api("DELETE", `/gifts/${g.id}`, o.tok);
      w = await worker(); await finished(f.run); await settle(o);
      const after = await facts(o);
      ok("§10 a gift deleted between the stop and the restart doesn't come back, and the rest are in", del.status === 200 && after.gifts === 20 && !(await one("SELECT 1 FROM gifts WHERE org_id=$1 AND idempotency_key=$2", [o.id, g.idempotency_key])) && after.job === "done 21/21 0 errors", { del: del.status, after });
    }

    // ── §7 · "Two gifts", stopped before the question is marked answered ───
    const askedBy = {
      "a file with no gift IDs": o => api("POST", "/donors/import-combined", o.tok, { importId: `imp_f163q${++runs}abcdefgh`, linkToExisting: true, donors: [{ name: "Lu Recent", email: o.mail("lu") }], gifts: [{ donorIndex: 0, amount: 211, date: back(60) }] }),
      "a file with gift IDs": o => api("POST", "/donors/import-combined", o.tok, { importId: `imp_f163q${++runs}abcdefgh`, linkToExisting: true, donors: [{ name: "Lu Recent", email: o.mail("lu") }], gifts: [{ donorIndex: 0, amount: 211, date: back(60), externalId: "Q-1" }] }),
      "the spreadsheet reader": async o => {
        const file = { fileName: "gifts.csv", sheets: [{ name: "Sheet1", grid: [["Name", "Email", "Gift ID", "Type", "Amount", "Date", "Pledge ID"], ["Lu Recent", o.mail("lu"), "P-1", "Pledge", "844", back(110), ""],
          ["Lu Recent", o.mail("lu"), "G-1", "Pledge Payment", "211", back(60), "P-1"]] }] };   // it names the pledge it pays, and never another
        await api("POST", "/sheet-import/understand", o.tok, file);
        return api("POST", "/sheet-import/commit", o.tok, file);
      },
    };
    await kill(w);   // so nothing but the press itself puts her totals right
    askedBy["a file with no gift IDs, and a pledge promised after its gift"] = askedBy["a file with no gift IDs"];
    for (const [what, bringIt] of Object.entries(askedBy)) {
      const o = await org(), late = /promised after/.test(what);
      const made = (await api("POST", "/donors", o.tok, { name: "Lu Recent", email: o.mail("lu") })).body, lu = (made.donor || made).id;
      await api("POST", `/donors/${lu}/gifts`, o.tok, { amount: 211, date: back(60), type: "cash" });
      const im = await bringIt(o);
      const asked = await until(async () => (await one("SELECT id FROM gift_duplicate_questions WHERE org_id=$1", [o.id])), 30000);
      const x = await one("SELECT id FROM gift_duplicate_questions WHERE org_id=$1", [o.id]);
      if (!asked) { ok(`§7 ${what}: it is asked about`, false, [im.status, im.text.slice(0, 400)]); continue; }
      // The second gift pays it, and an overdue pledge reminds by itself. FIX-269: it was due before that gift was given; one promised since stays open.
      await api("POST", `/donors/${lu}/pledges`, o.tok, { amount: 211, dueDate: back(late ? 1 : 70) });
      const press = base => fetch(`${base}/giving-sources/duplicates/${x.id}/keep-both`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + o.tok }, body: "{}" })
        .then(async r => ({ status: r.status, body: await r.json() }), () => ({ status: "no answer" }));
      const doomed = await boot("web", await freePort(), { JOBS_TEST_CRASH_AFTER_OUTBOX: "1" });
      const first = await press(doomed.base), code = await doomed.exited;
      ok(`§7 ${what}: the server went away as it saved the second gift`, first.status === "no answer" && code === 86, { first, code });
      const again = await press(web.base);
      const r = await one(`SELECT COUNT(*)::int AS gifts, SUM(amount)::float AS dollars, (SELECT total_giving::float FROM donors WHERE id=$2) AS lifetime, (SELECT gift_count FROM donors WHERE id=$2)::int AS counted,
        (SELECT status FROM gift_duplicate_questions WHERE org_id=$1) AS question FROM gifts WHERE org_id=$1`, [o.id, lu]);
      same(`§7 ${what}: pressed again, there are two gifts and the question is answered`, r, { gifts: 2, dollars: 422, lifetime: 422, counted: 2, question: "kept_both" });
      const rest = await one(`SELECT (SELECT string_agg(p.amount::float || ' ' || p.status || ' ' || (SELECT COALESCE(SUM(x.amount), 0)::float FROM gifts x WHERE x.pledge_id=p.id), ', ' ORDER BY p.amount) FROM pledges p WHERE p.org_id=$1) AS pledges,
        (SELECT COUNT(*)::int FROM interactions WHERE org_id=$1 AND gift_id=$2) AS lines, (SELECT bool_and(ready) FROM events_outbox WHERE org_id=$1 AND type='gift.recorded' AND payload->>'giftId'=$2) AS finished`, [o.id, again.body.giftId || ""]);
      same(`§7 ${what}: …paid onto the pledge an answer nobody stopped pays, and one line on the timeline`, rest, { pledges: what === "the spreadsheet reader" ? "211 open 0, 844 open 211" : late ? "211 open 0" : "211 fulfilled 211", lines: 1, finished: true });
      ok(`§7 ${what}: …and the answer names the second gift`, again.status === 200 && !!again.body.giftId && (await one("SELECT COUNT(*)::int AS n FROM gifts WHERE id=$1 AND org_id=$2", [again.body.giftId, o.id])).n === 1, again);
    }
  } catch (e) { if (e) ok("the suite ran to its end", false, e.stack); }
  for (const p of kids) await kill(p);
  await db.end().catch(() => {}); await H.closeDb();
  await require("../server/db/pool").pool.end().catch(() => {});   // the truth check opens the app's own pool here
  // end() answers before its connections are closed, and dropping the database under one of them ends this process.
  for (let i = 0; i < 100 && (await admin(`SELECT 1 FROM pg_stat_activity WHERE datname='${DB}'`)).rows.length; i++) await sleep(50);
  await admin(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(e => console.error("drop", e.message));
  summary();
})();
