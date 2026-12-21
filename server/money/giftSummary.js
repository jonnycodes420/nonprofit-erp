// server/money/giftSummary.js · SPEED-6. EACH PERSON'S GIVING, ADDED UP ONCE, WHEN THE GIFT IS WRITTEN.
//
// donor_gift_summary is a cache of the gifts table. The gifts triggers are its only writer
// (server/db/ddl/builds/2026-12-20-speed6.js, steward_gift_summary_refresh), in the same transaction as the gift. This
// file holds what reads it, the backfill for orgs that were on file before the triggers, and the nightly check that
// proves it equal to the gifts. The gifts table always wins: a row whose day no longer holds is not read (VALID), an org
// still being backfilled is not read (ready), and a row that drifted is fixed and logged as the bug it is.
//
//   LIFETIME_SET     lifetime.js LIFETIME_SET, from the summary (the Donors list's Lifetime order)
//   KEPT_LAST_SET    each person's last kept gift's day on or before a day (peopleCounts.js, the lapse counts)
//   ready(orgId)     the org may be read from the summary
//   backfill()       boot: add up every org that came before the triggers, in batches, under lock_timeout with retry
//   check()          nightly: recompute from gifts, fix and log each row that differs, roll rows whose day has passed
"use strict";
const { query } = require("../../db");
const { pool } = require("../db/pool");   // the raw pool: the backfill and the check hold one session for minutes, as the index builders do
const { MONEY, KEPT, GIFT } = require("../../shared/numbers/money");
const { NOT_CREDIT } = require("./creditTypes");
const { orgTzSql, orgTodaySql } = require("../../shared/numbers/orgTime");
const DDL = require("../db/ddl/builds/2026-12-20-speed6");

// SQL, one placeholder (the org): the org's today, the day MONEY reads (scheduled.js ORG_TODAY).
const ORG_TODAY_OF = `(SELECT to_char(${orgTodaySql(orgTzSql("?"))}, 'YYYY-MM-DD'))`;
// A stored figure holds on day `t` when it was added up on or before `t` and nothing on file changes it by `t`.
const VALID = (s, next, t) => `(${s}.as_of <= ${t} AND (${s}.${next} IS NULL OR ${s}.${next} > ${t}))`;

// lifetime.js LIFETIME_SET from the summary. Two placeholders: the org (its today), then the org. A person with no
// gift row has no summary row, exactly as they had no row in the GROUP BY. OFFSET 0 keeps it a set the planner joins
// whole (hashed): pulled up, it was probed once per person, 29,000 times (110 ms against 50).
const LIFETIME_SET = `(SELECT s.donor_id,
      CASE WHEN ${VALID("s", "money_next", "td.t")} THEN s.money
           ELSE (SELECT SUM(lg.amount) FROM gifts lg WHERE lg.org_id = s.org_id AND lg.donor_id = s.donor_id AND ${MONEY("lg")}) END AS since
    FROM donor_gift_summary s CROSS JOIN (SELECT ${ORG_TODAY_OF} COLLATE "C" AS t) td WHERE s.org_id = ? OFFSET 0)`;

// peopleCounts.js's per-person last kept gift (KEPT, not credit, its day on or before `today`). Placeholders: today,
// today, today, the org. Only people with such a gift, as the GROUP BY gave.
const KEPT_LAST_SET = `(SELECT s.donor_id, s.org_id,
      CASE WHEN ${VALID("s", "kept_next", "?::text COLLATE \"C\"")} THEN s.kept_last
           ELSE (SELECT MAX(LEFT(g.date, 10) COLLATE "C") FROM gifts g WHERE g.org_id = s.org_id AND g.donor_id = s.donor_id
                   AND ${KEPT("g")} AND LEFT(g.date, 10) COLLATE "C" <= ? AND ${NOT_CREDIT("g")}) END AS last_date
    FROM donor_gift_summary s WHERE s.org_id = ? OFFSET 0)`;

