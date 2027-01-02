// middleware/mergedGuard.js · FIX-251. NOTHING IS SAVED ON A RECORD THAT WAS MERGED AWAY, OR ON SOMEBODY IN THE TRASH.
//
// A page or a form can stay open while somebody else merges its person into another record. Each route looked the person up in its own
// way: some said "Donor not found", and many saved on the record nobody can see (a gift in the books and on nobody's page).
//
// ONE SEAM, mounted once, before erasedGuard.js, so that one reads the person who was kept. Who a write names is read by that file's
// own reader (namedIn), and on a route that adds, also the people further in: soft credits. Then, for somebody who is not on file:
//   · ADDS below (a gift, a pledge, a note, a task…): merged away, the request carries on with the id of the record that was kept, so
//     the questions, the portfolio check and the change history are all about them. Its answer says where it went (savedOn).
//   · every other write, one added tomorrow included: refused, 409, in plain words, with nothing saved. An old Edit form holds the old
//     record's facts, and would write over newer ones. Sends are refused too.
//   · in the Trash: refused everywhere, but for ASKED_IN_TRASH below.
// Left as they were: what erasedGuard leaves open (restore, delete for good, undoing a delete); the books' rows by their own id; a list
// of people picked together, unless its route is in ADDS; the public API, which answers its own 404; a deposit slip, which is read again
// (FIX-255). Somebody erased, or merged into somebody erased, is erasedGuard's.
//
// Another organization's id, or no sign-in, learns nothing: the route answers as it always did. Staff who see only their own people, and
// the volunteer coordinator, are never told a name that isn't theirs to know.
"use strict";
const E = require("./erasedGuard");
const { query } = require("../db");
const { routedPath } = require("../server/auth/routedPath");

const WRITE = new Set(["POST", "PUT", "PATCH", "DELETE"]);
// Routes that add something to a person, and change nothing already on the record. Anything not here is refused.
const ADDS = [
  ["POST", /^\/donors\/[^/]+\/(gifts|pledges|interactions|conversations|threads|planned-gifts|offline-plans|memberships|materials|volunteer-hours|designations|relationships|opportunities|proposals)$/i],
  ["POST", /^\/tasks$/i],
  ["POST", /^\/voice-memos\/(save|transcribe)$/i],   // transcribe saves nothing; refusing it would lose the recording
  ["POST", /^\/events\/[^/]+\/attendees$/i],
  ["POST", /^\/finance\/transactions$/i],
  ["PUT", /^\/interactions\/[^/]+$/i],               // a note moved to them
  ["POST", /^\/groups\/[^/]+\/members$/i],
];
// Pressed on purpose for somebody in the Trash, and nothing is saved on them. The first finds the plan that can still charge their card, so
// it can be canceled from there (FIX-161). The second refuses by itself, and says the notice didn't go (FIX-169).
const ASKED_IN_TRASH = [/^\/donors\/[^/]+\/find-plan$/i, /^\/recurring\/[^/]+\/resend$/i];
const isAdd = (method, path) => ADDS.some(([m, re]) => m === method && re.test(path));

const pathPerson = path => { for (const re of E.PATH_PERSON) { const m = path.match(re); if (m) { try { return decodeURIComponent(m[1]); } catch { return null; } } } return null; };
const isBody = b => !!b && typeof b === "object" && !Array.isArray(b);
// The one person a write is about, or several (a link to somebody else): the path, then the body.
function about(method, path, body) {
  const at = pathPerson(path), named = E.namedIn(method, path, body).one;
  // The books' rows are changed by their own id. One that is new ("Record this gift", a line in Finance) says whose it is.
  if (E.BOOKS.test(path) && method === "POST" && isBody(body)) for (const k of E.BODY_ONE) { const v = E.idOf(body[k]); if (v) named.push(v); }
  return [...new Set([at, ...named].filter(Boolean))];
}
// Everybody an adding body names, each given to `put` and written back as what it answers.
function eachIn(body, put) {
  if (!isBody(body)) return;
  const one = (o, k) => { if (typeof o[k] === "string") o[k] = put(o[k]); else if (isBody(o[k]) && E.idOf(o[k])) { const j = typeof o[k].id === "string" ? "id" : "donorId"; o[k][j] = put(o[k][j]); } };
  for (const k of E.BODY_ONE) one(body, k);
  for (const k of ["donor_ids", "donorIds", "person_ids", "personIds"]) if (Array.isArray(body[k])) body[k] = [...new Set(body[k].map(v => (typeof v === "string" ? put(v) : v)))];
  for (const k of ["softCredits", "soft_credits"]) if (Array.isArray(body[k])) for (const row of body[k]) if (isBody(row)) for (const j of E.BODY_ONE) one(row, j);
  for (const k of ["tribute", "match"]) if (isBody(body[k])) for (const j of [...E.BODY_ONE, "employerId", "employer_id"]) one(body[k], j);
}

