// shared/numbers/anonymousGifts.js · ATLAS-25 item 2. WHICH GIFTS ARE ANONYMOUS.
//
// A gift is anonymous when it is marked so (gifts.anonymous: the gift form's box, the giving page's, an import's
// column; the profile marks the row "Anonymous gift", shared/anonymousWords.js), or when it sits on the holding record
// an import makes for gifts that came with no name (donors.kind 'anonymous'). A refund follows its gift, so a total is
// net. A gift kept after its giver was erased is shown without a name (giftPerson.js) but the giver didn't ask to be
// anonymous, so it isn't one of these.
"use strict";

// SQL: gift row `g` of person `d` is an anonymous gift, or the refund of one.
const ANON_GIFT_SQL = (g = "g", d = "d") =>
  `(${g}.anonymous IS TRUE OR COALESCE(${d}.kind, '') = 'anonymous' OR EXISTS (SELECT 1 FROM gifts ag WHERE ag.id = ${g}.refund_of AND ag.org_id = ${g}.org_id AND ag.anonymous IS TRUE))`;
// FIX-200 · SQL: the importer kept an "anonymous" column in this gift's note, and it says yes: "Make Donation Anonymous: yes".
// Donorbox files were read that way until this build, so the gifts are on file with no mark. Asked before a name is printed.
const ANON_IN_NOTE_SQL = (g = "g") => `(COALESCE(${g}.notes, '') ~* '(^|[.;\n]\\s*)[^.:;\n]*\\manonymous[^.:;\n]*:\\s*(y|yes|true|t|1|x)\\s*([.;\n]|$)')`;
const ANON_SENTENCE = "marked anonymous, or given with no name";

// FIX-184: for a list that prints names. `known`: which of these gifts are still on file. `marked`: these gifts, and every
// gift of these people, that are marked anonymous: [{ id, donor_id, event_id, pledge_id }].
// Not caught here or by a caller that prints a name: a read that fails must never read as "not anonymous".
async function markedAnonymous(query, orgId, { giftIds, donorIds }) {
  const rows = await query("SELECT id, donor_id, event_id, pledge_id, anonymous FROM gifts WHERE org_id = ? AND (id = ANY(?::text[]) OR (anonymous IS TRUE AND donor_id = ANY(?::text[])))", [orgId, giftIds, donorIds]);
  return { known: new Set(rows.map(r => r.id)), marked: rows.filter(r => r.anonymous === true) };
}

module.exports = { ANON_GIFT_SQL, ANON_IN_NOTE_SQL, ANON_SENTENCE, markedAnonymous };