// giftCount.js averageCentsByPerson for the whole org, from the summary (Room to give's "usually gives"): Map id -> cents,
// only people with a counted gift. The same rounding: the money in cents, divided by the count.
async function averageCentsAll(q, orgId) {
  const rows = await q(`SELECT s.donor_id,
      CASE WHEN ${VALID("s", "money_next", "td.t")} THEN s.money::text
           ELSE (SELECT COALESCE(SUM(g.amount) FILTER (WHERE ${MONEY("g")}), 0)::text FROM gifts g WHERE g.org_id = s.org_id AND g.donor_id = s.donor_id) END AS money_dollars,
      CASE WHEN ${VALID("s", "money_next", "td.t")} THEN s.gift_count
           ELSE (SELECT COUNT(*) FILTER (WHERE ${GIFT("g")})::int FROM gifts g WHERE g.org_id = s.org_id AND g.donor_id = s.donor_id) END AS n
    FROM donor_gift_summary s CROSS JOIN (SELECT ${ORG_TODAY_OF} COLLATE "C" AS t) td WHERE s.org_id = ?`, [orgId, orgId]);
  return new Map(rows.filter(r => r.n > 0).map(r => [r.donor_id, Math.round(Math.round(Number(r.money_dollars) * 100) / r.n)]));
}

// ── READY ──────────────────────────────────────────────────────────────────
// An org is read from the summary once it has no pending row. Ready never goes back, so it is remembered.
const readyOrgs = new Set();
let off = process.env.GIFT_SUMMARY_OFF === "1";   // a switch for the side-by-side proof; never set in production
async function ready(orgId) {
  if (off || !orgId) return false;
  if (readyOrgs.has(orgId)) return true;
  const [r] = await query(`SELECT NOT EXISTS (SELECT 1 FROM gift_summary_pending WHERE org_id = ?)
                              AND EXISTS (SELECT 1 FROM gift_summary_installed) AS ok`, [orgId]).catch(() => [{ ok: false }]);
  if (r && r.ok) readyOrgs.add(orgId);
  return !!(r && r.ok);
}

// ── BACKFILL ───────────────────────────────────────────────────────────────
const BATCH = Number(process.env.GIFT_SUMMARY_BATCH || 2000);
const pause = n => new Promise(r => setTimeout(r, Math.min(3000, 200 * n)));
async function withRetry(c, sql, params) {
  for (let attempt = 1; ; attempt++) {
    try { return await c.query(sql, params); }
    catch (e) { if ((e.code !== "55P03" && e.code !== "40P01") || attempt >= 20) throw e; await pause(attempt); }   // lock_not_available, deadlock
  }
}
// One batch of one org's people, in its own short transaction.
async function refreshPeople(c, orgId, ids) {
  await c.query("BEGIN");
  try {
    await c.query("SET LOCAL lock_timeout = '2s'");
    const r = await c.query(`SELECT steward_gift_summary_refresh(array_fill($1::text, ARRAY[cardinality($2::text[])]), $2::text[]) AS n`, [orgId, ids]);
    await c.query("COMMIT");
    return Number(r.rows[0].n) || 0;
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
}
async function refreshPeopleRetry(c, orgId, ids) {
  for (let attempt = 1; ; attempt++) {
    try { return await refreshPeople(c, orgId, ids); }
    catch (e) { if ((e.code !== "55P03" && e.code !== "40P01") || attempt >= 20) throw e; await pause(attempt); }
  }
}
// Every person of the org with a gift row, a batch at a time, then the org is ready.
async function backfillOrg(c, orgId) {
  let after = "", n = 0;
  for (;;) {
    const ids = (await c.query(`SELECT DISTINCT donor_id FROM gifts WHERE org_id = $1 AND donor_id > $2 ORDER BY donor_id LIMIT $3`, [orgId, after, BATCH])).rows.map(r => r.donor_id);
    if (!ids.length) break;
    n += await refreshPeopleRetry(c, orgId, ids);
    after = ids[ids.length - 1];
  }
  await withRetry(c, `DELETE FROM gift_summary_pending WHERE org_id = $1`, [orgId]);
  return n;
}
async function backfill({ log = console } = {}) {
  const c = await pool.connect();
  try {
    await c.query("SET lock_timeout = '2s'");
    // Once: every org on file the first time the triggers exist is pending. One process does it (the lock), and an org
    // made after this has had every gift go through the triggers.
    await c.query("BEGIN");
    try {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('speed6-gift-summary-install'))");
      const had = (await c.query("SELECT 1 FROM gift_summary_installed")).rows.length;
      if (!had) {
        await c.query("INSERT INTO gift_summary_pending (org_id) SELECT id FROM orgs ON CONFLICT DO NOTHING");
        await c.query("INSERT INTO gift_summary_installed (id) VALUES (1) ON CONFLICT DO NOTHING");
      }
      await c.query("COMMIT");
    } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
    const t0 = Date.now();
    let orgs = 0, people = 0;
    for (const { org_id } of (await c.query("SELECT org_id FROM gift_summary_pending ORDER BY org_id")).rows) {
      // web and worker both boot: an org another process is adding up is left to it
      const got = (await c.query("SELECT pg_try_advisory_lock(hashtext('speed6-backfill:' || $1)) AS ok", [org_id])).rows[0].ok;
      if (!got) continue;
      try {
        if ((await c.query("SELECT 1 FROM gift_summary_pending WHERE org_id = $1", [org_id])).rows.length) { people += await backfillOrg(c, org_id); orgs++; }
      } finally { await c.query("SELECT pg_advisory_unlock(hashtext('speed6-backfill:' || $1))", [org_id]); }
    }
    if (orgs) log.log(`[gift-summary] backfilled ${orgs} orgs, ${people} people, ${Date.now() - t0} ms`);
    return { orgs, people };
  } finally { c.release(); }
}

