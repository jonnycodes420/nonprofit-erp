// middleware/erasedGuard.js · SAFE-7 item 1. NOTHING IS ADDED TO, OR SENT FROM, AN ERASED PERSON'S RECORD.
//
// Fleet (Dec 10 to 13): on an erased person's profile "nearly every control is live: Draft the note, Send a
// payment link, Draft outreach, Add email or phone, Add to a journey, Record a pledge, Log a touch, Add a task,
// Start a journey, Book a visit, and Brief me". Hiding the buttons is not the rule; the server refusing is.
//
// ONE SEAM. Mounted once, right after the JSON body is read and above every router (server/boot/steps-1.js), so
// every write or send that names a person passes through here, and a route added tomorrow is covered without its
// author doing anything. A request names a person when
//   · its path does: /donors/:id/…, /people/:id/…, /drift/:id/…, /pipeline/:id/move, /funders/:id…,
//     /recurring/:id/resend, /sequences/tracked/:id/enroll/:id, /top100/members/:id…, /custom-fields/kept-raw/:id
//   · or its body does: donor_id, donorId, donor_ids, donorIds, person_id, personId, person_ids, personIds,
//     ids (a bulk change to people picked on a list), relatedDonorId, people / donors (ids, or rows with an id), person.donor
// and when that person is erased the answer is 410 with one sentence (server/erasure/erased.js REFUSAL), and
// nothing is written. A route that only DESCRIBES the person (Brief me, the prospect brief, the call script) is
// answered with the erasure alone (ONLY): no facts.
//
// LEFT OPEN, ON PURPOSE (each is a reason, not an oversight):
//   · reads (GET, HEAD): the erasure notice, the books, the receipts already issued. A GET never changes state.
//   · the erasure itself (POST /donors/:id/erase), and taking the record away: DELETE /donors/:id, restore and
//     purge from the trash, the bulk delete. Removing is not adding.
//   · the books: a gift, pledge, receipt, refund or ledger row that already exists is edited, refunded or voided
//     by its own id (/gifts/:id, /pledges/:id, /receipts/…, /finance/…, /refunds/…), so the money they keep can
//     still be corrected. Those paths name no person in the path, and their body check is skipped.
//   · Atlas and Reports Ask (POST /atlas, POST /ask): they read; each answers an erased person with the erasure
//     itself (routes/atlas.js, routes/why.js personAnswer), so the person never reaches a fact.
//   · the report builder's run (a read by POST): erased people are not in it (shared/reportBuilder.js).
//
// AND AGAIN BEFORE THE ANSWER (FIX-283). The same people are looked up once more as the route answers: res.json waits for that one
// read. What the database keeps is not decided here (server/erasure/everyTable.js); this is so the answer matches it. One person: the
// same 410. Several, and one is gone: the route's own answer, which counts what was saved, and one line on who was left out.
// A save that names a row and nobody (a note or a shift, by its own id: ROWS) is asked about whoever that row belonged to when it came,
// or whoever its answer names, when they were erased as it was saved. A row that was theirs long before is saved without words
// (everyTable.js), and its answer stands.
// A route that learns who a request is about from its words says so in req.alsoNamed (routes/voice.js, routes/agent.js), and those two
// wait for an erasure under way, as Steward's own copies of the words are cleared before the answer (server/atlas/toldWords.js).
// Answers this can't change, each looked at on 2026-12-29: a file, a page or a stream (res.send, res.end, pipe) from a route that names
// a person by POST only ever reads (letters, labels, a PDF, an export); a redirect saves nothing. The books' own paths and Atlas aren't
// asked twice, as they aren't asked once: a gift or pledge refused there says so itself (server/erasure/refused.js failed()).
"use strict";

const ER = require("../server/erasure/erased");
const REFUSED = require("../server/erasure/refused");
const { query } = require("../db");
const { routedPath } = require("../server/auth/routedPath");   // FIX-172: the router's own reading, so every list below ignores capitals

const WRITE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// The path segments that name a person. The first capture is the person's id.
const PATH_PERSON = [
  /^\/donors\/([^/]+)(?:\/|$)/i,
  /^\/people\/([^/]+)\//i,
  /^\/drift\/([^/]+)\//i,
  /^\/pipeline\/([^/]+)\/move$/i,
  /^\/funders\/([^/]+)(?:\/|$)/i,
  /^\/recurring\/([^/]+)\/resend$/i,
  /^\/sequences\/tracked\/[^/]+\/enroll\/([^/]+)$/i,
  /^\/top100\/members\/([^/]+)(?:\/|$)/i,
  /^\/custom-fields\/kept-raw\/([^/]+)$/i,
];

