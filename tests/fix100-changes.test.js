// tests/fix100-changes.test.js · FIX-100. EVERY DATABASE SAYS WHICH CHANGES IT HAS TAKEN, AND ONE THAT FAILS IS TRIED AGAIN.
// Run: node tests/fix100-changes.test.js   (scratch Postgres, tests/README.md). Makes and drops its own databases.
//
//   §1 a step of the old script that fails stops the start, and the next start runs it (red on main: the fingerprint was
//      saved in part7.js, so the next start skipped everything and opened with the table missing)
//   §2 two processes at once: one changes the database, the other waits, says so, and finds nothing to do (red on main:
//      `trigger "trg_org_demo_sync" for relation "orgs" already exists`). Both are held at that statement, so it is not luck.
//      If the first is killed, the second carries on
//   §3 a new change runs once and has one line; one that fails leaves no line and none of its work, and the next start runs
//      it; a late file with an earlier date runs; an edited file is reported and not run again; a line with no file is
//      normal; an index built outside a transaction gets its line; the app can't edit or remove a line
//   §4 a new database and one upgraded from the build before FIX-100 have the same layout
//   §5 what the build refuses, each planted: scripts/ci/schema-changes.js
//   §6 npm run status puts staging's and production's layouts side by side
//
// Planted by hand: FROM the build before (FIX100_ROOT=<its tree>), §1 and §2 go red.
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { spawn, execFileSync } = require("child_process");
const { Client } = require("pg");
const { ok, summary } = require("./helpers");