const NOT_SAVED = "Nothing was saved.", ASK = `${NOT_SAVED} Ask an admin.`;
const WORDS = {
  merged: (was, now) => `${was === now ? "This record was merged into another one" : `${was} was merged into ${now}`} while this page was open. ${NOT_SAVED} Open ${now} and try again.`,
  mergedUnnamed: `This record was merged into another one. ${ASK}`,
  trash: name => `${name} is in the Trash. Restore them first. ${NOT_SAVED}`,
  trashUnnamed: `This record is in the Trash. ${ASK}`,
};
function refuse(req, res, code, sentence, more = {}) {
  if (req.audit) req.audit.skip(code);   // nothing was written
  return res.status(409).json({ error: code, code, message: sentence, sentence, ...more });
}

// Which of these people whoever asks may be told about: everybody, or their own.
async function mayKnow(req, me, orgId, path, people) {
  const role = await require("../server/auth/access").liveRoleIn(me.id, orgId), A = require("../server/auth/auth");
  if (role === "viewer") return null;   // they save nothing, and the route says so
  if (role === A.VOLUNTEER_COORDINATOR) {
    if (!A.coordinatorMayReach(path, req.method)) return null;
    return new Set(people.filter(d => (Array.isArray(d.person_types) ? d.person_types : []).includes("volunteer")).map(d => d.id));
  }
  const PF = require("../server/auth/portfolio"), user = { userId: me.id, role };
  if (role && role !== "admin") user.portfolio = await PF.accessFor(me.id, orgId);
  const hidden = new Set(PF.isScoped(user) ? await PF.hiddenOf(user, orgId, people.map(d => d.id)) : []);
  return new Set(people.filter(d => !hidden.has(d.id)).map(d => d.id));
}

// The answer says whose record it went on, as that stands when it is given.
function sayOn(req, res) {
  const json = res.json.bind(res);
  res.json = body => {
    const p = req.followed && req.followed.person;
    if (!p || !isBody(body) || res.statusCode >= 300) return json(body);
    if (req.hideFollowed) return json("donor" in body ? { ...body, donor: null } : body);   // saved, and the person it is on isn't theirs to see
    return json({ ...body, savedOn: { id: p.to, name: p.name, was: p.was } });
  };
}
// A merge, or its Undo, that ended while the route was at work: the save itself saw it (server/dataHealth/mergedMeanwhile.js), and the rest of
// the route goes on with the person the row is on. `saved`: what recordGift or writePledge answered. -> whether that is somebody else.
async function followedNow(req, res, { donorId, savedFor }) {
  if (!donorId || donorId === req.params.id) return false;
  const before = req.followed && req.followed.person;
  req.params.id = donorId;
  if (!savedFor) { if (before) req.followed = { ...req.followed, person: null }; return true; }   // the merge was undone: it is on the record it was typed for
  const people = await query(`${PEOPLE} WHERE org_id = ? AND id = ?`, [req.user.orgId, savedFor.to]);
  const theirs = await mayKnow(req, { id: req.user.userId }, req.user.orgId, routedPath(req), people);
  const was = before ? before.was : savedFor.was;
  req.followed = { ...(req.followed || { all: [] }), person: { ...savedFor, from: before ? before.from : savedFor.from, was } };
  if (!theirs || !theirs.has(savedFor.to)) req.hideFollowed = true;
  if (!before) sayOn(req, res);
  return true;
}

