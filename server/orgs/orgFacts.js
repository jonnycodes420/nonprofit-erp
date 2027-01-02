// server/orgs/orgFacts.js · FIX-96. WHAT IS TRUE OF THE WHOLE ORGANIZATION IS WORKED OUT WHEN IT CHANGES.
//
// Opening a donor asked about 45 things that have nothing to do with the donor: the organization's settings a few
// columns at a time, its custom field names, its mail types, the giving level nine in ten are below, the marks that say
// whether its stored Insights are still true. The answers were the same on every open until somebody changed something,
// and two of them read every gift and every person to say so.
//
// Now each is kept in this process, and one statement per open asks the organization's change log (org_changes, the one
// server/orgs/orgSummary.js keeps) what has changed since. A fact none of whose tables changed is still true. One whose
// table did is asked again, there and then.
//
//   rows(orgId, ["orgs"], "SELECT timezone FROM orgs WHERE id = ?", [orgId])
//
// RULES
//   · NEVER A TIMER. A fact is true until a table it reads changes, and not a moment past that: the check is read at the
//     start of the open, so a gift saved before the open began is in it. (Insights' mark kept on a timer made opens twice
//     as slow: the mark said one thing and the stored answer another, and the page waited for a rebuild.)
//   · A FACT NAMES EVERY TABLE IT READS. In TEST_MODE each statement is planned once, and a table it reads that is not on
//     its list is an error, as is one the change log does not watch.
//   · NEVER A PERMISSION. Who may see what is asked every time (server/auth/whoAsks.js). `users` is not a table a fact
//     may name; nor are the lists of who must not be mailed, nor anybody's mailbox.
//   · A fact whose answer turns with the day has the day among its values, so tomorrow it is another fact.
//   · Only a donor's page uses it (routes/homeBundle.js opens it). Everywhere else rows() is the plain read.
"use strict";
const { query, inAmbientTransaction, copyRows } = require("../db/query");
const LIMITS = require("../shared/requestLimits");

const NEVER = new Set(["users", "mailbox_connections", "email_suppressions", "kept_address_marks", "mail_blocked"]);
const MAX_ORGS = 300, MAX_FACTS = 80, MAX_CHARS = 64 * 1024;
const NO_CHANGE_IS_THIS_NEW = "18446744073709551615";   // the largest xid8: with nothing kept, there is nothing to ask about
const orgs = new Map();   // org id -> Map(key -> { rows, reads, mark }), the least lately used first
const stats = { kept: 0, asked: 0, checks: 0 };
const off = () => process.env.ORG_SUMMARY_OFF === "1";

function pageOf(orgId) {
  const sc = LIMITS.live(), f = sc && sc.orgFacts;
  return f && orgId != null && f.orgId === String(orgId) && !inAmbientTransaction() ? f : null;
}
// This request opens a page of this organization's.
function open(orgId) {
  const sc = LIMITS.live();
  if (sc && sc.read && !off()) sc.orgFacts = { orgId: String(orgId), check: null };
}

// What is still true, asked once per request. mark: everything committed below it is in any read made from here on
// (pg_snapshot_xmin, as orgSummary.js marks its answers).
async function check(orgId) {
  stats.checks++;
  const held = [...(orgs.get(orgId) || new Map())].map(([key, f]) => ({ key, f, mark: f.mark }));
  const since = held.reduce((m, h) => (m === null || h.mark < m ? h.mark : m), null);
  const [r] = await query(
    `SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS x,
            COALESCE((SELECT f.xid::text FROM org_changes_floor f WHERE f.org_key = ?), '0') AS floor,
            (SELECT jsonb_object_agg(c.tbl, c.xid) FROM (SELECT tbl, MAX(xid)::text AS xid FROM org_changes
              WHERE org_key = ? AND xid >= ?::xid8 GROUP BY tbl) c) AS changed`,
    [orgId, orgId, since === null ? NO_CHANGE_IS_THIS_NEW : String(since)]);
  const mark = BigInt(r.x), floor = BigInt(r.floor), changed = r.changed || {};
  const good = new Map();
  const map = orgs.get(orgId);
  for (const h of held) {
    // Below the floor its change rows may have been cleared away, so nothing can say it is still true.
    if (h.mark >= floor && h.f.reads.every(t => changed[t] === undefined || BigInt(changed[t]) < h.mark)) {
      good.set(h.key, h.f.rows);
      if (mark > h.f.mark) h.f.mark = mark;
    } else if (map && map.get(h.key) === h.f) map.delete(h.key);   // only the one found stale: another open may have kept a newer
  }
  return { mark, floor, good };
}

