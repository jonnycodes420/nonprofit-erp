// server/auth/portfolio.js · ACCESS-2. STAFF WHO SEE ONLY THE PEOPLE ASSIGNED TO THEM.
//
// One setting per person per org: "Sees: Everyone / Only people assigned to
// them" (users.sees on the home org, org_memberships.sees on a further one,
// server/db/ddl/access2.js). An admin always sees everyone.
//
// ONE PREDICATE. `visiblePeople(user, orgId)` is the only definition of who a
// portfolio user may see: the people they own (donors.assigned_to), and every
// member of a household whose primary person they own. Every list that
// carries people adds it (`visibleSql`); every route that names one person,
// or a record hanging off one, is checked here before the handler runs.
//
// ONE DOOR. requireAuth (auth.js) calls `gate(req)` for a portfolio user on
// every request, after the route has matched (req.route, req.params), so:
//   - a route this file's declarations (portfolioRoutes.js) do not open is a
//     404, including every route added after today;
//   - a path parameter naming a person, a gift, a note, a task, a pledge, a
//     household or a relationship outside the portfolio is a 404;
//   - a write whose body names such a person (donor_id, ids, household_id…)
//     is a 404.
// 404, never 403: someone outside the portfolio behaves as if they don't
// exist, so asking can't tell you they do.
"use strict";
const { query } = require("../../db");
const R = require("./portfolioRoutes");

const NOT_FOUND = { error: "not_found", message: "Not found." };
const CLOSED = { error: "not_found", scope: "portfolio", message: "This isn't part of what you see in Steward." };
const NO_EXPORT = { error: "export_off", message: "Export is turned off for your account. Ask your admin if you need a file." };
const NOBODY = "portfolio_nobody_0000000000000000";
const SAFE_ID = /^[A-Za-z0-9_.:-]{1,128}$/;

// ── WHO THIS USER IS IN THIS ORG ───────────────────────────────────────────
// The live row, never the token: the home org's on users, a further org's on
// its membership. { sees, canExport, canWealth }.
// strict (FIX-119): a sender with nobody at the desk to notice. A read that fails, or finds no row, throws; it never means "everyone".
async function accessFor(userId, orgId, { strict = false } = {}) {
  const none = value => e => { if (strict) throw e; return value; };
  if (!userId) return { sees: "everyone", canExport: true, canWealth: true, canMajorGifts: false };
  const u = await require("./whoAsks").whoAsks(userId).catch(none(null));
  let row = u;
  if (u && orgId && String(u.org_id) !== String(orgId)) {
    [row] = await query(`SELECT sees, can_export, can_wealth FROM org_memberships
                          WHERE user_id = ? AND org_id = ? AND revoked_at IS NULL`, [String(userId), String(orgId)]).catch(none([]));
  }
  if (strict && !row) throw new Error("what this person may see could not be read");
  return {
    sees: row && row.sees === "assigned" ? "assigned" : "everyone",
    canExport: !row || row.can_export !== false,
    canWealth: !row || row.can_wealth !== false,
    // ACCESS-4: the Major gifts tick (prospect.canSee's rule): the home org's row; in a further org only an admin has it.
    canMajorGifts: !!(u && row === u && u.can_major_gifts),
  };
}

// Is this request's user limited to their portfolio? Admins never are.
function isScoped(user) {
  return !!(user && user.portfolio && user.portfolio.sees === "assigned" && user.role !== "admin");
}

