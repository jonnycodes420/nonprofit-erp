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
const ANON_SENTENCE = "marked anonymous, or given with no name";

module.exports = { ANON_GIFT_SQL, ANON_SENTENCE };
