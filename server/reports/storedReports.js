// server/reports/storedReports.js · REPORTS-SPEED-1. RETENTION, ANNUAL AND
// SYBUNT, READ FROM A STORED PER-ORG ANSWER.
//
// Each of the three is one grouped pass over every gift the org has, every
// time it is asked (SCALE-3: 1.2 to 2.5 s p95 under the nightly load). Their
// answers now live in the per-org store SCALE-2 built for Home (orgSummary.js,
// org_summary): served while nothing it reads has changed, recomputed on read
// otherwise, and refreshed off the request path by the after-change step
// (orgSummaryRefresh, one per org a moment after a change).
//
// WHAT "NOTHING IT READS HAS CHANGED" MEANS. SCALE-3 tried the store and found
// it worse: every write in the org (a logged call, a score, a task) threw the
// answer away, and the worker recomputed it after each. Now a stored answer
// names the tables it reads (DEPS), and only a change row from one of them
// makes it stale. `donors` is written by nearly every action (a call rescores
// the person), so the reports depend on `donors.people` instead: a change row
// written only when a donor row changes in a column other than the few that
// background work keeps rewriting and none of the three reads (PEOPLE_EXCEPT).
// Any column added to donors later counts, by default.
//
// WHICH ANSWERS ARE STORED. The screen's own asks: Retention with a year mode,
// Annual, SYBUNT and Three-year for a year near today with a year mode, and
// Year over year (SPEED-4: each was a whole pass over the org's gifts per ask,
// 1.6 s p95 on the nightly runner). A fund or campaign filter, a date range,
// an older year or a file computes live, as before.
//
// SPEED-4 · EACH KEY NAMES ITS OWN TABLES (depsFor). Three-year and Year over
// year read fewer tables than the first three, captured the same way (the SQL
// each one sends, every FROM and JOIN): a change to a fund line or a household
// leaves them stored.
//
// THE NIGHTLY PASS (storedReportsNightly). For every org with people: each
// common ask is recomputed through the route, compared byte for byte with the
// stored answer when that one was still current (a difference is logged with
// the org, the ask and the first place they differ), and the fresh answer is
// stored, so the morning's first visit finds it ready.
"use strict";

// LOAD-2: and LYBUNT, the bookkeeper's gifts, Deposits and Non-cash: 900 to 1,160 ms p95 on the nightly load, each worked
// out on the person's request. LYBUNT reads what SYBUNT does. The other three also answer for one calendar month, the
// month close's own ask (isStoredAsk); a file is still made from the rows as they are when she presses Download.
const KEYS = new Set(["retention", "annual", "sybunt", "three-year", "year-over-year", "lybunt", "bookkeeper", "deposits", "non-cash", "by-group"]);
const BY_MONTH = new Set(["bookkeeper", "deposits", "non-cash"]);
// The tables the three read (captured from the SQL each one sends: gifts and
// orgs for all three; Annual's funds, fund lines and campaigns; SYBUNT's
// households, relationships and the import-in-progress note), plus donors.people.
const DEPS = ["gifts", "orgs", "donors.people", "campaigns", "fin_funds", "gift_fund_lines", "households",
  "donor_relationships", "import_recent_jobs", "pledges", "soft_credits"];
// Donor columns that background work rewrites and none of the three reads:
// the score (every call and gift), the stage suggestion, geocoding and photo
// fetching, and the row's own timestamp.
const PEOPLE_EXCEPT = ["wealth_score", "capacity_tier", "score_confidence", "score_last_updated", "score_rationale",
  "updated_at", "suggested_stage", "geocode_key", "geocode_provider", "geocode_status", "geocoded_at", "latitude", "longitude",
  "photo_fetch_error", "photo_fetch_status"];
