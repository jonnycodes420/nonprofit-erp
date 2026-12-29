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
"use strict";

const ER = require("../server/erasure/erased");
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
const BODY_MANY = ["ids", "donor_ids", "donorIds", "person_ids", "personIds", "people", "donors"]   // `ids` of anything else is nobody's id;
const idOf = v => (typeof v === "string" ? v : v && typeof v === "object" && typeof v.id === "string" ? v.id : v && typeof v === "object" && typeof v.donorId === "string" ? v.donorId : null);

// Every person id a request names. Exported for the suite and for the route inventory's reading.
function personIdsOf(method, path, body) {
  const ids = [];
  for (const re of PATH_PERSON) { const m = path.match(re); if (m) { ids.push(decodeURIComponent(m[1])); break; } }
  if (BOOKS.test(path) || !body || typeof body !== "object" || Array.isArray(body)) return ids;
  for (const k of BODY_ONE) { const v = idOf(body[k]); if (v) ids.push(v); }
  for (const k of BODY_MANY) if (Array.isArray(body[k])) for (const x of body[k]) { const v = idOf(x); if (v) ids.push(v); }
  if (body.person && typeof body.person === "object") { const v = idOf(body.person.donor) || idOf(body.person.donorId); if (v) ids.push(v); }
  return ids;
}

function isOpen(method, path) {
  return OPEN.some(([m, re]) => (m === "*" || m === method) && re.test(path));
}

function erasedGuard() {
  return async (req, res, next) => {
    try {
      if (!WRITE.has(req.method)) return next();
      const path = routedPath(req);
      if (isOpen(req.method, path)) return next();
      const ids = personIdsOf(req.method, path, req.body);
      if (!ids.length) return next();
      // One read, by id. Only when it finds an erased person is the session's org asked, so another org's id is
      // never told apart from a missing one (a request with no session is answered for the id alone).
      const found = await ER.erasedAmong(ids);
      if (!found.size) return next();
      const orgId = await require("../server/auth/auth").sessionOrgOf(req).catch(() => null);
      const ours = orgId ? [...found.keys()].filter(id => found.orgs.get(id) === orgId) : [...found.keys()];
      if (!ours.length) return next();
      const at = found.get(ours[0]);
      if (req.audit) req.audit.skip("erased");   // nothing was written
      const sentence = DESCRIBE.test(path) ? ER.ONLY(at) : ER.REFUSAL(at);
      return res.status(410).json({ error: "erased", code: "erased", erased: true, erasedOn: at, message: sentence, sentence });
    } catch (e) { next(e); }
  };
}

module.exports = { erasedGuard, personIdsOf, isOpen, PATH_PERSON, OPEN, BOOKS };