// ── THE ONE PREDICATE ──────────────────────────────────────────────────────
// visiblePeople(user, orgId) → null when they see everyone, or
// { sql(alias), args } — a WHERE fragment over a donors row and its arguments.
function visiblePeople(user, orgId) {
  if (!isScoped(user)) return null;
  const id = String(user.userId || ""), uid = SAFE_ID.test(id) ? id : NO_USER;
  return { sql: THEIRS, few: THEIRS_FEW, args: [uid, String(orgId || ""), uid], userId: uid, orgId };
}
// The rule's text. REDTEAM-2: it is the same for everybody; only the arguments say who is asking.
const NO_USER = "!nobody";   // no account has this id, so an id that isn't one owns nobody
function THEIRS(a = "donors") {
  return `(${a}.assigned_to = ? OR ${a}.household_id IN (SELECT hh.id FROM households hh
          JOIN donors hp ON hp.id = hh.primary_donor_id AND hp.org_id = hh.org_id
         WHERE hh.org_id = ? AND hp.assigned_to = ?))`;   // the org as an argument: the households are read once, not once a person
}
// The same rule read a person at a time, for a handful of people. Same arguments.
function THEIRS_FEW(a = "donors") {
  return `(${a}.assigned_to = ? OR EXISTS (SELECT 1 FROM households hh JOIN donors hp ON hp.id = hh.primary_donor_id AND hp.org_id = hh.org_id
         WHERE hh.id = ${a}.household_id AND hh.org_id = ? AND hp.assigned_to = ?))`;
}

// The fragment for one query: " AND (…)" and its args, or empty for everyone.
function visibleSql(req, alias = "donors") {
  const v = visiblePeople(req && req.user, req && req.user && req.user.orgId);
  if (!v) return { sql: "", args: [], scoped: false };
  // `household(column)`: the household it names is theirs (HOUSEHOLDS below), for a list that reads or matches one. `of(alias)`: the same for a second person in the query.
  return { sql: ` AND ${v.sql(alias)}`, args: v.args.slice(), scoped: true, user: req.user, household: column => householdSql(req.user, req.user.orgId, column), of: a => ({ sql: ` AND ${v.sql(a)}`, args: v.args.slice() }) };
}

// Of these person ids (in this org), the ones the user may NOT see: everyone the
// predicate doesn't answer a plain yes for, so this and every list agree (FIX-230).
// IS NOT TRUE, so a column left empty on the row is a no.
async function hiddenOf(user, orgId, ids) {
  const v = visiblePeople(user, orgId);
  const list = [...new Set((ids || []).map(String).filter(Boolean))];
  if (!v || !list.length) return [];
  const rows = await query(`SELECT d.id FROM donors d WHERE d.org_id = ? AND d.id = ANY(?) AND ${v.sql("d")} IS NOT TRUE`,
    [orgId, list, ...v.args]);
  return rows.map(r => r.id);
}
// For another table's rows: true where the person a column names is one they may not see.
const hiddenPersonSql = (v, idColumn) => ({ sql: `(${idColumn} IS NOT NULL AND ${idColumn} IN (SELECT d.id FROM donors d WHERE d.org_id = ? AND ${v.sql("d")} IS NOT TRUE))`,
  args: [String(v.orgId || ""), ...v.args] });   // the people are read once, not once a row
async function mayOpen(req, donorId) {
  return !(await hiddenOf(req.user, req.user.orgId, [donorId])).length;
}