// SPEED-4: Three-year reads the people's gifts and names, the org, the funds
// its figures join, and an old system's yearly totals (REPORTS-5); Year over
// year only the gifts, the people and the org.
// Giving summary (stored since SCALE-2, every ask without a file) named no
// tables, so every logged call threw it away: 25% of its asks were served
// from the store, and its refresh after each call and gift held the worker's
// report place. It reads the gifts and their fund lines, the people, the
// funds, pledges and their installments, events and the old system's totals
// (captured over each of its asks: a year, a date range, a fund, a campaign),
// and, when nothing of Steward's stands for last year, the old report chosen
// as last year's total (old_report_baselines, its sheet): a branch the capture
// did not reach on the load orgs, caught by reconcile1-checks §baseline.
// LOAD-2: the bookkeeper's file reads the gifts, their people, funds and fund lines, receipt numbers and the deposit
// run each is on (captured over a year and a month); Deposits and Non-cash are that file grouped, with the deposit
// accounts the accounting connection names.
const BOOKKEEPER = ["gifts", "orgs", "donors.people", "fin_funds", "gift_fund_lines", "receipts", "imports"];
const DEPS_OF = {
  "bookkeeper": BOOKKEEPER,
  // FIX-314: and what Stripe paid out, and what it gave back.
  "deposits": [...BOOKKEEPER, "bookkeeping_connections", "processor_payouts", "gift_refund_facts"],
  "non-cash": [...BOOKKEEPER, "bookkeeping_connections", "processor_payouts", "gift_refund_facts"],
  // SPEED-5: Gifts by fund, campaign or giving page: the gifts and their fund lines, the people, and the names.
  "by-group": ["gifts", "orgs", "donors.people", "gift_fund_lines", "fin_funds", "campaigns", "giving_pages"],
  "three-year": ["gifts", "orgs", "donors.people", "fin_funds", "historical_totals", "stored_sheets"],
  "year-over-year": ["gifts", "orgs", "donors.people"],
  "giving-summary": ["gifts", "orgs", "donors.people", "fin_funds", "gift_fund_lines", "historical_totals", "pledges",
    "pledge_installments", "events", "old_report_baselines", "stored_sheets"],
};
// Raise a report's version whenever its answer's shape or rule changes: a kept answer of the build before is then never read.
// A report that isn't here has never changed since answers were kept.
const VERSION = { "giving-summary": "v3", annual: "v2", bookkeeper: "v2", deposits: "v3", "non-cash": "v3", "by-group": "v2" };
const depsFor = (key) => (KEYS.has(key) ? DEPS_OF[key] || DEPS : DEPS_OF[key] || null);
const ALLOWED_QUERY = new Set(["yearMode", "year"]);
// SPEED-5 · NEVER SERVED OUT OF DATE. The other stored reports may be read a moment old, said to be, while they refresh
// (storedServe.js). Gifts by fund is read right after a gift is saved, so a read that finds it changed works it out.
const ALWAYS_NOW = new Set(["by-group"]);
const mayBeStale = (key) => !ALWAYS_NOW.has(key);

// LOAD-2: exactly one calendar month, this year or last, and nothing else asked (so the store holds a few months, never
// a row for every range somebody types).
function isOneMonth(q, nowYear) {
  if (Object.keys(q).sort().join() !== "from,to") return false;
  const m = /^(\d{4})-(\d{2})-01$/.exec(String(q.from));
  if (!m || Number(m[1]) < nowYear - 1 || Number(m[1]) > nowYear + 1 || Number(m[2]) < 1 || Number(m[2]) > 12) return false;
  return String(q.to) === `${m[1]}-${m[2]}-${String(new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate()).padStart(2, "0")}`;
}

