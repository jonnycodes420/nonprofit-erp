// shared/numbers/giftPerson.js · SAFE-8 item 1 and 3. WHO A ROW NAMES, WHEN THE PERSON WAS ERASED.
//
// Fleet (13 to 14 Dec): after SAFE-7 locked the erased profile, the listings still named and linked the person:
// Home's Recent gifts, Finance's Transactions, the report builder, Atlas's lists, Volunteers' Records and the
// export all showed "Erased person" rows that opened the record. The help article "Export or erase a donor" says
// what erasure keeps: their gifts, "as anonymous gifts so totals match to the cent". So a row that carries an
// erased person's money (a gift, a ledger line, a pledge) or hours (a shift) keeps its amount and loses its person:
// no name but these words, and no person id, so nothing links. The money and the hours stay in every total.
//
// This file is the rule, once:
//   · SQL, for a reader that joins the person as `d`: PERSON_ID(d) and PERSON_NAME(d) in place of d.id and d.name.
//   · JS, for rows already read: hideErasedRows (server/figures/engine.js runs it on every figure's rows, which is
//     how Home, every drawer, Atlas's lists and each figure's CSV read gifts and hours).
// A list of PEOPLE (a queue, donors.csv) leaves an erased person out instead: shared/numbers/pickable.js NOT_ERASED.
"use strict";

// The words. ANON_GIFT is the gift form's own mark for an anonymous gift (shared/anonymousWords.js ANON_MARK).
const ANON_GIFT = "Anonymous gift";
const ERASED_VOLUNTEER = "Erased volunteer";

const q = s => `'${s.replace(/'/g, "''")}'`;
// SQL: any detail of the person (their id, so the row links; their email): null when `d` was erased.
const PERSON_FIELD = (d, expr) => `(CASE WHEN ${d}.erased_at IS NULL THEN ${expr} END)`;
const PERSON_ID = (d = "d", id = `${d}.id`) => PERSON_FIELD(d, id);
// SQL: the name a row shows: the words when `d` was erased. `kind` "hours" for a shift.
const PERSON_NAME = (d = "d", name = `${d}.name`, kind = "money") =>
  `(CASE WHEN ${d}.erased_at IS NULL THEN ${name} ELSE ${q(kind === "hours" ? ERASED_VOLUNTEER : ANON_GIFT)} END)`;
// SQL: whether `d` was erased, for a row that has to say so (a shift has no Edit or Remove).
const PERSON_ERASED = (d = "d") => `(${d}.erased_at IS NOT NULL)`;

// The words for one row of `type` (a figure row's type: 'shift' is hours, anything else is money).
const wordsFor = type => (type === "shift" ? ERASED_VOLUNTEER : ANON_GIFT);

// Rows already read (figure rows: { type, donorId, name, people?, refunds? }). `erased` is a Set of person ids.
// Each row naming an erased person keeps its amount, date and detail and loses its person. Returns the rows.
function hideErasedRows(rows, erased) {
  if (!Array.isArray(rows) || !erased || !erased.size) return rows;
  const order = [...erased];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    // `countKey`: one key per erased person within this answer, so a count of givers stays what it was; it opens no one.
    if (r.donorId && erased.has(r.donorId)) { r.countKey = `erased:${order.indexOf(r.donorId) + 1}`; r.donorId = null; r.name = wordsFor(r.type); r.erased = true; }
    if (Array.isArray(r.people)) r.people = r.people.filter(x => !(x && x.donorId && erased.has(x.donorId)));
    if (Array.isArray(r.refunds)) hideErasedRows(r.refunds, erased);
  }
  return rows;
}

// Every person id a list of figure rows names (rows, their people and refunds), for the one erased lookup.
function personIdsOf(rows, out = new Set()) {
  for (const r of rows || []) {
    if (!r) continue;
    if (r.donorId) out.add(r.donorId);
    for (const x of r.people || []) if (x && x.donorId) out.add(x.donorId);
    if (r.refunds) personIdsOf(r.refunds, out);
  }
  return out;
}

module.exports = { ANON_GIFT, ERASED_VOLUNTEER, PERSON_FIELD, PERSON_ID, PERSON_NAME, PERSON_ERASED, wordsFor, hideErasedRows, personIdsOf };