// ── HOUSEHOLDS (FIX-232) ───────────────────────────────────────────────────
// A household is theirs only when everybody in it is, the person it is named for included. Otherwise their own person
// reads exactly as somebody in no household, on every surface, and nothing says why. This is the one place that is
// worked out: the household's own door (recordHidden), every list, sentence, file and answer asks here.
// The households that are theirs, as a list of ids: over the whole org, or (`some`) only the ones an id array names.
// The people are read once and each household judged once, never a household at a time.
function theirHouseholds(v, orgId, some = null) {
  const only = c => (some ? ` AND ${c} = ANY(?::text[])` : "");
  const one = some ? [some] : [];
  return { sql: `SELECT hin.hid FROM (SELECT hx.household_id AS hid, hx.id AS pid FROM donors hx WHERE hx.org_id = ? AND hx.household_id IS NOT NULL${only("hx.household_id")}
           UNION ALL SELECT hy.id, hy.primary_donor_id FROM households hy WHERE hy.org_id = ?${only("hy.id")}) hin
         JOIN donors hm ON hm.id = hin.pid AND hm.org_id = ? GROUP BY hin.hid HAVING bool_and(${(some ? v.few : v.sql)("hm")} IS TRUE)`,
    args: [orgId, ...one, orgId, ...one, orgId, ...v.args] };
}
// " the household this column names is theirs", for a list; null for somebody who sees everyone.
function householdSql(user, orgId, column) {
  const v = visiblePeople(user, orgId);
  if (!v) return null;
  return { sql: HOUSEHOLD_THEIRS(column), args: theirHouseholds(v, String(orgId || "")).args };
}
function HOUSEHOLD_THEIRS(column) {
  return `(${column} IS NOT NULL AND ${column} IN (${theirHouseholds({ sql: THEIRS, few: THEIRS_FEW, args: [] }, "").sql}))`;
}
// Of these household ids, the ones that are theirs, in one read.
async function ownHouseholds(user, orgId, ids) {
  const list = [...new Set((ids || []).filter(Boolean).map(String))];
  const v = visiblePeople(user, orgId);
  if (!v || !list.length) return new Set(list);
  const t = theirHouseholds(v, String(orgId || ""), list);
  return new Set((await query(t.sql, t.args)).map(r => r.hid));
}
const ownHousehold = async (user, orgId, id) => (await ownHouseholds(user, orgId, [id])).has(String(id || ""));
// Of these people, the ones whose household isn't theirs: read on their own (shared/numbers/mayAsk.js). Null for who sees everyone.
async function apart(user, orgId, ids) {
  const v = visiblePeople(user, orgId), list = [...new Set((ids || []).filter(Boolean).map(String))];
  if (!v) return null;
  const rows = list.length ? await query("SELECT id, household_id FROM donors WHERE org_id = ? AND id = ANY(?::text[]) AND household_id IS NOT NULL", [orgId, list]) : [];
  const theirs = await ownHouseholds(user, orgId, rows.map(d => d.household_id));
  const out = new Set(rows.filter(d => !theirs.has(d.household_id)).map(d => d.id));
  // A stored answer is as old as the day it was worked out, and a household can change after it. `counted` (person -> the ids
  // their stored answer was worked out from) adds everybody whose answer counts a person who isn't a plain yes today.
  out.andCounted = async counted => {
    const all = [...new Set([...counted.values()].flat())], also = new Set(out);
    if (!all.length) return also;
    const seen = new Set((await query(`SELECT d.id FROM donors d WHERE d.org_id = ? AND d.id = ANY(?::text[]) AND ${v.few("d")}`, [orgId, all, ...v.args])).map(r => r.id));
    for (const [id, from] of counted) if (from.some(x => !seen.has(x))) also.add(id);
    return also;
  };
  return out;
}
// Everybody this limited user may see, by id.
async function everybodyOf(user, orgId) {
  const v = visiblePeople(user, orgId);
  return (await query(`SELECT d.id FROM donors d WHERE d.org_id = ? AND ${v.sql("d")}`, [orgId, ...v.args])).map(r => r.id);
}
// These people, one whose household isn't theirs reading as somebody in none.
async function asSeen(user, orgId, rows) {
  if (!isScoped(user) || !rows.some(d => d.household_id)) return rows;
  const theirs = await ownHouseholds(user, orgId, rows.map(d => d.household_id));
  return rows.map(d => (d.household_id && !theirs.has(d.household_id) ? { ...d, household_id: null } : d));
}