function keep(orgId, key, fact) {
  const map = orgs.get(orgId) || new Map();
  orgs.delete(orgId);
  orgs.set(orgId, map);   // the latest used last
  if (orgs.size > MAX_ORGS) orgs.delete(orgs.keys().next().value);
  const had = map.get(key);
  if (had && had.mark > fact.mark) return;
  map.delete(key);
  map.set(key, fact);
  if (map.size > MAX_FACTS) map.delete(map.keys().next().value);
}

// `q`: the read to use anywhere but a page (a caller handed one, inside its own transaction perhaps).
async function rows(orgId, reads, sql, args = [], q = query) {
  // Who may see whom (server/auth/portfolio.js visibleSql) is a permission too: a read narrowed by it is never kept.
  if (/\bassigned_to\b/.test(sql)) {
    if (process.env.TEST_MODE === "1") throw new Error(`orgFacts: a read narrowed to who is assigned is never kept: ${sql.replace(/\s+/g, " ").slice(0, 160)}`);
    return q(sql, args);
  }
  for (const t of reads) if (NEVER.has(t)) throw new Error(`orgFacts: ${t} is never kept`);
  const f = pageOf(orgId);
  if (!f) return q(sql, args);
  if (process.env.TEST_MODE === "1") await namesItsTables(reads, sql, args);
  // A check that fails keeps nothing back: the fact is read, as it always was.
  f.check = f.check || check(f.orgId).catch(e => {
    if (!e || e.code !== "request_abandoned") console.error("[org-facts]", e && e.message);
    return null;
  });
  const c = await f.check;
  if (!c) return query(sql, args);
  const key = `${sql}\n${JSON.stringify(args)}`;
  if (c.good.has(key)) { stats.kept++; return copyRows(await c.good.get(key)); }
  stats.asked++;
  const asked = query(sql, args);
  c.good.set(key, asked);   // for the rest of this request, and for a part asking beside this one
  let got;
  try { got = await asked; } catch (e) { c.good.delete(key); throw e; }
  if (c.mark >= c.floor && JSON.stringify(got).length <= MAX_CHARS) keep(f.orgId, key, { rows: got, reads, mark: c.mark });
  return copyRows(got);
}

// ── TEST_MODE: a fact that forgets a table would stay "true" after that table changed. ──
const planned = new Map();
function namesItsTables(reads, sql, args) {
  // One that failed is looked at again: a page the browser left while its plan was read is nobody else's answer.
  if (!planned.has(sql)) planned.set(sql, lookAtPlan(reads, sql, args).catch(e => { planned.delete(sql); throw e; }));
  return planned.get(sql);
}
async function lookAtPlan(reads, sql, args) {
  const said = sql.replace(/\s+/g, " ").slice(0, 160);
  const dark = reads.filter(t => require("./orgSummary").UNWATCHED.has(t));
  if (dark.length) throw new Error(`orgFacts: ${dark.join(", ")} is not in the change log, so it can't be kept: ${said}`);
  const [r] = await query(`EXPLAIN (FORMAT JSON) ${sql}`, args);
  const seen = new Set();
  const walk = n => { if (n["Relation Name"]) seen.add(n["Relation Name"]); for (const k of n.Plans || []) walk(k); };
  walk(r["QUERY PLAN"][0].Plan);
  const unsaid = [...seen].filter(t => !reads.includes(t));
  if (unsaid.length) throw new Error(`orgFacts: this fact reads ${unsaid.join(", ")} and does not say so: ${said}`);
}

module.exports = { open, rows, stats: () => ({ ...stats }) };