const HERE = path.join(__dirname, "..");
const ROOT = process.env.FIX100_ROOT || HERE;
// main as it was the day before the record: the build every database was on when FIX-100 reached it.
const BEFORE = "fe95029c140aed8d0f5256353a5c40c93c8c93a2";
const ADMIN = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
const TAG = require("crypto").randomBytes(4).toString("hex");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fix100-"));
const urlFor = db => { const u = new URL(ADMIN); u.pathname = "/" + db; return u.toString(); };
const ssl = process.env.DB_SSL === "disable" || !process.env.DB_SSL ? false : { rejectUnauthorized: false };
const withDb = async (db, fn) => { const c = new Client({ connectionString: urlFor(db), ssl }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };
const rowsOf = (db, sql, params) => withDb(db, async c => (await c.query(sql, params)).rows);
const made = [];
const newDb = async (what, from = null) => {
  const db = `steward_fix100_${what}_${TAG}`; made.push(db);
  await withDb(new URL(ADMIN).pathname.slice(1), c => c.query(`CREATE DATABASE ${db}${from ? ` TEMPLATE ${from}` : ""}`));
  return db;
};

// One start of the schema in its own process.
const children = new Set();
// `changes`: the folder it reads, an empty one unless the test says; REAL is this tree's own.
const REAL = "real";
function start(db, { changes = null, ...opts } = {}) {
  if (changes !== REAL) opts.changes = changes || folder({});
  const child = spawn(process.execPath, [path.join(__dirname, "lib/fix100Child.js"), JSON.stringify({ root: ROOT, ...opts })],
    { cwd: HERE, env: { ...process.env, DATABASE_URL: urlFor(db), DB_SSL: process.env.DB_SSL || "disable", TEST_MODE: "1", NODE_OPTIONS: "" } });
  let log = ""; child.stdout.on("data", d => { log += d; }); child.stderr.on("data", d => { log += d; });
  children.add(child);
  const done = new Promise(r => child.on("exit", () => { children.delete(child); let o = {}; const at = log.lastIndexOf("@@"); if (at >= 0) o = JSON.parse(log.slice(at + 2).split("\n")[0]); r({ ...o, log }); }));
  return { child, done, log: () => log };
}
const until = async (fn, ms = 20000) => { for (let i = 0; i < ms / 50; i++) { if (await fn()) return true; await new Promise(r => setTimeout(r, 50)); } return false; };
const folder = files => { const d = fs.mkdtempSync(path.join(tmp, "changes-")); for (const [n, s] of Object.entries(files)) fs.writeFileSync(path.join(d, n), s); return d; };
const table = (name, more = "") => `exports.run = async db => { await db.query("CREATE TABLE ${name} (id TEXT PRIMARY KEY)"); ${more} };\n`;
const lines = db => rowsOf(db, "SELECT name, fingerprint, ms, build, process FROM schema_changes ORDER BY id");
const there = async (db, t) => (await rowsOf(db, "SELECT to_regclass($1) IS NOT NULL AS y", [t]))[0].y;

async function failedStep() {
  const db = await newDb("fail");
  const first = await start(db, { fail: "server/db/ddl/onboard2.js" }).done;
  ok("§1 a step that fails stops the start", first.ok === false && /planted failure/.test(first.error), first.error);
  const recorded = await rowsOf(db, "SELECT 1 FROM schema_changes").catch(() => null);
  if (ROOT === HERE) ok("§1 and nothing says this database is up to date", recorded && recorded.length === 0, recorded);
  const second = await start(db).done;
  ok("§1 the next start runs it: the table is there", second.ok && await there(db, "org_onboarding"), { ok: second.ok, error: second.error });
  if (ROOT === HERE) ok("§1 with one line, named baseline", (await lines(db)).map(l => l.name).join() === "baseline", await lines(db));
  return db;
}

async function twoAtOnce(db) {
  const againFrom = d => rowsOf(d, ROOT === HERE ? "DELETE FROM schema_changes" : "UPDATE schema_meta SET schema_hash = 'older'");
  await againFrom(db);
  const dir = fs.mkdtempSync(path.join(tmp, "meet-"));
  const meet = { dir, on: "CREATE TRIGGER trg_org_demo_sync" };
  const both = await Promise.all([start(db, { meet }).done, start(db, { meet }).done]);
  ok("§2 two processes at once both start", both.every(b => b.ok), both.map(b => b.error));
  if (ROOT !== HERE) return;
  ok("§2 only one of them changed the database", both.filter(b => b.ran).length === 1 && fs.readdirSync(dir).length === 1, both.map(b => b.ran));
  const other = both.find(b => !b.ran) || {};
  ok("§2 the other waited and said so in its log", other.waited === true && /another process is changing the database; waiting/.test(other.log), (other.log || "").slice(0, 300));
  ok("§2 one line", (await lines(db)).length === 1, await lines(db));
  // The first dies in the middle.
  await againFrom(db);
  const dies = start(db, { pause: { on: "CREATE TRIGGER trg_org_demo_sync", ms: 60000 } });
  ok("§2 the first is in the middle of it", await until(() => /\[child\] paused/.test(dies.log())), dies.log().slice(-300));
  const next = start(db);
  ok("§2 the second waits for it", await until(() => /waiting for it to finish/.test(next.log())), next.log().slice(-300));
  dies.child.kill("SIGKILL");
  const n = await next.done;
  ok("§2 the first is killed: its lock goes with it and the second does the work", n.ok && n.ran === true && (await lines(db)).length === 1, n.error);
}

async function newChanges(db) {
  const a = "2027-01-05-one.js", b = "2027-01-06-two.js", late = "2027-01-02-late.js", ix = "2027-01-07-index.js";
  const good = { [a]: table("chg_one"), [b]: table("chg_two") };
  const bad = { [a]: good[a], [b]: table("chg_two", `throw new Error("half way");`) };
  let r = await start(db, { changes: folder(bad) }).done;
  ok("§3 a change that fails stops the start and says which file and why", r.ok === false && /server\/db\/changes\/2027-01-06-two\.js failed.*half way/.test(r.error), r.error);
  ok("§3 it leaves no line and none of its work; the one before it keeps both", !(await there(db, "chg_two")) && await there(db, "chg_one") && (await lines(db)).map(l => l.name).join() === "baseline,2027-01-05-one", await lines(db));
  r = await start(db, { changes: folder(good) }).done;
  ok("§3 the next start runs it", r.ok && r.ran && await there(db, "chg_two"), r.error);
  ok("§3 /health names it, and counts them", r.health && r.health.last === "2027-01-06-two" && r.health.ran === 3 && r.health.waiting === 0 && /^[0-9a-f]{16}$/.test(r.health.layout), r.health);
  const l = (await lines(db)).pop();
  ok("§3 its line says how long, which build and which process", l.ms >= 0 && !!l.build && l.process === "steward-web" && l.fingerprint.length === 64, l);
  r = await start(db, { changes: folder(good) }).done;
  ok("§3 a start with nothing new runs nothing (a second CREATE TABLE would fail)", r.ok && r.ran === false && (await lines(db)).length === 3, r.error);
  const more = { ...good, [late]: table("chg_late"),
    [ix]: `const { buildIndex } = require("${HERE}/server/db/concurrentIndex");\nexports.outsideTransaction = true;\nexports.run = db => buildIndex(db, "chg_one_ix", "CREATE INDEX CONCURRENTLY IF NOT EXISTS chg_one_ix ON chg_one (id)");\n` };
  r = await start(db, { changes: folder(more) }).done;
  ok("§3 a file merged late with an earlier date runs", r.ok && await there(db, "chg_late"), r.error);
  ok("§3 an index built outside a transaction is there with its line", await there(db, "chg_one_ix") && (await lines(db)).some(x => x.name === "2027-01-07-index"), r.error);
  const before = (await lines(db)).length;
  r = await start(db, { changes: folder({ ...more, [a]: table("chg_edited") }) }).done;
  ok("§3 an edited file is reported and not run again", r.ok && !(await there(db, "chg_edited")) && /2027-01-05-one\.js was edited after it ran/.test(r.log) && (await lines(db)).length === before, r.log.slice(-300));
  r = await start(db, { changes: folder({}) }).done;
  ok("§3 a build with no file for a line starts as usual (Roll back)", r.ok && r.ran === false && !/CRITICAL: server\/db\/changes/.test(r.log) && r.health.ran === 5, r.error || r.health);
  // A table a change made has the org triggers and the database's lock at once.
  r = await start(db, { changes: folder({ ...more, "2027-01-08-org.js": `exports.run = db => db.query("CREATE TABLE chg_org (id TEXT PRIMARY KEY, org_id TEXT)");\n` }) }).done;
  const [t] = await rowsOf(db, `SELECT relrowsecurity AS locked, (SELECT COUNT(*)::int FROM pg_trigger WHERE tgrelid = c.oid AND tgname LIKE 'trg_org_change_%') AS n FROM pg_class c WHERE relname = 'chg_org'`);
  ok("§3 a new table gets its org triggers and its lock in the same start", t && t.locked && t.n === 3, t);
  const refused = await withDb(db, async c => { await c.query("SET steward.app_connection = 'on'"); const out = []; for (const s of ["UPDATE schema_changes SET ms = 0", "DELETE FROM schema_changes"]) out.push(await c.query(s).then(() => "allowed", e => e.code)); return out; });
  ok("§3 the app can't edit or remove a line", refused.join() === "23514,23514", refused);
}

async function sameLayout(fresh) {
  const f = await start(fresh, { changes: REAL }).done;
  ok("§4 a new database takes every change in server/db/changes/", f.ok && f.health.waiting === 0 && f.health.ran === 1 + require("../server/db/changeRecord").files().length, f.error || f.health);
  const old = path.join(tmp, "before");
  fs.mkdirSync(old);
  const git = args => execFileSync("git", args, { cwd: HERE, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 30 });
  try { git(["cat-file", "-e", BEFORE + "^{commit}"]); } catch { git(["fetch", "--quiet", "--no-tags", "--depth=1", "origin", BEFORE]); }   // CI's checkout is one commit deep
  fs.writeFileSync(path.join(tmp, "before.tar"), git(["archive", BEFORE, "db.js", "package.json", "server", "shared", "routes", "middleware", "scripts/seed", "scripts/lib"]));
  execFileSync("tar", ["-xf", path.join(tmp, "before.tar"), "-C", old]);
  fs.symlinkSync(path.join(HERE, "node_modules"), path.join(old, "node_modules"));
  const db = await newDb("up");
  const was = await start(db, { root: old }).done;
  ok("§4 the build before FIX-100 makes its database", was.ok, was.error || was.log.slice(-400));
  const up = await start(db, { changes: REAL }).done;
  ok("§4 this build upgrades it", up.ok && up.ran === true && (await lines(db)).some(l => l.name === "baseline"), up.error);
  const L = require("../server/db/layout");
  const [a, b] = [await withDb(fresh, L.read), await withDb(db, L.read)];
  const key = r => `${r.kind} ${r.name} ${r.def}`, inA = new Set(a.map(key)), inB = new Set(b.map(key));
  ok("§4 a new database and an upgraded one have the same layout", a.length > 5000 && L.fingerprint(a) === L.fingerprint(b),
    { onlyNew: a.filter(r => !inB.has(key(r))).slice(0, 4), onlyUpgraded: b.filter(r => !inA.has(key(r))).slice(0, 4) });
  // It can go red: one column, one default, one unfinished index.
  await withDb(db, c => c.query("ALTER TABLE gifts ALTER COLUMN amount SET DEFAULT 7"));
  ok("§4 one changed default changes the fingerprint", L.fingerprint(await withDb(db, L.read)) !== L.fingerprint(a));
}

function refusals() {
  const copy = path.join(tmp, "tree");
  for (const d of ["server/db", "docs/architecture/schema-baseline.json", ...require("../server/db/baselineFiles").outside()]) fs.cpSync(path.join(HERE, d), path.join(copy, d), { recursive: true });
  const { problems } = require("../scripts/ci/schema-changes");
  const D = "server/db/changes/";
  const judge = (files, onMain = {}) => {
    for (const [f, s] of Object.entries(files)) fs.writeFileSync(path.join(copy, f), s);
    try { return problems(copy, onMain).join("\n"); } finally { for (const f of Object.keys(files)) fs.rmSync(path.join(copy, f)); }
  };
  const run = sql => `exports.run = async db => { await db.query(\`${sql}\`); };\n`;
  const X = D + "2027-01-05-x.js";
  // Two suites may fetch in the same second, and git refuses the second while the first holds its lock: that is a wait, not an answer.
  const origin = path.join(tmp, "origin"), shallow = path.join(tmp, "shallow"), g = (cwd, ...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...a], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  fs.mkdirSync(origin); g(origin, "init", "-q"); g(origin, "config", "uploadpack.allowAnySHA1InWant", "true");
  for (const m of ["one", "two", "three"]) g(origin, "commit", "-q", "--allow-empty", "-m", m);
  const sha = g(origin, "rev-parse", "HEAD~2"), event = path.join(tmp, "event.json"), env = { GITHUB_ACTIONS: process.env.GITHUB_ACTIONS, GITHUB_EVENT_PATH: process.env.GITHUB_EVENT_PATH };
  g(tmp, "clone", "-q", "--depth=1", `file://${origin}`, shallow);
  fs.writeFileSync(event, JSON.stringify({ pull_request: { base: { sha } } }));
  const lock = path.join(shallow, ".git", "shallow.lock"); fs.writeFileSync(lock, "");
  spawn("sh", ["-c", 'sleep 2; rm "$1"', "sh", lock], { stdio: "ignore" });
  Object.assign(process.env, { GITHUB_ACTIONS: "true", GITHUB_EVENT_PATH: event });
  let base; try { base = require("../scripts/ci/schema-changes").baseOf(shallow); } finally { for (const k of Object.keys(env)) if (env[k] == null) delete process.env[k]; else process.env[k] = env[k]; }
  ok("§5 the commit it is built on is read though another fetch holds git's lock", base.sha === sha, base);
  ok("§5 the tree as it is passes", judge({}) === "", judge({}));
  ok("§5 a change that only adds passes", judge({ [X]: run("ALTER TABLE donors ADD COLUMN IF NOT EXISTS came_from TEXT NOT NULL DEFAULT ''") + run("ALTER TABLE donors ADD CONSTRAINT came_from_ok CHECK (came_from IS NOT NULL)") }) === "", judge({ [X]: run("ALTER TABLE donors ADD COLUMN IF NOT EXISTS came_from TEXT NOT NULL DEFAULT ''") }));
  ok("§5 a new file in server/db/ddl/ is refused, and told where to go", /server\/db\/ddl\/ is closed.*server\/db\/changes\//.test(judge({ "server/db/ddl/builds/2027-01-05-x.js": run("SELECT 1") })));
  const part = path.join(copy, "server/db/ddl/fix74.js"), text = fs.readFileSync(part, "utf8");
  fs.writeFileSync(part, text + "// one more line\n");
  ok("§5 an edit there is refused", /server\/db\/ddl\/ is closed/.test(problems(copy, {}).join()));
  fs.writeFileSync(part, text);
  for (const [what, sql] of [["drops a table", "DROP TABLE IF EXISTS notes"], ["drops a column", "ALTER TABLE donors DROP COLUMN phone"], ["drops a column", "ALTER TABLE donors DROP phone"],
    ["renames something", "ALTER TABLE donors RENAME COLUMN phone TO tel"], ["changes a column's type", "ALTER TABLE donors ALTER COLUMN phone TYPE INTEGER"],
    ["changes a column's type", "ALTER TABLE donors ALTER phone SET DATA TYPE INTEGER"], ["makes a column required", "ALTER TABLE donors ALTER COLUMN phone SET NOT NULL"],
    ["adds a required column with no default", "ALTER TABLE donors ADD COLUMN came_from TEXT NOT NULL"]]) {
    ok(`§5 refused: ${sql}`, judge({ [X]: run(sql) }).includes(`${X} ${what}`), judge({ [X]: run(sql) }));
  }
  ok("§5 the same with its reason passes", judge({ [X]: "// Safe because: nothing has read this table since the build before last\n" + run("DROP TABLE IF EXISTS chg_old") }) === "");
  ok("§5 a reason with nothing in it does not", judge({ [X]: "// Safe because: \n" + run("DROP TABLE IF EXISTS chg_old") }).includes("drops a table"));
  const SAFE = "// Safe because: nothing has read this since the build before last\n";
  // Saved rows and whole schemas: refused, reason or not.
  for (const sql of ["DELETE FROM gifts", "TRUNCATE gifts", "TRUNCATE TABLE gifts CASCADE", "UPDATE gifts SET amount = 0", "UPDATE ONLY gifts g SET amount = 0", "INSERT INTO chg_x VALUES (1)",
    "MERGE INTO gifts USING x ON true WHEN MATCHED THEN DELETE", "COPY gifts FROM '/tmp/x'", "WITH d AS (DELETE FROM gifts RETURNING id) SELECT 1 FROM d", "DO $$ BEGIN UPDATE gifts SET amount = 0; END $$",
    "DO $$ BEGIN EXECUTE format('UPDATE %I SET amount = 0', 'gifts'); END $$", "CREATE FUNCTION chg_f() RETURNS void AS $f$ DELETE FROM gifts $f$ LANGUAGE sql; SELECT chg_f()", "CREATE FUNCTION chg_f() RETURNS void AS 'SELECT 1' LANGUAGE sql; DO $$ BEGIN DELETE FROM gifts; END $$"]) {
    const said = judge({ [X]: SAFE + run(sql) });
    ok(`§5 refused even with a reason: ${sql.slice(0, 70)}`, said.includes(`${X} writes to saved rows`), said);
  }
  ok("§5 refused even with a reason: DROP SCHEMA", judge({ [X]: SAFE + run("DROP SCHEMA public CASCADE") }).includes("drops a whole schema"));
  // Taking away what a change made: a reason is needed, and is enough.
  for (const [what, sql] of [["drops an index", "DROP INDEX CONCURRENTLY IF EXISTS chg_i"], ["drops a constraint", "ALTER TABLE donors DROP CONSTRAINT IF EXISTS chg_c"], ["drops a trigger", "DROP TRIGGER chg_t ON donors"],
    ["drops a trigger", "CREATE TRIGGER chg_t BEFORE UPDATE ON donors EXECUTE FUNCTION chg_f(); DROP TRIGGER chg_t ON donors"], ["drops a function", "DROP FUNCTION chg_f(TEXT, INTEGER)"], ["drops a view", "DROP VIEW chg_v"],
    ["drops a materialized view", "DROP MATERIALIZED VIEW chg_v"], ["drops a column's default", "ALTER TABLE donors ALTER COLUMN phone DROP DEFAULT"], ["turns off a trigger", "ALTER TABLE gifts DISABLE TRIGGER ALL"]]) {
    const end = "\nexports.outsideTransaction = true;";
    ok(`§5 refused: ${sql}`, judge({ [X]: run(sql) + end }).includes(`${X} ${what}`), judge({ [X]: run(sql) + end }));
    ok("§5   …and passes with a reason", judge({ [X]: SAFE + run(sql) + end }) === "", judge({ [X]: SAFE + run(sql) + end }));
  }
  // What the old script or a start makes would come back.
  for (const sql of ["DROP INDEX uq_gifts_idem", "DROP INDEX IF EXISTS chg_i, idx_gifts_pledge", "DROP TABLE gifts", "ALTER TABLE donors DROP COLUMN phone", "ALTER TABLE donors RENAME COLUMN phone TO tel", "ALTER TABLE gifts RENAME TO presents",
    "ALTER TABLE gifts DROP CONSTRAINT gifts_pkey", "DROP TRIGGER trg_org_demo_sync ON orgs", "DROP FUNCTION steward_audit_append_only()"]) {
    const said = judge({ [X]: SAFE + run(sql) });
    ok(`§5 refused even with a reason, it would come back: ${sql}`, /would come back while the record said it was gone/.test(said), said);
  }
  ok("§5 a name in a variable is refused", /names with a variable/.test(judge({ [X]: SAFE + run("DROP INDEX ${name}") })));
  const layout = "DROP TRIGGER IF EXISTS chg_t ON donors; CREATE TRIGGER chg_t BEFORE INSERT OR UPDATE OF phone OR DELETE ON donors FOR EACH ROW EXECUTE FUNCTION chg_f()";
  for (const sql of [layout, "CREATE TRIGGER chg_t AFTER TRUNCATE ON donors EXECUTE FUNCTION chg_f()", "CREATE TABLE chg_x (id TEXT PRIMARY KEY, d TEXT REFERENCES donors(id) ON UPDATE CASCADE ON DELETE SET NULL)", "ALTER TABLE donors ALTER COLUMN phone DROP NOT NULL",
    "CREATE OR REPLACE FUNCTION chg_f() RETURNS TRIGGER AS $f$ BEGIN UPDATE donors SET phone = NULL; INSERT INTO chg_x VALUES (NEW.id); RETURN NEW; END $f$ LANGUAGE plpgsql; " + layout])
    ok(`§5 layout passes: ${sql.slice(0, 70)}`, judge({ [X]: run(sql) }) === "", judge({ [X]: run(sql) }));
  ok("§5 its own COMMIT is refused", /opens or closes a transaction/.test(judge({ [X]: run("COMMIT") })));
  ok("§5 app code is refused", /requires "\.\.\/\.\.\/shared\/numbers\/money"/.test(judge({ [X]: `const M = require("../../shared/numbers/money");\n` + run("SELECT 1") })));
  ok("§5 making a baseline function again is refused", /makes function steward_audit_append_only again/.test(judge({ [X]: run("CREATE OR REPLACE FUNCTION steward_audit_append_only() RETURNS TRIGGER AS $f$ BEGIN RETURN NEW; END $f$ LANGUAGE plpgsql") })));
  ok("§5 a file with no date is refused", /name it server\/db\/changes\/YYYY-MM-DD/.test(judge({ [D + "001.js"]: run("SELECT 1") })));
  const main = { [X]: run("SELECT 1") };
  ok("§5 a change on main, unchanged, passes", judge(main, main) === "");
  ok("§5 a change on main that is edited is refused", /is on main, so databases have run it, and it won't run again/.test(judge({ [X]: run("SELECT 2") }, main)));
  ok("§5 one that is removed or renamed is refused", /can't be renamed or removed/.test(judge({ [D + "2027-01-06-x.js"]: main[X] }, main)));
}

function statusWords() {
  const { schemaReport } = require("../scripts/ci/status");
  const copy = (buildSha, layout, waiting = 0) => ({ buildSha, schema: { last: "baseline", ran: 1, waiting, layout } });
  const A = "a".repeat(16), B = "b".repeat(16);
  const differ = schemaReport(copy("s1", A), copy("s1", B));
  ok("§6 the same build with two layouts says so", differ.level === "yellow" && differ.detail.startsWith("Staging and production have the same build but different database layouts."), differ);
  ok("§6 the same layout is ok, and two builds are not compared", schemaReport(copy("s1", A), copy("s1", A)).level === "ok" && schemaReport(copy("s1", A), copy("s2", B)).level === null
    && schemaReport(copy("s1", "not yet"), copy("s1", B)).level === null && schemaReport({ buildSha: "s1", schema: null }, copy("s1", B)).level === null);
}

(async () => {
  try {
    // A database whole and empty, copied for the parts that only need one: a start from nothing is the slow step.
    const ready = await newDb("ready");
    const r = await start(ready).done;
    ok("a new database starts", r.ok && r.ran === true, r.error || r.log.slice(-400));
    if (ROOT === HERE) {
      refusals(); statusWords();
      // One at a time: CREATE DATABASE ... TEMPLATE needs the template to itself.
      const copies = {}; for (const w of ["two", "chg", "fresh"]) copies[w] = await newDb(w, ready);
      await Promise.all([failedStep(), twoAtOnce(copies.two), newChanges(copies.chg), sameLayout(copies.fresh)]);
    } else await Promise.all([failedStep(), twoAtOnce(await newDb("two", ready))]);
  } catch (e) { ok("the suite ran to its end", false, e.stack); }
  for (const c of children) c.kill("SIGKILL");
  await withDb(new URL(ADMIN).pathname.slice(1), async c => { for (const db of made) await c.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`); }).catch(e => console.log("cleanup:", e.message));
  fs.rmSync(tmp, { recursive: true, force: true });
  summary();
})();