// ── RECORDS THAT HANG OFF A PERSON ─────────────────────────────────────────
// (A household and a task answer by their own rules, above and below.)
// kind → the SQL that names the person (or people) a record belongs to, in
// this org. A record that isn't found in the org passes the gate: the route
// answers its own 404, the same as for anyone.
const RECORD_PEOPLE = {
  donor:        `SELECT id AS p FROM donors WHERE id = ? AND org_id = ?`,
  gift:         `SELECT donor_id AS p FROM gifts WHERE id = ? AND org_id = ?`,
  interaction:  `SELECT donor_id AS p FROM interactions WHERE id = ? AND org_id = ?`,
  pledge:       `SELECT donor_id AS p FROM pledges WHERE id = ? AND org_id = ?`,
  thread:       `SELECT donor_id AS p FROM threads WHERE id = ? AND org_id = ?`,
  relationship: `SELECT donor_id_a AS p FROM donor_relationships WHERE id = ? AND org_id = ?
                 UNION ALL SELECT donor_id_b AS p FROM donor_relationships WHERE id = ? AND org_id = ?`,
};
// FIX-230: a product states its own kind of record (server/atlas/whose.js): the SQL for its people, and for who made it
// when it belongs to whoever made it. The door names no product's table.
const RECORD_MAKER = {};
function registerRecord(kind, { people, maker }) {
  if (RECORD_PEOPLE[kind] || kind === "household" || kind === "task") throw new Error(`portfolio: ${kind} is registered twice`);
  RECORD_PEOPLE[kind] = people;
  if (maker) RECORD_MAKER[kind] = maker;
}
// FIX-232: a record the database can't name the people of in one read (a deleted row's copy, server/donors/trashWhose.js): the
// product's own rule, asked as (user, orgId, id) → true when it is hidden from them.
const RECORD_RULE = {};
function registerRule(kind, hidden) { RECORD_RULE[kind] = hidden; }
// FIX-232: a product says itself whether one of its records opens for whoever asks (every account, not only a portfolio's).
const RECORD_OPEN = {};
const registerOpen = (kind, open) => { RECORD_OPEN[kind] = open; };
const recordOpen = async (req, kind, id) => !!RECORD_OPEN[kind] && RECORD_OPEN[kind](req, id);
async function peopleOf(kind, id, orgId) {
  const sql = RECORD_PEOPLE[kind];
  if (!sql) return null;
  const args = (sql.match(/\?/g) || []).length === 4 ? [id, orgId, id, orgId] : [id, orgId];
  return (await query(sql, args)).map(r => r.p);
}

// ── TASKS (FIX-232) ────────────────────────────────────────────────────────
// A task can be about a person, a household, both or neither. It is theirs when its person is, and its household is; a
// task about neither is theirs when it is assigned to them or they made it. The door, the list, its counts, several at
// once, the undo of that, and the morning email all read this. " the task `t` is theirs"; null for who sees everyone.
function taskSql(user, orgId, t = "t") {
  const v = visiblePeople(user, orgId);
  if (!v) return null;
  const h = householdSql(user, orgId, `${t}.household_id`), uid = String(user.userId || "");
  return { sql: `((${t}.donor_id IS NULL OR ${t}.donor_id IN (SELECT dt.id FROM donors dt WHERE dt.org_id = ? AND ${v.sql("dt")}))
      AND (${t}.household_id IS NULL OR ${h.sql})
      AND (${t}.donor_id IS NOT NULL OR ${t}.household_id IS NOT NULL OR ${t}.assigned_to = ? OR ${t}.created_by = ?))`,
    args: [String(orgId || ""), ...v.args, ...h.args, uid, uid] };
}
const taskRows = where => `SELECT t.id FROM tasks t WHERE t.org_id = ? AND ${where}`;
// " the task this column names is theirs", for another product's list.
function taskIdSql(user, orgId, column) {
  const r = taskSql(user, orgId);
  return r && { sql: `${column} IN (${taskRows(r.sql)})`, args: [orgId, ...r.args] };
}
// Of these task ids, the ones on file that are not theirs. `given`: once they own them, when a task about nobody shows.
async function hiddenTasks(user, orgId, ids, { given = false } = {}) {
  const r = taskSql(user, orgId), list = [...new Set((ids || []).filter(Boolean).map(String))];
  if (!r || !list.length) return [];
  return (await query(taskRows(`t.id = ANY(?::text[]) AND ${r.sql} IS NOT TRUE${given ? " AND (t.donor_id IS NOT NULL OR t.household_id IS NOT NULL)" : ""}`), [orgId, list, ...r.args])).map(x => x.id);
}

// Of these task ids, the ones on file that are theirs.
async function ownTasks(user, orgId, ids) {
  const r = taskSql(user, orgId) || { sql: "TRUE", args: [] };
  return new Set((await query(taskRows(`t.id = ANY(?::text[]) AND ${r.sql} IS TRUE`), [orgId, (ids || []).map(String), ...r.args])).map(x => x.id));
}
const recordOnFile = async (kind, id, orgId) => ((await peopleOf(kind, String(id), orgId)) || []).length > 0;

