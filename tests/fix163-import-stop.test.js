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
//   §3 stopped between two batches of 50, then undone
//   §4 stopped with the gifts in and none of what their rows said; and with all of it in and the rows not yet cleared
//   §5 one row's credit can't be written: the others are, and it is listed
//   §6 a match whose pledge was made and not yet put on its gift
//   §7 "Two gifts" pressed again after a stop, for a file with and without gift IDs and for the spreadsheet reader
//
// Proven able to fail (2026-12-28): on main every section from §1 to §7 has reds, 17 of 34. Planted in the fix: the key taken
// out, §1, §3, §4 and §5 (and §0); what the rows said written after the last gift, §3 to §5; the work rows cleared first, §3,
// §4 and §6 (and §0).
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
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const admin = async sql => { const c = new Client({ connectionString: ADMIN_URL, ssl: false }); await c.connect(); try { await c.query(sql); } finally { await c.end(); } };
const kids = [];

async function boot(role, port, extra = {}) {
  const dead = await freePort();
  const child = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env,
    DATABASE_URL: URL_, PORT: String(port), STEWARD_PROCESS: role, TEST_MODE: "1", DISABLE_RATE_LIMIT: "1", DISABLE_BACKGROUND_TICKS: "1",
    JOB_POLL_MS: "50", JOB_BACKOFF_MS: "50", JOB_STALE_MS: "1000", OUTBOX_STALE_MS: "500", OUTBOX_SWEEP_MS: "250", IMPORT_BATCH_PAUSE_MS: "0", SCORE_DEBOUNCE_MS: "300",
    JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: `http://localhost:${dead}`,
    STRIPE_API_BASE: `http://localhost:${dead}`, STRIPE_BILLING_API_BASE: `http://localhost:${dead}`, SENTRY_DSN: "", ...extra } });
  let log = "";
  child.stdout.on("data", d => { log += d; }); child.stderr.on("data", d => { log += d; });
  const p = { child, base: `http://localhost:${port}`, log: () => log, exited: new Promise(r => child.once("exit", code => r(code))) };
  kids.push(p);
  for (let i = 0; i < 480; i++) {
    if ((await fetch(`${p.base}/ready`).catch(() => null))?.status === 200) return p;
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
  const dying = async () => { const w = await worker({ JOBS_TEST_CRASH_AFTER_OUTBOX: "1" }); const code = await Promise.race([w.exited, sleep(60000).then(() => "still running")]); await kill(w); return code; };

  let n = 0;
  async function org() {
    const id = `org_f163_${++n}`, em = `admin@f163-${n}.example`;
    await q("INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,$1,$2,1,'active','team','UTC')", [id, id.replace(/_/g, "-")]);
    await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rosa Admin','admin')", [`u_${id}`, id, em, bcrypt.hashSync("loadtest1234", 4)]);
    return { id, tok: await login(em), mail: k => `${k}@f163-${n}.example` };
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

  try {
    const web = await boot("web", webPort);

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
      ok("§3 it stopped after the first 50, which are counted, credited and cleared", mid.gifts === 50 && mid.credits === 50 && mid.waiting === 11 && mid.job === "running 50/61 0 errors", mid);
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

    // ── §5 · one credit can't be written ───────────────────────────────────
    {
      await q(`CREATE FUNCTION f163_refuse() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW.amount = 100.05 THEN RAISE EXCEPTION 'planted: this credit is refused'; END IF; RETURN NEW; END $f$`);
      await q("CREATE TRIGGER f163_refuse BEFORE INSERT ON gift_soft_credits FOR EACH ROW EXECUTE FUNCTION f163_refuse()");
      const o = await org(), f = await bring(o, 20, false);
      w = await worker(); await finished(f.run); await settle(o);
      const p = await api("GET", `/imports/${f.run}/progress`, o.tok), after = await facts(o);
      same("§5 one row's credit fails: only that credit is missing", after, { ...whole.plain, credits: whole.plain.credits - 1, credited: whole.plain.credited - 1, job: whole.plain.job.replace("0 errors", "1 errors") });
      ok("§5 …and it is listed with the import's errors", p.body.errors.length === 1 && /planted/.test(p.body.errors[0].error) && p.body.errors[0].rows === `recent gift ${back(3)}`, p.body.errors);
      await q("DROP FUNCTION f163_refuse() CASCADE");

      // ── §6 · a match's pledge was made, and the stop came before it was put on the gift ──
      const o2 = await org(), f2 = await bring(o2, 4, false);
      await finished(f2.run); await settle(o2);
      const was = await facts(o2), g = await one("SELECT id, donor_id, match_employer_id, match_pledge_id, idempotency_key, amount::float AS amount, date FROM gifts WHERE org_id=$1 AND match_pledge_id IS NOT NULL", [o2.id]);
      await q("UPDATE gifts SET match_employer_id=NULL, match_pledge_id=NULL WHERE id=$1", [g.id]);
      await q("INSERT INTO import_recent_work (id,org_id,import_id,seq,gift) VALUES ($1,$2,$3,1,$4)", [String(g.idempotency_key || "import-work:none").slice(12), o2.id, f2.run,
        JSON.stringify({ donorId: g.donor_id, amount: g.amount, date: g.date, type: "cash", customFields: { cf_color: "Blue" }, credit: { softCredit: { name: "Sol Spouse" }, tribute: { type: "in memory of", name: "Grandma 0", notifyName: "The family" }, matchEmployer: "Acme Works" } })]);
      await q("UPDATE import_recent_jobs SET status='running', finished_at=NULL, done=done-1 WHERE import_id=$1", [f2.run]);
      await q(`INSERT INTO job_queue (id,name,org_id,key,payload,status,priority,run_after,created_by,created_by_name) VALUES ($1,'importRecent',$2,$3,$4,'waiting',5,NOW(),'system:test','fix163')`,
        [`job_${f2.run}`, o2.id, `importRecent:${f2.run}`, JSON.stringify({ orgId: o2.id, runId: f2.run })]);
      await until(async () => (await facts(o2)).waiting === 0, 30000); await finished(f2.run); await settle(o2);
      same("§6 the match is put on its gift, and is still one match", await facts(o2), was);
      const g2 = await one("SELECT match_employer_id, match_pledge_id FROM gifts WHERE id=$1", [g.id]);
      ok("§6 …the same company and the same pledge", g2.match_employer_id === g.match_employer_id && g2.match_pledge_id === g.match_pledge_id, { g, g2 });
    }

    // ── §7 · "Two gifts", stopped before the question is marked answered ───
    const askedBy = {
      "a file with no gift IDs": o => api("POST", "/donors/import-combined", o.tok, { importId: `imp_f163q${++runs}abcdefgh`, linkToExisting: true, donors: [{ name: "Lu Recent", email: o.mail("lu") }], gifts: [{ donorIndex: 0, amount: 211, date: back(60) }] }),
      "a file with gift IDs": o => api("POST", "/donors/import-combined", o.tok, { importId: `imp_f163q${++runs}abcdefgh`, linkToExisting: true, donors: [{ name: "Lu Recent", email: o.mail("lu") }], gifts: [{ donorIndex: 0, amount: 211, date: back(60), externalId: "Q-1" }] }),
      "the spreadsheet reader": async o => {
        const file = { fileName: "gifts.csv", sheets: [{ name: "Sheet1", grid: [["Date", "Donor", "Email", "Amount"], [back(60), "Lu Recent", o.mail("lu"), "211"]] }] };
        await api("POST", "/sheet-import/understand", o.tok, file);
        return api("POST", "/sheet-import/commit", o.tok, file);
      },
    };
    await kill(w);   // so nothing but the press itself puts her totals right
    for (const [what, bringIt] of Object.entries(askedBy)) {
      const o = await org();
      const made = (await api("POST", "/donors", o.tok, { name: "Lu Recent", email: o.mail("lu") })).body, lu = (made.donor || made).id;
      await api("POST", `/donors/${lu}/gifts`, o.tok, { amount: 211, date: back(60), type: "cash" });
      const im = await bringIt(o);
      const asked = await until(async () => (await one("SELECT id FROM gift_duplicate_questions WHERE org_id=$1", [o.id])), 30000);
      const x = await one("SELECT id FROM gift_duplicate_questions WHERE org_id=$1", [o.id]);
      if (!asked) { ok(`§7 ${what}: it is asked about`, false, [im.status, im.text.slice(0, 400)]); continue; }
      const press = base => fetch(`${base}/giving-sources/duplicates/${x.id}/keep-both`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + o.tok }, body: "{}" })
        .then(async r => ({ status: r.status, body: await r.json() }), () => ({ status: "no answer" }));
      const doomed = await boot("web", await freePort(), { JOBS_TEST_CRASH_AFTER_OUTBOX: "1" });
      const first = await press(doomed.base), code = await doomed.exited;
      ok(`§7 ${what}: the server went away as it saved the second gift`, first.status === "no answer" && code === 86, { first, code });
      const again = await press(web.base);
      const r = await one(`SELECT COUNT(*)::int AS gifts, SUM(amount)::float AS dollars, (SELECT total_giving::float FROM donors WHERE id=$2) AS lifetime, (SELECT gift_count FROM donors WHERE id=$2)::int AS counted,
        (SELECT status FROM gift_duplicate_questions WHERE org_id=$1) AS question FROM gifts WHERE org_id=$1`, [o.id, lu]);
      same(`§7 ${what}: pressed again, there are two gifts and the question is answered`, r, { gifts: 2, dollars: 422, lifetime: 422, counted: 2, question: "kept_both" });
      ok(`§7 ${what}: …and the answer names the second gift`, again.status === 200 && !!again.body.giftId && (await one("SELECT COUNT(*)::int AS n FROM gifts WHERE id=$1 AND org_id=$2", [again.body.giftId, o.id])).n === 1, again);
    }
  } catch (e) { ok("the suite ran to its end", false, e.stack); }
  for (const p of kids) await kill(p);
  await db.end().catch(() => {}); await H.closeDb();
  await admin(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(e => console.error("drop", e.message));
  summary();
})();
