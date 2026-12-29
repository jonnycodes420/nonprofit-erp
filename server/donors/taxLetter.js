// server/donors/taxLetter.js · FIX-156. A PRINTED TAX LETTER MARKED SENT, and not as the thank-you: its own fact on each gift.
//
// When, and who marked it; the first press is kept. The acknowledgment mark stands with it, because a written one exists. Who
// thanked the donor, how and when stay as they were: nobody has. receipts/letters.js calls it for "Mark these as sent".
"use strict";
const { query, run } = require("../db/query");
const TH = require("../../shared/numbers/thanks");

// Answers the gifts' ids. All of it or none.
const marked = (orgId, ids, by) => require("../core/signals").together(async () => {
  await query("SELECT id FROM gifts WHERE org_id=? AND id = ANY(?) ORDER BY id FOR UPDATE", [orgId, ids]);   // a receipt being made for one finishes first
  // A thank-you from before thank-yous had a date is written down as one first, or this mark would hide it.
  await run(`UPDATE gifts g SET ${TH.KEEP_OLD_THANKS_SET} WHERE g.org_id=? AND g.id = ANY(?) AND ${TH.OLD_THANKS_TO_KEEP("g")}`, [orgId, ids]);
  // A letter marked before it had columns moves into them, with its own day and whoever marked it.
  const at = TH.TAX_LETTER_AT("g"), old = TH.OLD_TAX_LETTER("g");
  return query(
    `UPDATE gifts g SET tax_letter_at=COALESCE(${at}, NOW()),
                        tax_letter_by=CASE WHEN g.tax_letter_at IS NOT NULL THEN g.tax_letter_by WHEN ${at} IS NOT NULL THEN g.acknowledged_by ELSE ? END,
                        tax_letter_by_name=CASE WHEN g.tax_letter_at IS NOT NULL THEN g.tax_letter_by_name WHEN ${at} IS NOT NULL THEN g.acknowledged_by_name ELSE ? END,
                        acknowledged_by=CASE WHEN NOT ${old} THEN g.acknowledged_by END, acknowledged_by_name=CASE WHEN NOT ${old} THEN g.acknowledged_by_name END,
                        acknowledged_via=CASE WHEN NOT ${old} THEN g.acknowledged_via END,
                        /* ACK-READ-OK: writes the mark */ acknowledgement_sent=true, acknowledgement_sent_at=COALESCE(g.acknowledgement_sent_at, NOW())
      WHERE g.org_id=? AND g.id = ANY(?) RETURNING g.id`, [by.id, by.name, orgId, ids]);
});

module.exports = { marked };