async function recordHidden(user, orgId, kind, id) {
  if (id === undefined || id === null || id === "" || !isScoped(user)) return false;
  if (kind === "household") return !(await ownHousehold(user, orgId, id));
  if (kind === "task") return (await hiddenTasks(user, orgId, [id])).length > 0;
  if (RECORD_RULE[kind]) return !!(await RECORD_RULE[kind](user, orgId, id));
  if (!RECORD_PEOPLE[kind]) return true;   // nobody says whose it is: closed
  if (RECORD_MAKER[kind]) {
    const [r] = await query(RECORD_MAKER[kind], [String(id), orgId]);
    if (r && String(r.who) !== String(user.userId)) return true;
  }
  const named = await peopleOf(kind, String(id), orgId), people = named.filter(Boolean);
  // On file with nobody named on it (a gift or a note whose person was left empty): theirs only when it says who made it, and that was them.
  if (!people.length) return named.length > 0 && !RECORD_MAKER[kind];
  return (await hiddenOf(user, orgId, people)).length > 0;
}

// ── BODY: the people a write names ─────────────────────────────────────────
// Every key that names a person, a household or a record, in any spelling,
// at any depth up to three. `ids` means what the route's declaration says.
const BODY_KEYS = {
  donorid: "donor", donorids: "donor", personid: "donor", personids: "donor", peopleids: "donor",
  primarydonorid: "donor", relateddonorid: "donor", softcreditdonorid: "donor", donorida: "donor",
  donoridb: "donor", memberids: "donor", recipientids: "donor", matcheddonorid: "donor",
  creditdonorid: "donor", matchid: "donor", targetid: "donor", keepid: "donor", mergeid: "donor", mergeids: "donor",
  primaryid: "donor", secondaryid: "donor", keptid: "donor", mergedid: "donor", attendeeids: "donor",
  householdid: "household", giftid: "gift", giftids: "gift", pledgeid: "pledge",
  interactionid: "interaction", taskid: "task", taskids: "task",
};
function bodyRefs(body, idsKind, out = [], depth = 0) {
  if (!body || typeof body !== "object" || depth > 3) return out;
  for (const [k, v] of Object.entries(body)) {
    const norm = k.toLowerCase().replace(/[^a-z]/g, "");
    const kind = norm === "ids" ? idsKind : BODY_KEYS[norm];
    const vals = Array.isArray(v) ? v : [v];
    if (kind) for (const x of vals) if (typeof x === "string" || typeof x === "number") out.push([kind, String(x)]);
    if (v && typeof v === "object") for (const x of vals) if (x && typeof x === "object") bodyRefs(x, idsKind, out, depth + 1);
  }
  return out;
}

const WRITE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// ── THE GATE ───────────────────────────────────────────────────────────────
// null to go on, or { status, body } to refuse. Called by requireAuth for a
// portfolio user only, after the route matched.
async function gate(req) {
  const routePath = req.route && req.route.path;
  const decl = R.declarationFor(req.method, routePath);
  // A surface closed to them: 404, marked so the app's boot can fall back the
  // way it does for the coordinator (it names a page, never a person).
  if (!decl || decl.cls === "closed") return { status: 404, body: CLOSED, why: "closed" };
  const p = req.user.portfolio || {};
  // ACCESS-3: export is a capability (the Campaign cabinet preset turns it off),
  // not a person scope, so it is refused as one: 403, saying why. It names no
  // person, so it can't tell anyone who exists.
  if (!p.canExport && R.isExport(req.method, routePath)) return { status: 403, body: NO_EXPORT, why: "export" };
  const orgId = req.user.orgId;
  // Path parameters.
  for (const [name, val] of Object.entries(req.params || {})) {
    const kind = R.paramKind(routePath, name, decl);
    if (kind === null) continue;
    if (kind === undefined) return { status: 404, body: NOT_FOUND, why: `undeclared param ${name}` };   // fail closed
    // Someone outside the portfolio is asked about as an id that can't exist,
    // so the ROUTE answers its own not-found, the very answer it gives for
    // nobody at all (and for another org's id, which the tenant matrix holds
    // to 404). Nothing in the answer can tell "hidden" from "not there".
    if (await recordHidden(req.user, orgId, kind, val)) req.params[name] = NOBODY;
  }
  // The body of a write, and a read's query string, naming a person.
  const refs = bodyRefs(req.query, decl.ids || "donor");
  if (WRITE.has(req.method)) bodyRefs(req.body, decl.ids || "donor", refs);
  for (const [kind, id] of refs) {
    if (await recordHidden(req.user, orgId, kind, id)) return { status: 404, body: NOT_FOUND, why: `body ${kind}` };
  }
  return null;
}