// Is this request one of the stored asks? `nowYear` is the server's calendar
// year; a year one either side of it covers every org's fiscal labelling.
function isStoredAsk(req, nowYear = new Date().getUTCFullYear()) {
  const key = req.params && req.params.key;
  if (!KEYS.has(key)) return false;
  const q = req.query || {};
  if (BY_MONTH.has(key) && isOneMonth(q, nowYear)) return true;
  for (const k of Object.keys(q)) if (!ALLOWED_QUERY.has(k) && !(key === "by-group" && k === "groupBy")) return false;
  if (q.groupBy !== undefined && !["funds", "campaigns", "giving_pages"].includes(String(q.groupBy))) return false;
  if (q.yearMode !== undefined && !["fiscal", "calendar"].includes(String(q.yearMode))) return false;
  if (q.year !== undefined) {
    if (key === "retention" || !/^\d{4}$/.test(String(q.year))) return false;
    const y = Number(q.year);
    if (y < nowYear - 1 || y > nowYear + 1) return false;
  }
  return true;
}

// The donors.people change row: one per org per statement, only for rows that
// changed outside PEOPLE_EXCEPT (an insert or a delete always counts). Set-wise
// from the transition tables, like SCALE-2's own trigger.
//
// MONEY-1 item 4: the UPDATE branch joins the old rows to the new ones, and it
// runs through EXECUTE, so it is planned for each statement with that
// statement's row counts. Written inline, PL/pgSQL planned it once per
// database connection and kept that plan: on a connection whose first donors
// update was one person (any profile edit), the join was a nested loop, and an
// import Undo's 25,000-person UPDATE ran it 25,000 x 25,000 times (5,000
// people: 0.9 s on a fresh connection, 72 s on one that had edited a person
// first). GATE-1's shard sat in that UPDATE until its 360 s ran out.
async function installPeopleTrigger(pool) {
  const except = PEOPLE_EXCEPT.map(c => `'${c}'`).join(",");
  await pool.query(`CREATE OR REPLACE FUNCTION steward_note_people_change() RETURNS TRIGGER AS $fn$
    BEGIN
      IF TG_OP = 'INSERT' THEN
        INSERT INTO org_changes (org_key, tbl) SELECT DISTINCT org_id::text, 'donors.people' FROM new_rows WHERE org_id IS NOT NULL;
      ELSIF TG_OP = 'DELETE' THEN
        INSERT INTO org_changes (org_key, tbl) SELECT DISTINCT org_id::text, 'donors.people' FROM old_rows WHERE org_id IS NOT NULL;
      ELSE
        EXECUTE $q$
        INSERT INTO org_changes (org_key, tbl)
          SELECT DISTINCT o, 'donors.people' FROM (
            SELECT n.org_id::text AS o FROM new_rows n LEFT JOIN old_rows d ON d.id = n.id
             WHERE d.id IS NULL OR (to_jsonb(n) - ARRAY[${except}]) IS DISTINCT FROM (to_jsonb(d) - ARRAY[${except}])
            UNION SELECT d.org_id::text FROM old_rows d LEFT JOIN new_rows n ON n.id = d.id WHERE n.id IS NULL
          ) x WHERE o IS NOT NULL$q$;
      END IF;
      RETURN NULL;
    END; $fn$ LANGUAGE plpgsql`);
  const have = new Set((await pool.query(
    `SELECT t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relname = 'donors' AND t.tgname LIKE 'trg_people_change_%'`)).rows.map(r => r.tgname));
  for (const [ev, ref] of [["INSERT", "NEW TABLE AS new_rows"], ["DELETE", "OLD TABLE AS old_rows"],
                           ["UPDATE", "NEW TABLE AS new_rows OLD TABLE AS old_rows"]]) {
    const name = `trg_people_change_${ev.toLowerCase()}`;
    if (have.has(name)) continue;
    await pool.query(`CREATE TRIGGER ${name} AFTER ${ev} ON donors REFERENCING ${ref} FOR EACH STATEMENT EXECUTE FUNCTION steward_note_people_change()`);
  }
}

