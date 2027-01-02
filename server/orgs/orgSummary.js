// SCALE-2 · THE PER-ORG SUMMARY.
//
// Home's org-wide figures (impact, stewardship, first touch, the fundraising
// totals, Drift, the giving summary) were recomputed from every gift on every
// visit. With twenty people signed in at once that work queued for the ten
// database connections, and Home took 28 seconds.
//
// Now each of those answers is stored once it is computed, and served from the
// store until something it could depend on changes. "Changes" is decided by the
// database, not by a list of doors: every insert, update or delete on a table
// that carries org_id (and on orgs itself) records one row in org_changes, from
// a statement trigger, in the same transaction as the write. A stored answer
// remembers the oldest transaction still open when its computation began
// (pg_snapshot_xmin). It is served only while no change row for that org has a
// transaction id at or above that mark, so a write that landed during or after
// the computation always forces a fresh one. A stored answer is also for one
// org calendar day only, because "today" moves the figures with nothing new in
// the file.
//
// So the store cannot be stale, whichever door wrote: a gift through any door,
// an import, a webhook, a sweep, a merge, sample data. The after-change step
// and the queue keep it current by recomputing the org's stored answers soon
// after a change, so the next visit finds them ready, and a nightly job
// compares every stored answer with a fresh computation and logs any
// difference.
//
// NIGHTLY-OFF: two holes in that, closed. (1) The answer was stored after it
// had been sent, so the next read could still miss it; now it is stored
// first. (2) Housekeeping deleted change rows below the lowest stored mark,
// but a computation still running holds an older mark, and when it stored
// its answer the change rows that should have stopped it were gone: a stale
// Home for the rest of the day. Now housekeeping raises a per-org FLOOR in the
// same statement that deletes, and an answer marked below its org's floor is
// never stored or served.
"use strict";
const ERASE = require("../erasure/storedAnswers");   // FIX-62: never stored after an erasure it was worked out before
const { query, run } = require("../../db");
const { sql } = require("../db/sql");   // REDTEAM-2
const inProcess = require("../shared/inProcess");

let deps = null;   // { orgTz, orgToday, signInternalToken }
function configure(d) { deps = d; }

const off = () => process.env.ORG_SUMMARY_OFF === "1";
// The flag the refresh and the check set on their own request, so the route
// computes fresh instead of answering from the store.
const FRESH = Symbol.for("steward.orgSummary.fresh");

// Tables whose writes never move a figure a person sees: the queue, sessions,
// logs of calls, and the store itself. Everything else with org_id is watched.
const UNWATCHED = new Set([
  "job_queue", "events_outbox", "user_sessions", "portal_sessions", "supporter_sessions", "oauth_states",
  "api_call_log", "ai_log", "ai_usage", "question_log", "fin_audit_log", "rate_limit_hits",
  "org_changes", "org_summary",
  // Each person's stored Drift answer: derived from gifts, which are watched.
  "donor_drift",
  // SPEED-6: each person's gift summary, kept by the gifts triggers in the gift's own transaction (gifts are watched), and its check's log.
  "donor_gift_summary", "gift_summary_pending", "gift_summary_checks", "gift_summary_fixes",
  // SPEED-7: Room to give's ranks as the worker last worked them out (server/wealth/roomCache.js), derived from watched rows.
  "room_rank_store",
  // INSIGHTS-2: the org's stored Insights, derived from watched rows too.
  "stored_insights", "stored_insights_parts",
  // NUMBERS-6: the nightly check's counts, a log no screen's figure reads.
  "number_checks",
  // FLOWS-19: the daily Re-engage list, derived from watched rows, read only by its own line.
  "reengage_snapshots",
  // SENDS-2: the lists people were shown before a bulk send; no figure reads them.
  "send_plans",
  // FIX-119: the phones a staff member's alerts go to; no figure reads them.
  "push_devices",
]);

