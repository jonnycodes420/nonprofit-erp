// server/db/orgScope.js · FIX-99, part 1. WHICH ORGANIZATION A PIECE OF WORK IS FOR, AND WHICH STATEMENTS NEVER SAID.
//
// IT ONLY WATCHES. Nothing here refuses a statement, changes one, or changes an answer. Any error inside it is swallowed
// and counted. DB_WALLS=off turns it off at the next restart.
//
//   forOrg(org, fn)          fn's work is for one organization. A null org names none, and hides whatever was named outside.
//   acrossOrgs("why", fn)    fn's work is meant to cross organizations, and says why.
//   middleware               every request starts with a scope of its own that names nothing;
//   name(org, who)           the door that lets somebody in names it: requireAuth, the API key, the donor portal's session.
//                            A job is named from its queue row, always, by jobQueue.runOne.
//
// Every statement both pools send passes watch() (changeActor.js). Two things are written down:
//   · a statement on a table that has org_id, with nothing named: its place in the code (file, line, table) and how often;
//   · a named statement whose answer holds another organization's row: the place, and one ops alert a day for it.
// A place and a count, never an id, a value or the statement's text. /health says only that it is watching and two counts,
// because /health is public; the list is on /ops (server/admin/unnamedList.js).
//
// What it can't see: a total, a change, or any answer without org_id in it. A zero here is not proof.
"use strict";
const path = require("path");
const { AsyncLocalStorage } = require("async_hooks");

const ON = String(process.env.DB_WALLS || "").trim().toLowerCase() !== "off";
const ROOT = path.join(__dirname, "../..") + path.sep;
const scopes = new AsyncLocalStorage();
// Its own work (reading the catalog, an alert) is nobody's request: it must not carry one's organization or its limits.
const apart = AsyncLocalStorage.snapshot();

const scope = (org, across = null, more = null) => ({ org: org == null || org === "" ? null : String(org), across, ...more });
const forOrg = (org, fn) => scopes.run(scope(org), fn);
function acrossOrgs(why, fn) {
  if (typeof why !== "string" || !why.trim()) throw new Error("acrossOrgs needs its reason in words");
  return scopes.run(scope(null, why), fn);
}
const middleware = (req, res, next) => scopes.run(scope(null), next);
const now = () => scopes.getStore() || null;

// The door has settled who this request is. `userId` is theirs, for the one kind of row that may be another organization's:
// their own (a person's users row stays in the first organization they belonged to). `superAdmin` on /admin or /ops reads
// every organization by design; the same person inside one organization, a support session too, is in that one.
const STAFF_PAGES = /^\/(?:admin|ops)(?:[/?]|$)/;
function name(org, { userId = null, superAdmin = false, url = "" } = {}) {
  const s = scopes.getStore();
  if (!s || !org) return;
  const across = superAdmin && STAFF_PAGES.test(String(url));
  s.org = across ? null : String(org);
  s.across = across ? "Steward's own staff pages" : null;
  s.userId = userId == null ? null : String(userId);
}

// ── Which statements touch a table that has org_id ─────────────────────────────────────────────────────────────────
let tables = null;                 // names, from the catalog: never a typed list
const MEMO_MAX = 5000, TEXT_MAX = 20000;
const memo = new Map();            // a statement's text -> the first such table in it, or null
const NOT_CODE = /'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g;
const TABLE = /\b(?:from|join|into|update|using|truncate(?:\s+table)?)\s+(?:only\s+|lateral\s+)?(?:"?public"?\s*\.\s*)?"?([a-z_][a-z0-9_]*)|,\s*(?:"?public"?\s*\.\s*)?"?([a-z_][a-z0-9_]*)"?\s+(?:as\s+)?[a-z][a-z0-9_]{0,2}\b(?!\s*\()/gi;
function find(text) {
  for (const m of text.replace(NOT_CODE, " ").matchAll(TABLE)) {
    const t = (m[1] || m[2]).toLowerCase();
    if (tables.has(t)) return t;
  }
  return null;
}
function tableIn(text) {
  if (text.length > TEXT_MAX) return find(text.slice(0, TEXT_MAX));   // a long list of values: its table is at the front
  let t = memo.get(text);
  if (t !== undefined) return t;
  t = find(text);
  if (memo.size >= MEMO_MAX) memo.clear();
  memo.set(text, t);
  return t;
}