// The asks the screen makes for an org today: Retention in both year modes,
// Annual, SYBUNT and Three-year for this year and last in either mode, and
// Year over year as the screen asks it (the period chip's year and mode; the
// answer is the same, the key is not).
function commonPaths({ fiscalYear, calendarYear }) {
  const out = [];
  for (const m of ["fiscal", "calendar"]) out.push(`/reports/retention?yearMode=${m}`);
  for (const [m, y] of [["fiscal", fiscalYear], ["calendar", calendarYear]]) out.push(`/reports/year-over-year?year=${y}&yearMode=${m}`);
  for (const k of ["annual", "sybunt", "three-year", "lybunt", "bookkeeper"]) {
    for (const [m, y] of [["fiscal", fiscalYear], ["calendar", calendarYear]]) {
      out.push(`/reports/${k}?year=${y}&yearMode=${m}`, `/reports/${k}?year=${y - 1}&yearMode=${m}`);
    }
  }
  return out;
}

// The stored row's key for a path, as orgSummary.keyFor builds it (perUser false).
function keyForPath(path) {
  const u = new URL(path, "http://x");
  const qs = [...u.searchParams.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("&");
  const v = VERSION[u.pathname.split("/").pop()];
  return `report|*${v ? `:${v}` : ""}|${u.pathname}?${qs}`;
}

async function nightly({ log = console, orgId = null } = {}) {
  const OS = require("../orgs/orgSummary");
  const { query } = require("../../db");
  const { orgReportYear } = require("../../shared/numbers/orgTime");
  const orgs = orgId ? [{ id: orgId }] : await query(
    `SELECT o.id FROM orgs o WHERE o.id = ANY(?::text[]) AND EXISTS (SELECT 1 FROM donors d WHERE d.org_id = o.id AND d.deleted_at IS NULL) ORDER BY o.id`,
    [await require("../orgs/liveOrgs").liveOrgIds(query)]);   // SCALE-5: live orgs only
  const out = { orgs: 0, compared: 0, stored: 0, differences: [] };
  for (const o of orgs) {
    try {
      const [org] = await query(`SELECT * FROM orgs WHERE id = ?`, [o.id]);
      if (!org) continue;
      // The years the route itself calls current (orgTime.orgReportYear, the org's zone and fiscal start).
      const years = { fiscalYear: orgReportYear(org, "fiscal"), calendarYear: orgReportYear(org, "calendar") };
      out.orgs++;
      for (const path of commonPaths(years)) {
        const key = keyForPath(path);
        const [had] = await query(`SELECT org_key, key, path, user_id, body, snap_xmin::text AS snap_xmin, deps, computed_for FROM org_summary WHERE org_key = ? AND key = ?`, [o.id, key]);
        const fresh = await OS.computeFresh({ org_key: o.id, path, user_id: null }).catch(() => null);
        if (!fresh || fresh.status !== 200) continue;
        out.stored++;
        // Compared only with an answer stored for the same org day that nothing has changed since.
        const [now] = await query(`SELECT computed_for FROM org_summary WHERE org_key = ? AND key = ?`, [o.id, key]);
        if (!had || !now || had.computed_for !== now.computed_for || (await OS.changedSince(had))) continue;
        out.compared++;
        if (fresh.body !== had.body) {
          let at = 0; while (at < had.body.length && had.body[at] === fresh.body[at]) at++;
          const d = { org: o.id, path, at, stored: had.body.slice(Math.max(0, at - 40), at + 60), fresh: fresh.body.slice(Math.max(0, at - 40), at + 60) };
          out.differences.push(d);
          log.error(`[stored-reports] DIFFERENCE ${o.id} ${path} at ${at}: stored …${d.stored}… fresh …${d.fresh}…`);
        }
      }
    } catch (e) { log.error(`[stored-reports] ${o.id}: ${e.message}`); }
  }
  log.log(`[stored-reports] nightly: ${out.orgs} orgs, ${out.stored} answers stored, ${out.compared} compared, ${out.differences.length} different`);
  return out;
}

module.exports = { VERSION, KEYS, DEPS, DEPS_OF, depsFor, mayBeStale, PEOPLE_EXCEPT, isStoredAsk, installPeopleTrigger, commonPaths, keyForPath, nightly };
