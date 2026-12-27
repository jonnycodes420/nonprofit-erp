// server/db/changeRecord.js · FIX-100. EVERY DATABASE SAYS WHICH CHANGES IT HAS TAKEN.
//
// Before this, one fingerprint of every file under server/db/ said "this database is up to date". It was saved by part7.js
// before 26 later files had run, so a change that failed after it was skipped for good; and the web server and the worker,
// which start together on a deploy, could both be changing the database at once.
//
// Now a start does this, on one connection, holding one database lock from the first step to the last:
//   1. the baseline: everything in server/db/ddl/, by schema.js's own script. It runs when the newest `baseline` line isn't
//      this build's (baselineFiles.js), and its line is written after its last step, never before;
//   2. the new changes: each file in server/db/changes/ with no line, in name order. "Has it a line" is the only test, so a
//      file merged late with an earlier date still runs. The change and its line are saved in one transaction;
//   3. what runs at every start (schema.js): the org triggers and the database's own lock, so a new table gets both at once.
// A second process waits its turn, says so in its log and on /ready, and then finds nothing left to do. If the first dies,
// its lock goes with its connection.
//
// A line is never edited or removed by the application (a trigger refuses it, as on the audit log).
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const bootGate = require("../jobs/bootGate");
const { APP_NAME } = require("../shared/pools");

const NAME = /^\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.js$/;
const BASELINE = "baseline";
const RETRIES = 40;
const where = { dir: path.join(__dirname, "changes") };   // an object, so the suite can point it at a folder of its own
const sha = text => crypto.createHash("sha256").update(text).digest("hex");
const pause = ms => new Promise(r => setTimeout(r, ms));

// The folder's changes, in the order a start runs them. A file named any other way refuses the start.
function files(dir = where.dir) {
  let names;
  try { names = fs.readdirSync(dir); } catch (e) { if (e.code === "ENOENT") return []; throw e; }
  const js = names.filter(n => n.endsWith(".js")).sort();
  const bad = js.filter(n => !NAME.test(n));
  if (bad.length) throw new Error(`server/db/changes: name each file YYYY-MM-DD-<brief>.js (${bad.join(", ")})`);
  return js.map(n => ({ name: n.slice(0, -3), file: path.join(dir, n), fingerprint: sha(fs.readFileSync(path.join(dir, n), "utf8")) }));
}

// What /health and the ops alert read. Null until this process has had its turn.
let state = { last: null, ran: null, waiting: null, edited: [] };
let hadToWait = false;
const healthNow = () => ({ last: state.last, ran: state.ran, waiting: state.waiting, layout: require("./layout").now() });

// ── one process at a time ───────────────────────────────────────────────────
// Asked again and again rather than waited for inside Postgres: CREATE INDEX CONCURRENTLY waits for every open statement,
// so a process parked in pg_advisory_lock and one building an index would wait for each other.
const TURN = "hashtext('steward'), hashtext('database-changes')";
async function takeTurn(client) {
  for (;;) {
    if ((await client.query(`SELECT pg_try_advisory_lock(${TURN}) AS mine`)).rows[0].mine) break;
    if (!hadToWait) {
      hadToWait = true;
      console.log("[schema] another process is changing the database; waiting for it to finish");
      bootGate.retrying("database", "another process is changing the database");
    }
    await pause(500);
  }
  if (hadToWait) { console.log("[schema] the other process is done; carrying on"); bootGate.retrying("database", null); }
}
const endTurn = client => client.query(`SELECT pg_advisory_unlock(${TURN})`);

// `work` in one transaction. A lock that is busy gives up at once (ddlSession's lock_timeout), so nobody using Steward waits
// behind it: the whole transaction is taken back and tried again.
async function inTransaction(client, work) {
  for (let attempt = 1; ; attempt++) {
    try {
      await client.query("BEGIN");
      await work();
      await client.query("COMMIT");
      return;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      if (e.code !== "55P03" || attempt >= RETRIES) throw e;   // lock_not_available
      await pause(Math.min(5000, 250 * attempt));
    }
  }
}