// The tables, read once the schema is up, and again when the app makes one or adds org_id to one while it runs.
// A read that fails is tried again, a little later each time, until one works: until then nothing is watched, and /health says so.
let source = null, again = null, tries = 0;
const seenLayout = new Set();
async function learn(pool) {
  if (!ON) return;
  if (pool) source = pool;
  try {
    const { rows } = await apart(() => source.query(
      `SELECT c.relname AS t FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'org_id' AND NOT a.attisdropped
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')`));
    if (!rows.length) throw new Error("no table has org_id yet");
    tables = new Set(rows.map(r => r.t));
    memo.clear(); tries = 0;
  } catch (e) { stats.errors++; learnSoon(Math.min(60000, 2000 * 2 ** tries++)); throw e; }
}
function learnSoon(ms) {
  if (again) return;
  apart(() => { again = setTimeout(() => { again = null; learn().catch(() => { /* counted, and set to try again */ }); }, ms); if (again.unref) again.unref(); });
}
const LAYOUT = /^\s*(?:create|alter|do)\b/i;
function noteLayout(text) {
  const key = text.slice(0, 200);
  if (again || seenLayout.has(key)) return;
  if (seenLayout.size < 1000) seenLayout.add(key);
  learnSoon(2000);
}

// ── The place: the nearest line of Steward's own code that isn't the database plumbing ──────────────────────────────
const PLUMBING = /^(?:node_modules\/|server\/db\/(?:orgScope|changeActor|pool|query|jobActor|sql)\.js|server\/shared\/(?:requestLimits|changedTables|pools|reportLane)\.js|server\/jobs\/(?:connectionRule|jobTick)\.js|server\/perf\/)/;
function trace() {
  const was = Error.stackTraceLimit;
  Error.stackTraceLimit = 30;
  try { return new Error(); } finally { Error.stackTraceLimit = was; }   // the text is worked out only if it is read
}
function placeOf(err) {
  for (const l of String(err.stack).split("\n")) {
    const i = l.indexOf(ROOT);
    if (i < 0) continue;
    const m = /^([\w./\\ -]+\.c?js):(\d+)/.exec(l.slice(i + ROOT.length));
    const file = m && m[1].split(path.sep).join("/");
    if (file && !PLUMBING.test(file)) return `${file}:${m[2]}`;
  }
  return "somewhere it could not tell";
}

// ── What is kept ───────────────────────────────────────────────────────────────────────────────────────────────────
const PLACES_MAX = 2000;
const unnamed = new Map(), crossed = new Map();   // "place table" -> { place, table, n }
const stats = { errors: 0 };
let changed = false;
function count(map, place, table) {
  const key = `${place} ${table}`;
  let p = map.get(key);
  if (!p) {
    if (map.size >= PLACES_MAX) return;
    map.set(key, p = { place, table, n: 0 });
  }
  p.n++; changed = true;
}

// ── One ops alert a day for a place, whichever process saw it ──────────────────────────────────────────────────────
let send = null;
const setAlert = fn => { send = typeof fn === "function" ? fn : null; };
const told = new Set();
function tell(place, table) {
  const key = `walls:${new Date().toISOString().slice(0, 10)}:${place} ${table}`;
  if (told.has(key)) return;
  if (told.size > PLACES_MAX) told.clear();
  told.add(key);
  console.error(`[walls] an answer held another organization's rows: ${place} (${table})`);
  apart(() => setImmediate(async () => {
    try {
      if (!send) return;
      const mine = source ? (await source.query("INSERT INTO ops_alert_marks (hour_key) VALUES ($1) ON CONFLICT DO NOTHING", [key]).catch(() => ({ rowCount: 1 }))).rowCount : 1;
      if (mine) await send(`walls ${place} ${table}`, "An answer held another organization's rows",
        `Code working for one organization was given rows that belong to another.\nPlace: ${place}\nTable: ${table}\nNothing was blocked. Tell Claude today. The count is on /ops.`);
    } catch { stats.errors++; }
  }));
}