// Left open: [method or "*", path]. Every line says why in the header above.
const OPEN = [
  ["POST", /^\/donors\/[^/]+\/erase$/i],
  ["DELETE", /^\/donors\/[^/]+$/i],
  ["*", /^\/donors\/[^/]+\/(restore|purge|undelete)$/i],
  ["*", /^\/donors\/(bulk-delete|purge-trash|restore|bulk-restore)$/i],
  ["*", /^\/trash(\/|$)/i],
  ["POST", /^\/atlas(\/|$)/i],
  ["POST", /^\/(ask|why\/ask)$/i],
  ["POST", /^\/report-builder\/run$/i],
];
// The books: a money row edited by its own id. The body is not read for a person (the row's person is fixed).
const BOOKS = /^\/(gifts|pledges|receipts|refunds|finance|fin|ledger|deposits|transactions|recurring-gifts|subscriptions)(\/|$)/i;
// A route that describes the person: answered with the erasure alone.
const DESCRIBE = /^\/donors\/[^/]+\/(brief|prospect-brief|call-script|score|next-move|suggest|suggestions)$/i;

const BODY_ONE = ["donor_id", "donorId", "person_id", "personId", "relatedDonorId"];
const BODY_MANY = ["ids", "donor_ids", "donorIds", "person_ids", "personIds", "people", "donors"];   // `ids` of anything else is nobody's id
const idOf = v => (typeof v === "string" ? v : v && typeof v === "object" && typeof v.id === "string" ? v.id : v && typeof v === "object" && typeof v.donorId === "string" ? v.donorId : null);

// Every person id a request names: `one`, the people it is about, and `many`, people picked together.
function namedIn(method, path, body) {
  const ids = [], many = [];
  for (const re of PATH_PERSON) { const m = path.match(re); if (m) { ids.push(decodeURIComponent(m[1])); break; } }
  if (BOOKS.test(path) || !body || typeof body !== "object" || Array.isArray(body)) return { one: ids, many };
  for (const k of BODY_ONE) { const v = idOf(body[k]); if (v) ids.push(v); }
  for (const k of BODY_MANY) if (Array.isArray(body[k])) for (const x of body[k]) { const v = idOf(x); if (v) many.push(v); }
  if (body.person && typeof body.person === "object") { const v = idOf(body.person.donor) || idOf(body.person.donorId); if (v) ids.push(v); }
  return { one: ids, many };
}
// Exported for the suite and for the route inventory's reading.
function personIdsOf(method, path, body) {
  const n = namedIn(method, path, body);
  return [...n.one, ...n.many];
}

// One read, by id. Only when it finds an erased person is the session's org asked, so another org's id is
// never told apart from a missing one (a request with no session is answered for the id alone).
async function erasedHere(req, ids) {
  const found = await ER.erasedAmong(ids);
  if (!found.size) return { found, ours: [] };
  const orgId = await require("../server/auth/auth").sessionOrgOf(req).catch(() => null);
  return { found, ours: orgId ? [...found.keys()].filter(id => found.orgs.get(id) === orgId) : [...found.keys()] };
}

// The first word of a path whose next is a row of somebody's, and where it says whose. Not the ones a grant, a membership or money is
// saved by: those are kept.
const ROWS = {
  interactions: ["interactions", "donor_id"], opportunities: ["opportunities", "donor_id"], proposals: ["opportunities", "donor_id"], tasks: ["tasks", "donor_id"], threads: ["threads", "donor_id"],
  "planned-gifts": ["planned_gifts", "donor_id"], "volunteer-shifts": ["volunteer_shifts", "person_id"], volunteers: ["volunteers", "donor_id"], "note-reminders": ["note_reminders", "donor_id"],
  "milestone-drafts": ["milestone_drafts", "donor_id"], "thank-yous": ["thank_you_drafts", "donor_id"], "tribute-notices": ["tribute_notices", "donor_id"],
  "journey-sends": ["journey_sends", "donor_id"], "donor-relationships": ["donor_relationships", "donor_id_a", "donor_id_b"],
};
async function rowsPeople(req, path) {
  const [, word = "", id] = path.split("/"), at = req.method !== "DELETE" && id && Object.hasOwn(ROWS, word.toLowerCase()) && ROWS[word.toLowerCase()];
  if (!at) return [];
  const [row] = await query(`SELECT ${at.slice(1).join(", ")} FROM ${at[0]} WHERE id = ?`, [id]);
  return row ? Object.values(row).filter(Boolean) : [];
}

// Those of `ids` erased while this was being saved, in the session's organization. An erasure under way is waited for.
async function erasedMeanwhile(req, ids, since) {
  if (!ids.length || ids.length > 50) return [];
  const orgId = await require("../server/auth/auth").sessionOrgOf(req).catch(() => null);
  if (!orgId) return [];
  return (await query("SELECT id, erased_at FROM donors WHERE id = ANY(?::text[]) AND org_id = ? ORDER BY id FOR KEY SHARE", [ids, orgId]))
    .filter(r => r.erased_at && new Date(r.erased_at).getTime() >= since.getTime() - 60000).map(r => r.id);
}
// Who an answer says the saved row is about: in it, or in the one record it holds.
const ONES = ["donor_id", "donorId", "person_id", "personId"];
const inAnswer = (req, res, path, body) => {
  const ids = new Set();
  if (req.method === "DELETE" || res.statusCode >= 300 || BOOKS.test(path) || !body || typeof body !== "object" || Array.isArray(body)) return ids;
  for (const o of [body, ...Object.values(body)]) if (o && typeof o === "object" && !Array.isArray(o)) for (const k of ONES) if (typeof o[k] === "string") ids.add(o[k]);
  return ids;
};

