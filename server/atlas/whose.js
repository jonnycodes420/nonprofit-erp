// server/atlas/whose.js · FIX-230, FIX-232. AN ANSWER IS SHOWN ONLY TO SOMEBODY THE PAGE WOULD SHOW IT TO, THEN AND LATER.
//
// What was asked of Atlas is kept: the bell, the notes on a page, one request by its id, its list, its group plan, its
// undo, the conversation, and what a follow-up reads of the question before it. Two rules hold for all of them, asked
// live, on every read:
//
//   WHOSE IT IS   Staff who see only the people assigned to them read and change the requests, lines and fixes they asked
//                 for themselves, about people who are theirs now. Stated to the one door (server/auth/portfolio.js), which
//                 every /atlas/:id, /atlas/actions/:id and /atlas/fixes/:id route goes through.
//   WHAT IT TOOK  A line keeps the permissions it took to read (voice_memos.read.took: line id -> "majorGifts"), said by
//                 the door that served it (server/auth/roleRules.js took). Somebody without one is told the ordinary not
//                 found, or the line simply isn't in the list. A request keeps its other lines.
//
// A request from before lines kept that has no `took`. To staff who see only their own people it isn't shown; to somebody
// without the Major gifts permission a colleague's answers and waiting plans aren't. Nothing is deleted.
"use strict";
const { query } = require("../../db");
const P = require("../auth/portfolio");
const RR = require("../auth/roleRules");

// Who asked for a line: whoever made its request, else whoever the line itself was written for. Nobody, for a request from before `took`.
const ASKER = `CASE WHEN m.read->'took' IS NULL THEN 'before' ELSE m.created_by END`;
const MAKER = `COALESCE((SELECT ${ASKER} FROM voice_memos m WHERE m.id = atlas_actions.request_id AND m.org_id = atlas_actions.org_id), atlas_actions.created_by)`;
// Everybody a request `m` names: who it was about, and whoever its kept answers and its plan hold.
const NAMED = `(SELECT jsonb_path_query(m.donor_ids, 'lax $[*]') #>> '{}' AS p UNION
  SELECT jsonb_path_query(m.read, x.path) #>> '{}' FROM (VALUES ('lax $.answers.*.people[*].donorId'::jsonpath), ('lax $.answers.*.ids[*]'), ('lax $.answers.*.donorIds[*]'),
    ('lax $.answers.*.donorId'), ('lax $.atlas.groupPlan.people[*].id')) x(path))`;

P.registerRecord("atlasrequest", {
  people: `SELECT donor_id AS p FROM atlas_actions WHERE request_id = ? AND org_id = ?
           UNION ALL SELECT n.p FROM voice_memos m CROSS JOIN LATERAL ${NAMED} n WHERE m.id = ? AND m.org_id = ?`,
  maker: `SELECT ${ASKER} AS who FROM voice_memos m WHERE m.id = ? AND m.org_id = ?` });
P.registerRecord("atlasaction", {
  people: `SELECT donor_id AS p FROM atlas_actions WHERE id = ? AND org_id = ?
           UNION ALL SELECT n.p FROM atlas_actions a JOIN voice_memos m ON m.id = a.request_id AND m.org_id = a.org_id CROSS JOIN LATERAL ${NAMED} n WHERE a.id = ? AND a.org_id = ?`,
  maker: `SELECT ${MAKER} AS who FROM atlas_actions WHERE id = ? AND org_id = ?` });
P.registerRecord("atlasfix", {
  people: `SELECT card -> 'after' ->> 'donorId' AS p FROM atlas_fixes WHERE id = ? AND org_id = ?
           UNION ALL SELECT a.donor_id AS p FROM atlas_fixes f JOIN atlas_actions a ON a.request_id = f.request_id AND a.org_id = f.org_id WHERE f.id = ? AND f.org_id = ?`,
  maker: `SELECT created_by AS who FROM atlas_fixes WHERE id = ? AND org_id = ?` });