// The flag the app keeps (a sign-in answer's user.portfolio): does this
// person see only their own people in this org?
async function flagFor(userId, orgId) {
  if (!userId || !orgId) return false;
  const role = await require("./access").liveRoleIn(userId, orgId);
  return isScoped({ userId, orgId, role, portfolio: await accessFor(userId, orgId) });
}

// ── WHAT THE APP MAY ASK (ACCESS-2B) ───────────────────────────────────────
// Every route open to this portfolio user, as [method, pattern over a real
// path], built from the live router and the declarations, so the app's list
// and the gate are one list. The app asks nothing outside it.
const toPattern = p => "^" + String(p).split("/").map(seg =>
  seg.startsWith(":") ? "[^/]+" : seg === "*" ? ".*" : seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("/") + "/?$";
let ROUTES = null;
function liveRoutes(app) {
  if (ROUTES) return ROUTES;
  const router = (app && app._router) || (app && app.router) || null;
  const flatten = st => st.flatMap(l =>
    !l.route && l.name === "router" && (l.slash === true || (l.regexp && l.regexp.fast_slash)) && l.handle && l.handle.stack
      ? flatten(l.handle.stack) : [l]);
  const out = [];
  for (const layer of flatten((router && router.stack) || [])) {
    if (!layer.route || typeof layer.route.path !== "string") continue;
    // A route behind no sign-in (public) never meets the gate, so it is open.
    const authed = layer.route.stack.some(l => /^requireAuth/.test((l.handle && l.handle.name) || ""));
    for (const m of Object.keys(layer.route.methods).filter(x => x !== "_all")) out.push([m.toUpperCase(), layer.route.path, authed]);
  }
  ROUTES = out;
  return out;
}
// Every route, in the router's own order, with whether it is open to them:
// [method, pattern, open]. A real path is answered by the FIRST route that
// matches it (Express's rule), so /donors/birthdays-near is that route, not
// /donors/:id; the app and isOpenPath both read the list that way.
function openRoutes(app, user) {
  const p = (user && user.portfolio) || {};
  return liveRoutes(app).map(([m, path, authed]) => [m, toPattern(path), !authed || openFor(p, m, path)]);
}
const openFor = (p, m, path) => { const d = R.declarationFor(m, path); return !!(d && d.cls !== "closed" && (p.canExport !== false || !R.isExport(m, path))); };
let PATTERNS = null;
function isOpenPath(app, user, method, realPath) {
  PATTERNS = PATTERNS || liveRoutes(app).map(([m, path, authed]) => [m, path, authed, new RegExp(toPattern(path))]);
  const bare = String(realPath || "").split("?")[0];
  const hit = PATTERNS.find(([m, , , re]) => m === method && re.test(bare));
  if (!hit) return false;
  return !hit[2] || openFor((user && user.portfolio) || {}, method, hit[1]);
}

module.exports = { everybodyOf, THEIRS, HOUSEHOLD_THEIRS, flagFor, openRoutes, isOpenPath, toPattern, accessFor, isScoped, visiblePeople, visibleSql, hiddenPersonSql, registerRecord, registerRule, registerOpen, recordOpen, hiddenOf, householdSql, ownHouseholds, ownHousehold, apart, asSeen, taskSql, taskIdSql, hiddenTasks, ownTasks, recordOnFile, mayOpen, recordHidden, bodyRefs, gate, NOT_FOUND, RECORD_PEOPLE };