// ── Every statement ────────────────────────────────────────────────────────────────────────────────────────────────
const CARRIED = Symbol("steward scope");
function note(text) {
  const s = scopes.getStore() || null;
  if (typeof text !== "string" || !tables) return null;
  if (LAYOUT.test(text)) noteLayout(text);
  if (s && s.across) return null;
  if (s && s.org) return { org: s.org, userId: s.userId || null, text, at: trace() };
  const t = tableIn(text);
  if (t) count(unnamed, placeOf(trace()), t);
  return null;
}
// The asker's own row in another organization they belong to. Only a row that carries whose it is can be theirs, so a read of
// the asker selects the id too (server/auth/whoAsks.js, access.js, auth.js).
const theirOwn = (row, c, t) => !!c.userId && ((t === "users" && String(row.id) === c.userId) || (t === "org_memberships" && String(row.user_id) === c.userId));
function check(c, r) {
  try {
    for (const one of Array.isArray(r) ? r : [r]) {
      const rows = one && one.rows;
      if (!rows || !rows.length || !rows[0] || !("org_id" in rows[0])) continue;
      const other = rows.filter(x => x.org_id != null && String(x.org_id) !== c.org);
      if (!other.length) continue;
      const t = tableIn(c.text) || "no table named";
      if (other.every(x => theirOwn(x, c, t))) continue;
      const place = placeOf(c.at);
      count(crossed, place, t);
      tell(place, t);
    }
  } catch { stats.errors++; }
}
// pool.query may wait for a connection and be sent from somebody else's context, so what it is for is settled here, first.
function carry(q) {
  if (!ON) return q;
  try {
    const o = typeof q === "string" ? { text: q } : q;
    if (!o || typeof o.text !== "string") return q;
    o[CARRIED] = { c: note(o.text) };
    return o;
  } catch { stats.errors++; return q; }
}
// send(q, rest) with its answer looked at on the way past. The answer handed on is the same object.
function watch(q, rest, send) {
  if (!ON) return send(q, rest);
  let c = null;
  try { c = q && q[CARRIED] ? q[CARRIED].c : note(typeof q === "string" ? q : q && q.text); } catch { stats.errors++; }
  if (!c) return send(q, rest);
  const i = rest.length - 1, cb = rest[i];
  if (typeof cb === "function") return send(q, [...rest.slice(0, i), function (err, r) { if (!err) check(c, r); return cb.apply(this, arguments); }]);
  const out = send(q, rest);
  return out && typeof out.then === "function" ? out.then(r => { check(c, r); return r; }) : out;
}

const byCount = map => [...map.values()].map(p => ({ ...p })).sort((a, b) => b.n - a.n || a.place.localeCompare(b.place));
const list = () => ({ on: ON, unnamed: byCount(unnamed), crossed: byCount(crossed), errors: stats.errors });
// For /health, which anyone can read: how many places name nothing, and how many answers held another organization's rows.
// "starting" until the tables are known, because nothing is watched before that and two zeros would read as good news.
const health = () => (ON ? { walls: tables ? "watching" : "starting", wallsUnnamed: unnamed.size, wallsCrossed: [...crossed.values()].reduce((n, p) => n + p.n, 0) }
  : { walls: "off", wallsUnnamed: 0, wallsCrossed: 0 });
// Has anything been counted since the last time this was asked? `back`: what was taken could not be saved.
const takeChanged = (back = false) => { const was = changed; changed = back; return was; };

module.exports = { ON, forOrg, acrossOrgs, middleware, name, now, learn, setAlert, carry, watch, list, health, takeChanged, tableIn };