function schemaSql() {
  return [
    `CREATE TABLE IF NOT EXISTS org_changes (
       id BIGSERIAL PRIMARY KEY,
       org_key TEXT NOT NULL,
       tbl TEXT NOT NULL,
       xid XID8 NOT NULL DEFAULT pg_current_xact_id(),
       at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
    `CREATE INDEX IF NOT EXISTS idx_org_changes_org_xid ON org_changes (org_key, xid)`,
    `CREATE TABLE IF NOT EXISTS org_summary (
       org_key TEXT NOT NULL,
       key TEXT NOT NULL,
       path TEXT NOT NULL,
       user_id TEXT,
       body TEXT NOT NULL,
       snap_xmin XID8 NOT NULL,
       computed_for TEXT NOT NULL,
       computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
       ms INTEGER,
       PRIMARY KEY (org_key, key))`,
    // A route whose answer turns over at a known moment inside the day (an
    // invite expiring) says when, in res.locals.orgSummaryValidUntil.
    `ALTER TABLE org_summary ADD COLUMN IF NOT EXISTS valid_until TIMESTAMPTZ`,
    // REPORTS-SPEED-1: the tables an answer reads. NULL is every watched table
    // (as before); a list makes a write elsewhere in the org leave it current.
    `ALTER TABLE org_summary ADD COLUMN IF NOT EXISTS deps TEXT[]`,
    // NIGHTLY-OFF: per org, the mark below which change rows may have been
    // deleted (housekeep). An answer marked below it can't be trusted.
    `CREATE TABLE IF NOT EXISTS org_changes_floor (
       org_key TEXT PRIMARY KEY,
       xid XID8 NOT NULL,
       at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
    // FIX-62: the org's last erasure, so an answer worked out before it is not stored after it (server/erasure/storedAnswers.js).
    `ALTER TABLE org_changes_floor ADD COLUMN IF NOT EXISTS erased_xid XID8`,
    `CREATE OR REPLACE FUNCTION steward_note_org_change() RETURNS TRIGGER AS $fn$
     BEGIN
       IF TG_OP = 'INSERT' THEN
         INSERT INTO org_changes (org_key, tbl) SELECT DISTINCT org_id::text, TG_TABLE_NAME FROM new_rows WHERE org_id IS NOT NULL;
       ELSIF TG_OP = 'DELETE' THEN
         INSERT INTO org_changes (org_key, tbl) SELECT DISTINCT org_id::text, TG_TABLE_NAME FROM old_rows WHERE org_id IS NOT NULL;
       ELSE
         INSERT INTO org_changes (org_key, tbl)
           SELECT DISTINCT o, TG_TABLE_NAME FROM (SELECT org_id::text AS o FROM new_rows UNION SELECT org_id::text FROM old_rows) x WHERE o IS NOT NULL;
       END IF;
       RETURN NULL;
     END; $fn$ LANGUAGE plpgsql`,
    // orgs has no org_id: its id is the org.
    `CREATE OR REPLACE FUNCTION steward_note_org_row_change() RETURNS TRIGGER AS $fn$
     BEGIN
       IF TG_OP = 'DELETE' THEN
         INSERT INTO org_changes (org_key, tbl) SELECT DISTINCT id::text, 'orgs' FROM old_rows;
       ELSE
         INSERT INTO org_changes (org_key, tbl) SELECT DISTINCT id::text, 'orgs' FROM new_rows;
       END IF;
       RETURN NULL;
     END; $fn$ LANGUAGE plpgsql`,
  ];
}

// Called LAST in initSchema, so every table the init made is watched. Each
// table gets three statement triggers (a transition table belongs to one event).
async function installTriggers(pool) {
  for (const sql of schemaSql()) await pool.query(sql);
  const tables = (await pool.query(
    `SELECT c.table_name FROM information_schema.columns c
       JOIN information_schema.tables t ON t.table_name = c.table_name AND t.table_schema = c.table_schema
      WHERE c.table_schema = 'public' AND c.column_name = 'org_id' AND t.table_type = 'BASE TABLE'`)).rows
    .map(r => r.table_name).filter(t => !UNWATCHED.has(t));
  const plan = tables.map(t => [t, "steward_note_org_change"]).concat([["orgs", "steward_note_org_row_change"]]);
  const have = new Set((await pool.query(
    `SELECT c.relname || '.' || t.tgname AS k FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE t.tgname LIKE 'trg_org_change_%'`)).rows.map(r => r.k));
  // A table someone later marks unwatched loses its triggers.
  for (const k of have) {
    const [t, name] = k.split(".");
    // REDTEAM-2: both names read from pg_trigger, quoted as names (server/db/sql.js).
    if (UNWATCHED.has(t)) await pool.query(sql`DROP TRIGGER IF EXISTS ${sql.ident(name)} ON ${sql.ident(t)}`.text);
  }
  for (const [t, fn] of plan) {
    for (const [ev, ref] of [["INSERT", "NEW TABLE AS new_rows"], ["DELETE", "OLD TABLE AS old_rows"],
                             ["UPDATE", "NEW TABLE AS new_rows OLD TABLE AS old_rows"]]) {
      const name = `trg_org_change_${ev.toLowerCase()}`;
      if (have.has(`${t}.${name}`)) continue;
      await pool.query(`CREATE TRIGGER ${name} AFTER ${ev} ON "${t}" REFERENCING ${ref}
                          FOR EACH STATEMENT EXECUTE FUNCTION ${fn}()`);
    }
  }
  await require("../reports/storedReports").installPeopleTrigger(pool);   // REPORTS-SPEED-1: donors.people
  return plan.length;
}

// The stored answer's key: the route, its query string in a fixed order, and
// the person when the route's answer depends on who asks.
function keyFor(name, req, perUser, varied = "") {
  const u = new URL(req.originalUrl, "http://x");
  const qs = [...u.searchParams.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`).join("&");
  return `${name}|${perUser ? req.user.userId : "*"}${varied}|${u.pathname}?${qs}`;
}

const stats = { hits: 0, misses: 0, stores: 0, refreshes: 0, checks: 0, differences: 0 };

// REPORTS-SPEED-1 · A CHANGE THAT CAN MOVE THIS ANSWER: a change row for the org
// at or above the answer's mark, from a table the answer reads (every watched
// table when it names none). The one rule for serving, refreshing and checking.
// LOAD-2: an answer may name instead the few tables it does NOT read, each as "!table": every other watched table still
// counts, one added later included, so a name forgotten here costs a recompute and never a stale figure.
const READS_TBL = (deps, tbl) => `(${deps} IS NULL OR CASE WHEN ${deps}[1] LIKE '!%' THEN NOT (('!' || ${tbl}) = ANY(${deps})) ELSE ${tbl} = ANY(${deps}) END)`;
const CHANGED_SINCE = (s) => `EXISTS (SELECT 1 FROM org_changes c WHERE c.org_key = ${s}.org_key AND c.xid >= ${s}.snap_xmin
                                       AND ${READS_TBL(`${s}.deps`, "c.tbl")})`;

// The middleware, placed after requireAuth on a route whose answer is an
// org-wide figure. `perUser` (default true) keeps one stored answer per
// person, for routes whose answer reads the person or their role.
// `vary` (FIX-253): what else about the person the answer turns on (a permission). An answer worked out while they had
// it is another answer, never the one served after it was taken away.
// `stale: false` (FIX-70): an answer that names its tables and is never served out of date: a tax statement's count is
// worked out again on the read that finds it changed.
function cached(name, { perUser = true, when = null, reads = null, ignores = null, stale = true, vary = null } = {}) {
  return async (req, res, next) => {
    try {
      if (off() || !req.user || !req.user.orgId || !deps) return next();
      if (when && !when(req)) return next();
      // ACCESS-2: a portfolio user's answer is theirs, never the org's stored one.
      if (require("../auth/portfolio").isScoped(req.user)) return next();
      const orgId = req.user.orgId;
      const v = vary ? vary(req) : null;   // null: this ask has nothing to vary on, and its key stays as it is
      const key = keyFor(name, req, perUser, v == null ? "" : `:${v}`);
      const today = deps.orgToday(await deps.orgTz(orgId));   // ORG_TZ_SEAM_OK
      if (!req[FRESH]) {
        const hit = await storedNow(orgId, key, today);
        if (hit != null) {
          stats.hits++;
          res.set("X-Org-Summary", "stored");
          res.type("application/json");
          return res.send(hit);
        }
      }
      stats.misses++;
      // POOL-2 item 3: a stored report (one that names the tables it reads) is never computed on the
      // person's request: she reads what is stored, said to be stale, and it refreshes in the background.
      if (reads && (typeof stale === "function" ? stale(req) : stale) && !req[FRESH] && await require("../reports/storedServe").serve({ req, res, orgId, key, today })) return;
      const [{ x, snap }] = await query(`SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS x, pg_current_snapshot()::text AS snap`);
      const t0 = Date.now();
      const json = res.json.bind(res);
      const depList = ignores ? ignores.map(t => `!${t}`) : typeof reads === "function" ? reads(req) : reads;   // REPORTS-SPEED-1: the tables it reads
      // The answer is stored BEFORE it is sent, so a read that follows this
      // one finds it. Never below the org's floor: change rows under it may
      // be gone, so nothing could tell this answer it is stale.
      res.json = (body) => {
        if (res.statusCode !== 200) return json(body);
        query(
          `INSERT INTO org_summary (org_key, key, path, user_id, body, snap_xmin, computed_for, ms, valid_until, deps)
           SELECT ?::text, ?::text, ?::text, ?::text, ?::text, ?::xid8, ?::text, ?::int, ?::timestamptz, ?::text[]
            WHERE ?::xid8 >= COALESCE((SELECT xid FROM org_changes_floor WHERE org_key = ?), '0'::xid8)
              AND ${ERASE.MAY_STORE}
           ON CONFLICT (org_key, key) DO UPDATE SET body = EXCLUDED.body, path = EXCLUDED.path, user_id = EXCLUDED.user_id,
             snap_xmin = EXCLUDED.snap_xmin, computed_for = EXCLUDED.computed_for, computed_at = NOW(), ms = EXCLUDED.ms,
             valid_until = EXCLUDED.valid_until, deps = EXCLUDED.deps
           WHERE org_summary.snap_xmin <= EXCLUDED.snap_xmin`,
          [orgId, key, req.originalUrl, perUser ? req.user.userId : null, JSON.stringify(body), x, today, Date.now() - t0,
           res.locals.orgSummaryValidUntil || null, depList && depList.length ? depList : null, x, orgId, ...ERASE.args(orgId, snap)])
          .then(() => { stats.stores++; }, e => console.error("[org-summary] store", e.message))
          .then(() => json(body));
        return res;
      };
      return next();
    } catch (e) {
      console.error("[org-summary]", e.message);
      return next();
    }
  };
}

// Recompute one stored answer through the route itself, as the person it was
// stored for (an internal token that never leaves this process).
// The stored answer, if it is current: today's, within its valid_until, and
// nothing it reads changed since (POOL-2: storedServe asks this too).
async function storedNow(orgId, key, today) {
  const hit = await query(
    `SELECT s.body FROM org_summary s
      WHERE s.org_key = ? AND s.key = ? AND s.computed_for = ?
        AND (s.valid_until IS NULL OR s.valid_until > NOW())
        AND s.snap_xmin >= COALESCE((SELECT f.xid FROM org_changes_floor f WHERE f.org_key = s.org_key), '0'::xid8)
        AND NOT ${CHANGED_SINCE("s")}`,
    [orgId, key, today]);
  return hit.length ? hit[0].body : null;
}

// REPORTS-7 item 5: many stored answers at once, in ONE statement, each by the same rule as storedNow (today's,
// within its valid_until, nothing it reads changed since). key -> body; a key not current is absent.
async function storedMany(orgId, keys) {
  const out = new Map();
  if (off() || !deps || !keys.length) return out;
  const today = deps.orgToday(await deps.orgTz(orgId));   // ORG_TZ_SEAM_OK
  const rows = await query(
    `SELECT s.key, s.body FROM org_summary s
      WHERE s.org_key = ? AND s.key = ANY(?) AND s.computed_for = ?
        AND (s.valid_until IS NULL OR s.valid_until > NOW())
        AND s.snap_xmin >= COALESCE((SELECT f.xid FROM org_changes_floor f WHERE f.org_key = s.org_key), '0'::xid8)
        AND NOT ${CHANGED_SINCE("s")}`,
    [orgId, keys, today]);
  for (const r of rows) out.set(r.key, r.body);
  return out;
}

async function computeFresh(row) {
  const userId = row.user_id || (await query(
    `SELECT id FROM users WHERE org_id = ? AND deactivated_at IS NULL ORDER BY (role = 'admin') DESC, created_at LIMIT 1`, [row.org_key]))[0]?.id;
  if (!userId) return null;
  const token = await deps.signInternalToken(userId, row.org_key);   // where this answer is kept, which may not be the first organization they joined
  if (!token) return null;
  return inProcess.get(row.path, { headers: { authorization: `Bearer ${token}` }, mark: FRESH });
}

// THE QUEUE KEEPS IT CURRENT. After a change, every answer stored for the org
// today is recomputed off the request path, so the next visit finds it ready.
// SPEED-4: the quickest first (the time each took when it was stored), so the
// most answers are current soonest. The answers that name their tables (the
// stored reports) have a refresh of their own, at once after a change
// (server/reports/storedRefresh.js, `named`); this one, a moment later, does
// the rest. Two refreshes recomputing the same answer side by side took the
// worker's one report place twice over: 7 to 13 s on the 25,000-person org.
// A stored report names the tables it reads; an answer naming only what it ignores (LOAD-2) keeps to the later refresh.
// SPEED-5: an answer that is never served out of date (stale: false) is worked out by the first read after a change
// anyway, so the at-once refresh recomputing it beside that read was the same work twice, at the same moment: the
// Donors counts went from 291 to 368 ms at 30,000 people. They keep to the later refresh, for the visits after.
// REPORTS-9: the numbers beside the report builder's choices are worked out when a group is opened, never after every write.
const READ_ON_ASK = ["people-counts|%", "report-choices|%", "report|%|/reports/by-group?%"];
const ON_ASK = `(s.key LIKE ANY(ARRAY[${READ_ON_ASK.map(k => `'${k}'`).join(", ")}]))`;
const NAMED = `(s.deps IS NOT NULL AND s.deps[1] NOT LIKE '!%' AND NOT ${ON_ASK})`;
async function refreshOrg(orgId, { named = false } = {}) {
  if (off() || !deps) return 0;
  const today = deps.orgToday(await deps.orgTz(orgId));   // ORG_TZ_SEAM_OK
  const rows = await query(
    `SELECT s.org_key, s.key, s.path, s.user_id FROM org_summary s
      WHERE s.org_key = ? AND s.computed_for = ? AND ${named ? "" : "NOT "}${NAMED}
        AND (s.snap_xmin < COALESCE((SELECT f.xid FROM org_changes_floor f WHERE f.org_key = s.org_key), '0'::xid8)
             OR ${CHANGED_SINCE("s")})
      ORDER BY s.ms NULLS LAST, s.key`, [orgId, today]);
  let n = 0, next = 0;
  // SPEED-4: the named answers two at a time (the worker's report lane has two
  // places), and one a read that missed has meanwhile stored fresh is skipped.
  const one = async () => {
    for (let r; (r = rows[next++]);) {
      if (named && (await query(`SELECT 1 FROM org_summary s WHERE s.org_key = ? AND s.key = ? AND s.computed_for = ?
          AND s.snap_xmin >= COALESCE((SELECT f.xid FROM org_changes_floor f WHERE f.org_key = s.org_key), '0'::xid8)
          AND NOT ${CHANGED_SINCE("s")}`, [r.org_key, r.key, today])).length) continue;
      await computeFresh(r).catch(e => console.error("[org-summary] refresh", e.message)); stats.refreshes++; n++;
    }
  };
  await Promise.all(Array.from({ length: named ? 2 : 1 }, one));
  return n;
}
// Called by the after-change step: one waiting refresh per org, a moment
// later, so a burst of changes is one recompute.
function scheduleRefresh(orgId) {
  if (off() || !orgId) return;
  try {
    // SPEED-4: and the stored reports' own refresh, at once (folded: one waiting at most).
    Promise.resolve(require("../reports/storedRefresh").schedule(orgId)).catch(e => console.error("[org-summary] enqueue", e.message));
    require("../jobs/jobQueue").enqueue({ name: "orgSummaryRefresh", orgId, key: `orgSummaryRefresh:${orgId}`, payload: { orgId }, runAfterMs: 2000 })
      .catch(e => console.error("[org-summary] enqueue", e.message));
  } catch (e) { console.error("[org-summary] enqueue", e.message); }
}

// THE NIGHTLY COMPARISON. Every stored answer that is still current is compared,
// byte for byte, with a fresh computation through the same route. A
// difference is logged with the org, the route and the first place the two
// differ; nothing is silently corrected without a line saying so.
async function changedSince(r) {
  return (await query(`SELECT 1 FROM (SELECT ?::text[] AS deps) d, org_changes WHERE org_key = ? AND xid >= ?::xid8 AND ${READS_TBL("d.deps", "tbl")} LIMIT 1`,
    [r.deps || null, r.org_key, r.snap_xmin])).length > 0;
}
// SPEED-6 (server/wealth/roomCache.js): of the tables named, those with a change row for the org at or above xmin, and
// whether the org's change rows were trimmed above xmin (then nothing can be said: below is true).
async function tablesChangedSince(orgKey, xmin, tables) {
  const [r] = await query(`SELECT COALESCE((SELECT f.xid FROM org_changes_floor f WHERE f.org_key = ?), '0'::xid8) > ?::xid8 AS below,
      ARRAY(SELECT DISTINCT c.tbl FROM org_changes c WHERE c.org_key = ? AND c.xid >= ?::xid8 AND c.tbl = ANY(?)) AS tbls`,
    [orgKey, xmin, orgKey, xmin, tables]);
  return { below: !!r.below, tbls: r.tbls || [] };
}
async function checkAll({ log = console, orgId = null } = {}) {
  const rows = await query(`SELECT s.org_key, s.key, s.path, s.user_id, s.body, s.snap_xmin::text AS snap_xmin, s.computed_for, s.valid_until, s.deps,
                                    s.snap_xmin < COALESCE((SELECT f.xid FROM org_changes_floor f WHERE f.org_key = s.org_key), '0'::xid8) AS below_floor
                               FROM org_summary s ${orgId ? "WHERE s.org_key = ?" : ""}`, orgId ? [orgId] : []);
  const out = { compared: 0, differences: [], skipped: 0 };
  for (const r of rows) {
    const today = deps.orgToday(await deps.orgTz(r.org_key));   // ORG_TZ_SEAM_OK
    const stillCurrent = r.computed_for === today && !r.below_floor && !(r.valid_until && new Date(r.valid_until) <= new Date()) && !(await changedSince(r));
    if (!stillCurrent) { out.skipped++; continue; }
    const fresh = await computeFresh(r).catch(() => null);
    if (!fresh || fresh.status !== 200) { out.skipped++; continue; }
    // A write between the read above and the fresh computation makes the two
    // honestly different; only a difference with no change in between counts.
    const changed = await changedSince(r);
    if (changed) { out.skipped++; continue; }
    out.compared++; stats.checks++;
    if (fresh.body !== r.body) {
      let at = 0; while (at < r.body.length && r.body[at] === fresh.body[at]) at++;
      const d = { org: r.org_key, key: r.key, at, stored: r.body.slice(Math.max(0, at - 40), at + 60), fresh: fresh.body.slice(Math.max(0, at - 40), at + 60) };
      out.differences.push(d); stats.differences++;
      log.error(`[org-summary] DIFFERENCE ${r.org_key} ${r.key} at ${at}: stored …${d.stored}… fresh …${d.fresh}…`);
    }
  }
  if (orgId) { await housekeep(orgId); return out; }   // a one-org check (the suite) tidies that org only
  // Housekeeping: answers from an earlier day are never served again, and
  // each org's change rows below its floor can no longer matter.
  await run(`DELETE FROM org_summary WHERE computed_for < ?`, [addDaysUtc(-2)]);
  for (const { org_key } of await query(`SELECT DISTINCT org_key FROM org_changes`)) await housekeep(org_key);
  log.log(`[org-summary] nightly comparison: ${out.compared} compared, ${out.differences.length} different, ${out.skipped} skipped`);
  return out;
}

// One org's housekeeping, in ONE statement: the floor rises to the lowest mark
// of the org's stored answers (or the current mark when it has none), and the
// change rows below it go. A computation still running with an older mark
// can then neither store nor be served (cached, above), so deleting the rows
// that would have stopped it is safe.
async function housekeep(orgId) {
  return run(
    `WITH cut AS (SELECT COALESCE((SELECT MIN(snap_xmin) FROM org_summary WHERE org_key = ?), pg_snapshot_xmin(pg_current_snapshot())) AS x),
          f AS (INSERT INTO org_changes_floor (org_key, xid) SELECT ?, x FROM cut
                ON CONFLICT (org_key) DO UPDATE SET xid = GREATEST(org_changes_floor.xid, EXCLUDED.xid), at = NOW()
                RETURNING xid)
     DELETE FROM org_changes WHERE org_key = ? AND xid < (SELECT xid FROM f)`, [orgId, orgId, orgId]);
}
function addDaysUtc(n) { const d = new Date(Date.now() + n * 86400000); return d.toISOString().slice(0, 10); }

module.exports = { configure, cached, storedNow, storedMany, installTriggers, refreshOrg, scheduleRefresh, checkAll, housekeep, computeFresh, changedSince, tablesChangedSince, stats, FRESH, UNWATCHED };
