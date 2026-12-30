// shared/numbers/anonymousGifts.js · ATLAS-25 item 2. WHICH GIFTS ARE ANONYMOUS.
//
// A gift is anonymous when it is marked so (gifts.anonymous: the gift form's box, the giving page's, an import's
// column; the profile marks the row "Anonymous gift", shared/anonymousWords.js), or when it sits on the holding record
// an import makes for gifts that came with no name (donors.kind 'anonymous'). A refund follows its gift, so a total is
// net. A gift kept after its giver was erased is shown without a name (giftPerson.js) but the giver didn't ask to be
// anonymous, so it isn't one of these.
"use strict";
const { ANON_YES, ANON_HEADINGS } = require("../anonymousWords.js");

// SQL: gift row `g` of person `d` is an anonymous gift, or the refund of one.
const ANON_GIFT_SQL = (g = "g", d = "d") =>
  `(${g}.anonymous IS TRUE OR COALESCE(${d}.kind, '') = 'anonymous' OR EXISTS (SELECT 1 FROM gifts ag WHERE ag.id = ${g}.refund_of AND ag.org_id = ${g}.org_id AND ag.anonymous IS TRUE))`;
// FIX-200, FIX-257 · AN "ANONYMOUS" COLUMN AN IMPORT KEPT IN THE GIFT'S NOTE, "Make Donation Anonymous: Yes". Files were read that
// way before their heading was known, so those gifts are on file with no mark. One place reads such a note, for two askers:
//   NOTE_SAYS_ANON_SQL    a heading the importer itself reads as the mark, whole, with a yes (shared/anonymousWords.js).
//                         scripts/ops/fix257-mark-anonymous.js marks these gifts, and no others: a list of words that spoil a
//                         heading ("Anonymous Request Declined") can never be complete
//   ANON_IN_NOTE_SQL      before a name is printed: any words with "anonymous" in them and a yes. It hides the giver and marks
//                         nothing. Never "Not Anonymous: Yes". Not asked again once the script has marked the gift, or
//                         somebody has changed Anonymous on it by hand (SETTLED): from then on the gift's own mark is the answer
// Written with § for a question mark, which the query helper would read as a parameter.
const HEADING = String.raw`(${ANON_HEADINGS.map(h => h.replace(/ /g, "[\\s_]+")).join("|")})(__c)§(\s*(§|[([]§(y|yes)\s*/\s*(n|no)[])]§))*\s*`.replace(/§(?=\|\[)/, "[§]");
const ANY_WORDS = String.raw`(§!\s*(not|non|no longer|never)(\M|_))([^.:;¶]*(\m|_|\mis)(anonymous|anonymity)[^.:;¶]*|\s*hide[ _]+((my|donor)[ _]+)§name[^.:;¶]*)`;
// asked first, because it is quick and most notes have no such column
const MAYBE = g => `COALESCE(${g}.notes, '') ~* '(anonym|hide[ _])[^.:;\n]*:\\s*[ytx1afc✓✔]'`;
const noteSays = (g, words, end) => `(${MAYBE(g)} AND COALESCE(${g}.notes, '') ~* replace(replace('(^|[.;¶]\\s*)${words}:\\s*(${ANON_YES.join("|")})\\s*${end}', '¶', chr(10)), '§', chr(63)))`;
const NOTE_SAYS_ANON_SQL = (g = "g") => noteSays(g, HEADING, String.raw`(;|¶|[.](\s|$)|$)`);
const MARKED_BY = "system:fix257";
const SETTLED = g => `EXISTS (SELECT 1 FROM interactions sl WHERE sl.org_id = ${g}.org_id AND sl.donor_id = ${g}.donor_id
  AND ((sl.created_by = '${MARKED_BY}' AND jsonb_exists(sl.metadata -> 'gift_ids', ${g}.id))
    OR (sl.metadata ->> 'via' = 'gift_edit' AND sl.metadata ->> 'gift_id' = ${g}.id AND jsonb_exists(sl.metadata -> 'changed', 'anonymous'))))`;
const ANON_IN_NOTE_SQL = (g = "g") => `(${noteSays(g, ANY_WORDS, "([.;¶]|$)")} AND NOT ${SETTLED(g)})`;
const ANON_SENTENCE = "marked anonymous, or given with no name";

// FIX-184: for a list that prints names. `known`: which of these gifts are still on file. `marked`: these gifts, and every
// gift of these people, that are marked anonymous: [{ id, donor_id, event_id, pledge_id }].
// Not caught here or by a caller that prints a name: a read that fails must never read as "not anonymous".
async function markedAnonymous(query, orgId, { giftIds, donorIds }) {
  const rows = await query("SELECT id, donor_id, event_id, pledge_id, anonymous FROM gifts WHERE org_id = ? AND (id = ANY(?::text[]) OR (anonymous IS TRUE AND donor_id = ANY(?::text[])))", [orgId, giftIds, donorIds]);
  return { known: new Set(rows.map(r => r.id)), marked: rows.filter(r => r.anonymous === true) };
}

module.exports = { ANON_GIFT_SQL, ANON_IN_NOTE_SQL, NOTE_SAYS_ANON_SQL, SETTLED, MARKED_BY, ANON_SENTENCE, markedAnonymous };