const TOP100 = "everyone on your Top 100";   // groupAsk.js: who a plan is for
// " AND …" over atlas_actions and its args: the lines this person may read now. Empty for somebody who may read them all.
// `named: false` keeps a line of theirs whose answer names somebody since given away (a follow-up reads who is left).
async function linesSql(req, { named = true } = {}) {
  const user = req.user, v = P.visiblePeople(user, user.orgId), no = await RR.lacks(user);
  let sql = "";
  const args = [];
  const memo = where => `COALESCE((SELECT ${where} FROM voice_memos m WHERE m.id = atlas_actions.request_id AND m.org_id = atlas_actions.org_id), false)`;
  if (no.length) { sql += ` AND NOT ${memo("COALESCE(string_to_array(m.read->'took'->>atlas_actions.id, ' ') && ?::text[], false)")}`; args.push(no); }
  if (no.includes("majorGifts")) {
    sql += ` AND NOT ((atlas_actions.kind = 'answer' OR (atlas_actions.kind = 'group_plan' AND atlas_actions.state = 'waiting'))
      AND ${memo(`m.read->'took' IS NULL AND (m.created_by IS DISTINCT FROM ? OR atlas_actions.link->>'tab' IN ('top100', 'careplan') OR m.read#>>'{atlas,groupPlan,whoWords}' = ?)`)})`;
    args.push(String(user.userId), TOP100);
  }
  if (v) {
    const about = P.hiddenPersonSql(v, "atlas_actions.donor_id"), names = P.hiddenPersonSql(v, "n.p");
    sql += ` AND ${MAKER} = ? AND NOT ${about.sql}`;
    args.push(String(user.userId), ...about.args);
    if (named) {
      // A line at a time, not a join: the bell reads its newest sixty and stops.
      sql += ` AND COALESCE((SELECT false FROM voice_memos m CROSS JOIN LATERAL ${NAMED} n
                WHERE m.id = atlas_actions.request_id AND m.org_id = atlas_actions.org_id AND ${names.sql} LIMIT 1), true)`;
      args.push(...names.args);
    }
  }
  return { sql, args };
}
const readsAll = async user => !P.isScoped(user) && !(await RR.lacks(user)).length;

// May this person read this line, or this request, now? A request is closed when it has lines and none of them is open.
// Something that isn't on file is left to the route's own not found.
async function lineOpen(req, id) {
  if (await readsAll(req.user)) return true;
  const mine = await linesSql(req), orgId = req.user.orgId;
  const [r] = await query(`SELECT NOT EXISTS (SELECT 1 FROM atlas_actions WHERE org_id=? AND id=?) OR EXISTS (SELECT 1 FROM atlas_actions WHERE org_id=? AND id=?${mine.sql}) AS open`,
    [orgId, String(id), orgId, String(id), ...mine.args]);
  return r.open === true;
}
async function requestOpen(req, id) {
  if (await readsAll(req.user)) return true;
  const orgId = req.user.orgId;
  if (await P.recordHidden(req.user, orgId, "atlasrequest", id)) return false;
  const mine = await linesSql(req);
  const [r] = await query(`SELECT NOT EXISTS (SELECT 1 FROM atlas_actions WHERE org_id=? AND request_id=?) OR EXISTS (SELECT 1 FROM atlas_actions WHERE org_id=? AND request_id=?${mine.sql}) AS open`,
    [orgId, String(id), orgId, String(id), ...mine.args]);
  return r.open === true;
}
// " AND …" over voice_memos: the requests a list may name, by the same rule.
async function requestsSql(req) {
  if (await readsAll(req.user)) return { sql: "", args: [] };
  const mine = await linesSql(req), lines = "SELECT 1 FROM atlas_actions WHERE org_id = voice_memos.org_id AND request_id = voice_memos.id";
  return { sql: ` AND (NOT EXISTS (${lines}) OR EXISTS (${lines}${mine.sql}))`, args: mine.args };
}
P.registerOpen("atlasaction", lineOpen);   // the Donors list, opened on the people one answer found
// After requireAuth on every route that names a request or a line.
async function door(req, res, next) {
  try {
    const path = String((req.route && req.route.path) || ""), id = (req.params || {}).id;
    const open = !id ? true : path.startsWith("/atlas/actions/:id") ? await lineOpen(req, id) : path.startsWith("/atlas/:id") ? await requestOpen(req, id) : true;
    if (!open) return res.status(404).json({ error: "Not found" });
    next();
  } catch (e) { next(e); }
}

// A group plan as this person may read it: null for one read from a list that is closed to them.
const planNeeds = plan => (plan && (plan.needs || plan.whoWords === TOP100 || (plan.list && !plan.list.refused)) ? "majorGifts" : null);
const planOpen = async (user, plan) => !planNeeds(plan) || RR.hasMajorGifts(user);

// ── WHAT A FOLLOW-UP READS OF THE REQUEST BEFORE IT ────────────────────────
// `m`: { id, read, donor_ids }. The answers it kept that are open to this person, each with only the people who are theirs
// now, and `ids`, who it was about. `gone`: it was about somebody, and nobody is left.
async function keptFor(user, orgId, m, parse) {
  const read = parse(m && m.read) || {}, all = Object.entries(read.answers || {}), was = parse(m && m.donor_ids) || [];
  if (!user || (await readsAll(user))) return { answers: all.map(([, a]) => a), ids: was, gone: false };
  const mine = await linesSql({ user }, { named: false });
  const open = new Set((await query(`SELECT id FROM atlas_actions WHERE org_id=? AND request_id=?${mine.sql}`, [orgId, String(m.id), ...mine.args])).map(r => r.id));
  let answers = all.filter(([id]) => open.has(id)).map(([, a]) => a).filter(Boolean);
  if (!P.isScoped(user)) return { answers, ids: was, gone: false };
  const names = a => [...(Array.isArray(a.people) ? a.people.map(p => p && p.donorId) : []), ...(a.ids || []), ...(a.donorIds || []), a.donorId].filter(Boolean);
  const everybody = [...new Set([...was, ...all.flatMap(([, a]) => (a ? names(a) : []))])];
  const hidden = new Set(await P.hiddenOf(user, orgId, everybody)), theirs = id => !hidden.has(id);
  answers = answers.filter(a => !names(a).length || names(a).some(theirs)).map(a => (names(a).every(theirs) ? a : left(a, theirs)));
  return { answers, ids: was.filter(theirs), gone: everybody.length > 0 && !everybody.some(theirs) };
}
function left(a, theirs) {
  const people = Array.isArray(a.people) ? a.people.filter(p => theirs(p.donorId)) : a.people, ids = Array.isArray(a.ids) ? a.ids.filter(theirs) : a.ids;
  const n = Array.isArray(ids) && ids.length ? ids.length : (people || []).length;
  return { ...a, ...(people ? { people, count: n, more: Math.max(0, n - people.length) } : {}), ...(ids ? { ids } : {}), ...(Array.isArray(a.donorIds) ? { donorIds: a.donorIds.filter(theirs) } : {}) };
}
// What the answers a conversation holds took, back from one request: a line drawn from them takes the same.
async function tookBack(orgId, id) {
  if (!id) return [];
  const rows = await query(`WITH RECURSIVE c AS (SELECT m.id, m.read, 0 AS n FROM voice_memos m WHERE m.id=? AND m.org_id=?
      UNION ALL SELECT m.id, m.read, c.n + 1 FROM c JOIN voice_memos m ON m.id = c.read#>>'{atlas,follows}' AND m.org_id=? WHERE c.n < 12)
    SELECT DISTINCT unnest(string_to_array(t.value #>> '{}', ' ')) AS w FROM c, jsonb_path_query(c.read, 'lax $.took.*') t(value)`, [String(id), orgId, orgId]);
  return rows.map(r => r.w).filter(Boolean);
}
// Kept with the request before its line is written: what this line took.
async function keepTook(run, orgId, requestId, lineId, needs) {
  const what = [...new Set(needs || [])].join(" ");
  if (requestId && what) await run(`UPDATE voice_memos SET read = jsonb_set(read, ARRAY['took', ?::text], to_jsonb(?::text)) WHERE id=? AND org_id=?`, [lineId, what, requestId, orgId]);
}

module.exports = { linesSql, lineOpen, requestOpen, requestsSql, door, planNeeds, planOpen, keptFor, tookBack, keepTook, TOP100 };