// ── THE NIGHTLY CHECK ───────────────────────────────────────────────────────
// For each ready org: the summary recomputed from gifts (the triggers' own AGGREGATE, with today's day), beside what is
// stored. A row whose figures differ on a day it claims to hold is a DRIFT: a writer changed gifts and the summary did
// not follow. It is fixed, and each column is logged with both values. A row that is simply out of its day (a
// scheduled gift came due) is rolled forward and counted, not logged as a fix.

const same = (a, b, col) => (col === "money" ? Math.round(Number(a || 0) * 100) === Math.round(Number(b || 0) * 100) : (a || null) === (b || null));
// One placeholder ($1, the org). Read only: tests/lib/surfacesAgree.js (the truth check) asks it too.
const DRIFT_SQL = `
    WITH k AS (SELECT u.o, u.d, td.t FROM (SELECT g.org_id AS o, g.donor_id AS d FROM gifts g WHERE g.org_id = $1
                 UNION SELECT s.org_id, s.donor_id FROM donor_gift_summary s WHERE s.org_id = $1) u
                 CROSS JOIN (SELECT to_char(${orgTodaySql(orgTzSql("$1"))}, 'YYYY-MM-DD') COLLATE "C" AS t) td),
         a AS (${DDL.AGGREGATE})
    SELECT a.donor_id, a.as_of AS today, a.money::text AS f_money, a.gift_count AS f_gift_count, a.kept_last AS f_kept_last,
           s.donor_id IS NOT NULL AS stored, s.money::text AS s_money, s.gift_count AS s_gift_count, s.kept_last AS s_kept_last,
           COALESCE(${VALID("s", "money_next", "a.as_of")}, false) AS money_holds, COALESCE(${VALID("s", "kept_next", "a.as_of")}, false) AS kept_holds,
           s.as_of AS s_as_of, s.money_next::text AS s_money_next, s.kept_next AS s_kept_next,
           a.money_next AS f_money_next, a.kept_next AS f_kept_next
      FROM a LEFT JOIN donor_gift_summary s ON s.org_id = a.org_id AND s.donor_id = a.donor_id`;