// The answer to give instead of `body`, or null to give it as it is.
async function askedAgain(req, res, path, asked, body, since) {
  if (req.savedMoney) return null;   // the gift is on the books: the database asked as it saved it
  const named = { one: [...asked.one], many: [...asked.many, ...(req.alsoNamed || [])] }, told = req.told && req.told.TOLD.test(path);
  if (!named.one.length && !named.many.length) named.one = await erasedMeanwhile(req, [...new Set([...asked.rows, ...inAnswer(req, res, path, body)])], since);
  if (!named.one.length && !named.many.length) return null;
  // An erasure under way is waited for here, so the words it can't know about are cleared after it.
  if (told) await query("SELECT id FROM donors WHERE id = ANY(?::text[]) ORDER BY id FOR KEY SHARE", [[...named.one, ...named.many]]);
  const about = await erasedHere(req, [...named.one, ...named.many]);
  if (told && about.ours.length && req.user) {
    await req.told.forget({ orgId: req.user.orgId, userId: req.user.userId, since, ids: about.ours, path, text: String((req.body && req.body.text) || "").trim() });
  }
  return otherAnswer(req, res, path, named, body, since, about);
}

async function otherAnswer(req, res, path, named, body, since, { found, ours }) {
  const own = body && [body.sentence, body.message, body.error].filter(x => typeof x === "string").join(" ");
  if (res.statusCode >= 400 && res.statusCode < 500 && /\berased\b/i.test(own || "")) return null;   // the route has said it, in words of its own
  if (!ours.length) return null;
  const one = new Set(named.one), many = [...new Set(named.many)];
  const about = ours.find(id => one.has(id));
  if (about || ours.length === many.length) {
    if (res.statusCode < 300 && await REFUSED.moneyStands(body, ours, since, req.pledgeJustMade)) return null;
    const at = found.get(about || ours[0]);
    return { status: 410, body: REFUSED.answer(at, DESCRIBE.test(path) ? ER.ONLY(at) : ER.REFUSAL(at)) };
  }
  const out = ours.filter(id => !(req.savedForPeople && req.savedForPeople.has(id))).length;
  if (!out || res.statusCode >= 300 || !body || typeof body !== "object" || Array.isArray(body)) return null;
  const line = REFUSED.leftOutSentence(out), said = { ...body, erasedLeftOut: out, erasedSentence: line };
  for (const k of ["sentence", "message"]) if (typeof body[k] === "string" && body[k]) said[k] = `${body[k]} ${line}`;
  return { status: res.statusCode, body: said };
}

function askAgain(req, res, path, named) {
  const json = res.json.bind(res), since = new Date();
  let asked = false;
  res.json = body => {
    if (asked) return json(body);
    asked = true;
    if (!named.one.length && !named.many.length && !(req.alsoNamed || []).length && !named.rows.length && !inAnswer(req, res, path, body).size) return json(body);   // nobody to ask about
    askedAgain(req, res, path, named, body, since).catch(e => { console.error("[erased] asked again:", e.message); return null; }).then(other => {
      if (res.headersSent) return;   // the request was given up on meanwhile (server/shared/requestLimits.js)
      if (!other) return json(body);
      if (other.status === 410 && req.audit) req.audit.skip("erased");   // nothing about them was kept
      res.status(other.status);
      json(other.body);
    }).catch(e => console.error("[erased] answer:", e.message));
    return res;
  };
}

function isOpen(method, path) {
  return OPEN.some(([m, re]) => (m === "*" || m === method) && re.test(path));
}

// Money's and Atlas's, handed over where this is mounted: server/pledges/justMade.js and server/atlas/toldWords.js.
function erasedGuard({ pledgeJustMade, told }) {
  return async (req, res, next) => {
    try {
      Object.assign(req, { pledgeJustMade, told });
      if (!WRITE.has(req.method)) return next();
      const path = routedPath(req);
      if (isOpen(req.method, path)) return next();
      const named = namedIn(req.method, path, req.body), ids = [...named.one, ...named.many];
      named.rows = ids.length ? [] : await rowsPeople(req, path);
      if (!ids.length) { askAgain(req, res, path, named); return next(); }
      const justRead = req.noneGone && ids.every(id => req.noneGone.has(id));   // mergedGuard.js read these people a moment ago, and none was erased
      const { found, ours } = justRead ? { ours: [] } : await erasedHere(req, ids);
      if (!ours.length) { askAgain(req, res, path, named); return next(); }
      const at = found.get(ours[0]);
      if (req.audit) req.audit.skip("erased");   // nothing was written
      return res.status(410).json(REFUSED.answer(at, DESCRIBE.test(path) ? ER.ONLY(at) : ER.REFUSAL(at)));
    } catch (e) { next(e); }
  };
}

module.exports = { erasedGuard, personIdsOf, namedIn, idOf, isOpen, PATH_PERSON, OPEN, BOOKS, BODY_ONE, BODY_MANY };
