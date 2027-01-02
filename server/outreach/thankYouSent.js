// server/outreach/thankYouSent.js · FIX-209. ONE THANK-YOU IS MARKED SENT WHOLE, OR NOT AT ALL.
//
// "Mark all as sent" wrote a timeline line and a gift's mark per person, and marked the drafts at the very end. A stop
// partway left gifts that read as thanked with no Undo, and two presses at once wrote every line twice. "I sent it" and
// "Mark all as sent" both come through here now:
//
//   · one transaction per thank-you, never one for the whole list, so a stop leaves whole ones and the list shows the rest;
//   · the draft is taken FIRST, only while it still waits, so of two presses one marks it and the other is told no;
//   · then its line on the timeline (with what each gift said before, for thankYouUnsend.js), the gifts' mark, and the
//     task and step the thanks closes (giftSignals.thanked).
// Steward sends nothing: she sent it herself, and this is the record of it.
"use strict";
const SIG = require("../core/signals");
const { thankedByLetter } = require("../donors/thankedByLetter");

// `by`: { id, userId, name } (the actor's id for the row, the user for Recent changes, the name a colleague reads).
// `ready`: only a draft nobody has set aside. Answers { interactionId, closed }, or null when it was no longer waiting.
function makeMarkSent({ query }) {
  return (orgId, draftId, { by, batchId, today, via, ready = false }) => SIG.together(async () => {
    const [d] = await query(
      `UPDATE thank_you_drafts SET sent_at=NOW(), opened_at=COALESCE(opened_at,NOW()), sent_batch_id=?, sent_by=?
        WHERE id=? AND org_id=? AND sent_at IS NULL${ready ? " AND skipped_at IS NULL" : ""} RETURNING *`, [batchId, by.userId, draftId, orgId]);
    return d ? thankedByLetter(orgId, d, { by, today, via }) : null;
  });
}

module.exports = { makeMarkSent };