// Who a request that followed a merge was typed for, or null.
const typedFor = req => (req.followed && req.followed.person && req.followed.person.from) || null;

const PEOPLE = "SELECT id, org_id, name, person_types, deleted_at, erased_at FROM donors";
function mergedGuard() {
  return async (req, res, next) => {
    try {
      if (!WRITE.has(req.method)) return next();
      const path = routedPath(req);
      if (E.isOpen(req.method, path)) return next();
      const add = isAdd(req.method, path), main = about(req.method, path, req.body), ids = new Set(main);
      if (add) eachIn(req.body, id => { ids.add(id); return id; });
      if (!ids.size) return next();
      const gone = await query(`${PEOPLE} WHERE id = ANY(?::text[]) AND (deleted_at IS NOT NULL OR erased_at IS NOT NULL)`, [[...ids]]);
      // Nobody gone at all, as on nearly every save: erasedGuard, next in line, takes this answer instead of reading the same people again.
      if (!gone.length) { req.noneGone = ids; return next(); }
      const away = gone.filter(d => d.deleted_at && !d.erased_at);
      if (!away.length) return next();
      const A = require("../server/auth/auth"), orgId = await A.sessionOrgOf(req).catch(() => null);
      const ours = away.filter(d => orgId && d.org_id === orgId), me = ours.length ? await A.sessionPersonOf(req).catch(() => null) : null;
      if (!me || me.setupOnly) return next();
      const now = await require("../server/donors/manyGifts").keptPeople(query, orgId, ours.map(d => d.id));
      const kept = new Map((await query(`${PEOPLE} WHERE org_id = ? AND id = ANY(?::text[])`, [orgId, [...now.values()]])).map(d => [d.id, d]));
      const theirs = await mayKnow(req, me, orgId, path, [...ours, ...kept.values()]);
      if (!theirs) return next();
      const order = ours.sort((a, b) => (main.includes(b.id) ? 1 : 0) - (main.includes(a.id) ? 1 : 0));
      for (const was of order) {
        const is = kept.get(now.get(was.id));
        if (!is || is.erased_at) continue;   // erasedGuard answers, once it reads who was kept
        if (!theirs.has(was.id) && (add || is.deleted_at)) return next();   // not theirs before the merge either: the route answers, as for anybody who isn't there
        if (is.deleted_at && is.id === was.id && ASKED_IN_TRASH.some(re => re.test(path))) return next();
        if (is.deleted_at) return refuse(req, res, "in_trash", theirs.has(is.id) ? WORDS.trash(is.name) : WORDS.trashUnnamed);
        if (!theirs.has(was.id)) return next();
        if (!theirs.has(is.id)) return refuse(req, res, "merged_away", WORDS.mergedUnnamed);
        if (!add) return refuse(req, res, "merged_away", WORDS.merged(was.name, is.name), { keptId: is.id, keptName: is.name });
      }
      const to = id => now.get(id) || id;
      eachIn(req.body, to);
      const at = pathPerson(path);
      if (at && to(at) !== at) {
        const [p, ...q] = req.url.split("?"), parts = p.split("/"), i = parts.findIndex(x => x === at || x === encodeURIComponent(at));
        if (i < 0) return refuse(req, res, "merged_away", WORDS.mergedUnnamed);   // written in a way no screen writes it
        parts[i] = encodeURIComponent(to(at));
        req.url = [parts.join("/"), ...q].join("?");
      }
      const moved = ours.filter(d => to(d.id) !== d.id).map(d => ({ from: d.id, to: to(d.id), was: d.name, name: (kept.get(to(d.id)) || d).name }));
      // `person`: who it was typed for. A credit or a link to somebody merged away follows too, and is not where the gift went.
      const person = moved.find(m => m.from === (at || main[0])) || null;
      req.followed = { person, all: moved };
      if (person) sayOn(req, res);
      next();
    } catch (e) { next(e); }
  };
}

module.exports = { mergedGuard, followedNow, typedFor, ADDS, isAdd, about, WORDS };
