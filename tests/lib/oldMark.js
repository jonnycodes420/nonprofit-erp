// tests/lib/oldMark.js · FIX-156. When a gift's acknowledgment mark, with no thank-you's date, still means somebody was thanked. The
// truth check's own words, on purpose not read from shared/numbers/thanks.js: if that rule slips, the two stop agreeing.
//   · marked "old system": thanked once, on a day nobody wrote down; or
//   · no receipt for the gift and no tax letter marked sent, and it isn't a letter marked since tax letters could be (Nov 24, 2026,
//     22:53:39 UTC) on a gift added since October 1, when every real thank-you had a date.
"use strict";
const oldMarkThanks = g => `(COALESCE(${g}.acknowledgement_sent, false) AND (COALESCE(${g}.acknowledged_via, '') = 'old system'
  OR (${g}.tax_letter_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM receipts rc WHERE rc.org_id = ${g}.org_id AND rc.gift_id = ${g}.id AND rc.type = 'gift')
      AND NOT (COALESCE(${g}.acknowledged_via, '') = 'letter' AND COALESCE(${g}.acknowledgement_sent_at >= '2026-11-24 22:53:39+00', false) AND COALESCE(${g}.created_at >= '2026-10-01 00:00:00+00', false)))))`;
module.exports = { oldMarkThanks };