// ── the record ──────────────────────────────────────────────────────────────
async function makeRecord(client) {
  if ((await client.query(`SELECT to_regclass('public.schema_changes') IS NOT NULL AS there`)).rows[0].there) return;
  await inTransaction(client, async () => {
    await client.query(`CREATE TABLE schema_changes (
      id BIGSERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      ran_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ms INTEGER NOT NULL,
      build TEXT NOT NULL,
      process TEXT NOT NULL)`);
    // One line per change. The baseline has one each time it ran.
    await client.query(`CREATE UNIQUE INDEX schema_changes_once ON schema_changes (name) WHERE name <> '${BASELINE}'`);
    await client.query(`CREATE FUNCTION steward_schema_changes_append_only() RETURNS TRIGGER AS $fn$
      BEGIN
        IF current_setting('steward.app_connection', true) IS DISTINCT FROM 'on' THEN
          RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
        END IF;
        RAISE EXCEPTION 'schema_changes is append-only: % from the application is refused', TG_OP USING ERRCODE = 'check_violation';
      END; $fn$ LANGUAGE plpgsql`);
    await client.query(`CREATE TRIGGER trg_schema_changes_append_only BEFORE UPDATE OR DELETE ON schema_changes
      FOR EACH ROW EXECUTE FUNCTION steward_schema_changes_append_only()`);
  });
}
const readRecord = async client => (await client.query(`SELECT name, fingerprint FROM schema_changes ORDER BY id`)).rows;
function writeLine(client, name, fingerprint, t0) {
  const [proc, build] = APP_NAME.split("@");
  return client.query(`INSERT INTO schema_changes (name, fingerprint, ms, build, process) VALUES ($1, $2, $3, $4, $5)`,
    [name, fingerprint, Math.round(performance.now() - t0), build, proc]);
}

async function runChange(client, c) {
  const mod = require(c.file);
  if (typeof mod.run !== "function") throw new Error("it has no run(db)");
  const t0 = performance.now();
  if (!mod.outsideTransaction) return inTransaction(client, async () => { await mod.run({ query: (sql, params) => client.query(sql, params) }); await writeLine(client, c.name, c.fingerprint, t0); });
  // Safe to run twice (the file's own promise), so a busy lock runs the file again.
  for (let attempt = 1; ; attempt++) {
    try { await mod.run(client); break; }
    catch (e) { if (e.code !== "55P03" || attempt >= RETRIES) throw e; await pause(Math.min(5000, 250 * attempt)); }
  }
  await writeLine(client, c.name, c.fingerprint, t0);
}

const setState = (lines, list, baselineDue) => {
  const known = new Map(lines.map(l => [l.name, l.fingerprint])), changes = [...known.keys()].filter(n => n !== BASELINE);
  state = { last: changes[changes.length - 1] || (known.has(BASELINE) ? BASELINE : null), ran: known.size,
    waiting: list.filter(c => !known.has(c.name)).length + (baselineDue ? 1 : 0),
    edited: list.filter(c => known.has(c.name) && known.get(c.name) !== c.fingerprint).map(c => c.name) };
};

// ddl: schema.js's session. baseline(ddl): the old script. everyStart(ddl): what runs each time, after the changes.
// Returns true when anything ran.
async function bringUpToDate(ddl, { baseline, everyStart }) {
  const client = ddl.client;
  await takeTurn(client);
  try {
    await makeRecord(client);
    const list = files(), mine = require("./baselineFiles").fingerprint();
    let lines = await readRecord(client);
    const newest = lines.filter(l => l.name === BASELINE).pop();
    // The newest line, not any line: after a Roll back the older build's own script runs again, as it always has.
    const old = !newest || newest.fingerprint !== mine || process.env.SCHEMA_INIT_FORCE === "1";
    setState(lines, list, old);
    if (old) {
      console.log("[schema] the baseline (server/db/ddl/) is running");
      const t0 = performance.now();
      await baseline(ddl);
      await writeLine(client, BASELINE, mine, t0);
    }
    const waiting = list.filter(c => !lines.some(l => l.name === c.name));
    for (const c of waiting) {
      console.log(`[schema] ${c.name} is running`);   // before, so a lost connection still leaves its name in the log
      try { await runChange(client, c); }
      catch (e) { throw new Error(`the database change server/db/changes/${c.name}.js failed and will be tried again at the next start: ${e.message}`, { cause: e }); }
      console.log(`[schema] ${c.name} ran`);
    }
    if (old || waiting.length) lines = await readRecord(client);
    setState(lines, list, false);
    // Lines this build has no file for are normal: a Roll back puts an older build on a newer database.
    for (const n of state.edited) console.error(`[schema] CRITICAL: server/db/changes/${n}.js was edited after it ran here. It was not run again; put the file back and write a new change.`);
    await everyStart(ddl);
    return old || waiting.length > 0;
  } finally { await endTurn(client); }
}

// The edited files, to the one place Steward mails Jonathan. The web process says it; the worker's log has it too.
function tellOps(opsAlert) {
  if (!state.edited.length || !opsAlert || process.env.STEWARD_PROCESS === "worker") return null;
  return opsAlert("schema_change_edited", "A database change was edited after it ran",
    `${state.edited.map(n => `server/db/changes/${n}.js`).join(", ")}\nThe file no longer matches what this database ran. Nothing was run again. Put the file back as it was, and write the correction as a new change.`);
}

module.exports = { bringUpToDate, files, healthNow, tellOps, waited: () => hadToWait, where, NAME, BASELINE, TURN };