// The rows above, judged: { fix: [[donorId, [[col, stored, fresh], ...]], ...], roll: [donorId, ...] }.
function diffsOf(rows) {
  const fix = [], roll = [];
  for (const r of rows) {
    const diffs = [];
    if (!r.stored) { if (Number(r.f_money) !== 0 || r.f_gift_count || r.f_kept_last) diffs.push(["row", null, "missing"]); }
    else {
      if (r.money_holds && !same(r.s_money, r.f_money, "money")) diffs.push(["money", r.s_money, r.f_money]);
      if (r.money_holds && Number(r.s_gift_count) !== Number(r.f_gift_count)) diffs.push(["gift_count", String(r.s_gift_count), String(r.f_gift_count)]);
      if (r.kept_holds && !same(r.s_kept_last, r.f_kept_last, "kept_last")) diffs.push(["kept_last", r.s_kept_last, r.f_kept_last]);
      // the day each figure next changes is part of the row's claim too
      if (r.money_holds && r.s_as_of === r.today && (r.s_money_next || null) !== (r.f_money_next || null)) diffs.push(["money_next", r.s_money_next, r.f_money_next]);
      if (r.kept_holds && r.s_as_of === r.today && (r.s_kept_next || null) !== (r.f_kept_next || null)) diffs.push(["kept_next", r.s_kept_next, r.f_kept_next]);
    }
    if (diffs.length) fix.push([r.donor_id, diffs]);
    else if (r.stored && (!r.money_holds || !r.kept_holds || r.s_as_of !== r.today)) roll.push(r.donor_id);
  }
  return { fix, roll };
}
async function checkOrg(c, orgId, checkId, log) {
  const rows = (await c.query(DRIFT_SQL, [orgId])).rows;
  const { fix, roll } = diffsOf(rows);
  for (const [id, diffs] of fix) for (const [col, stored, fresh] of diffs) {
    log.error(`[gift-summary] DRIFT ${orgId} ${id} ${col}: stored ${stored} gifts say ${fresh}`);
    await c.query(`INSERT INTO gift_summary_fixes (check_id, org_id, donor_id, col, stored, fresh) VALUES ($1,$2,$3,$4,$5,$6)`, [checkId, orgId, id, col, stored, fresh]);
  }
  const ids = [...fix.map(f => f[0]), ...roll];
  for (let i = 0; i < ids.length; i += BATCH) await refreshPeopleRetry(c, orgId, ids.slice(i, i + BATCH));
  return { people: rows.length, fixed: fix.length, rolled: roll.length, fixes: fix };
}
let last = null;   // the newest check, for /health (healthNow)
async function check({ log = console, orgId = null } = {}) {
  const c = await pool.connect();
  const t0 = Date.now();
  try {
    await c.query("SET lock_timeout = '2s'");
    const [{ id }] = (await c.query(`INSERT INTO gift_summary_checks DEFAULT VALUES RETURNING id`)).rows;
    const orgs = orgId ? [orgId] : (await c.query(`SELECT o.id FROM orgs o WHERE NOT EXISTS (SELECT 1 FROM gift_summary_pending p WHERE p.org_id = o.id) ORDER BY o.id`)).rows.map(r => r.id);
    const out = { checkId: Number(id), orgs: 0, people: 0, fixed: 0, rolled: 0, fixes: [] };
    for (const o of orgs) {
      const r = await checkOrg(c, o, id, log);
      out.orgs++; out.people += r.people; out.fixed += r.fixed; out.rolled += r.rolled;
      out.fixes.push(...r.fixes.map(([donorId, diffs]) => ({ orgId: o, donorId, diffs })));
    }
    out.ms = Date.now() - t0;
    await c.query(`UPDATE gift_summary_checks SET orgs=$2, people=$3, fixed=$4, rolled=$5, ms=$6 WHERE id=$1`, [id, out.orgs, out.people, out.fixed, out.rolled, out.ms]);
    log.log(`[gift-summary] nightly check: ${out.orgs} orgs, ${out.people} people, ${out.fixed} fixed, ${out.rolled} rolled to today, ${out.ms} ms`);
    if (!orgId) last = { at: new Date().toISOString(), orgs: out.orgs, people: out.people, fixed: out.fixed, rolled: out.rolled };
    return out;
  } finally { c.release(); }
}
// /health: the newest whole-fleet check (this process's, or the table's, read at most every five minutes).
let lastRead = 0;
function healthNow() {
  if (Date.now() - lastRead > 5 * 60e3) {
    lastRead = Date.now();
    query(`SELECT ran_at, orgs, people, fixed, rolled FROM gift_summary_checks WHERE orgs > 1 AND ms IS NOT NULL ORDER BY id DESC LIMIT 1`)
      .then(([r]) => { if (r) last = { at: new Date(r.ran_at).toISOString(), orgs: r.orgs, people: r.people, fixed: r.fixed, rolled: r.rolled }; })
      .catch(() => {});
  }
  return last;
}

module.exports = { _forgetReady: (orgId) => readyOrgs.delete(orgId), DRIFT_SQL, diffsOf, averageCentsAll, LIFETIME_SET, KEPT_LAST_SET, ORG_TODAY_OF, VALID, ready, backfill, backfillOrg, check, checkOrg, healthNow,
  _setOff: v => { off = !!v; } };
