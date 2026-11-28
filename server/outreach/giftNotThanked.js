// server/outreach/giftNotThanked.js · NUMBERS-11 item 1. "MARK NOT THANKED", FOR GOOD.
//
// The fleet (W-1128-Fundraising-T1): Mark sent on Home took the row away at once, with no
// toast and no Undo, and a $7,500 gift marked thanked by mistake could not be reversed.
// Home now offers Undo for a minute (the shared toast), and after that the gift's own row on
// the profile's Giving list says "Mark not thanked", which this route does:
//   · every thank-you draft for the gift that was marked sent is taken back as Undo takes it
//     back (thankYouUnsend.js, with no hour's limit): the "Thank-you sent." line goes, the
//     thread it closed opens again, and the draft waits again;
//   · a draft for it that was skipped waits again;
//   · the gift's thank-you clears, and the acknowledgment mark goes back to what the receipts
//     say (the gift form's Thanked box un-ticked: giftThankedBox.js).
// The audit middleware writes the row; this names the gift on it. Steward sends nothing.
"use strict";
const { THANKED_BOX_SET, thankedBoxArgs } = require("../donors/giftThankedBox");

function makeNotThanked({ query, run, unsend }) {
  return async function notThanked(orgId, giftId, who) {
    const [g] = await query("SELECT id, donor_id, amount, thanked_at FROM gifts WHERE id=? AND org_id=?", [giftId, orgId]);
    if (!g || !(Number(g.amount) > 0)) return { status: 404, body: { error: "Gift not found" } };
    const drafts = await query(
      `SELECT id, sent_at, skipped_at FROM thank_you_drafts
        WHERE org_id=? AND (gift_id=? OR ? = ANY(also_gift_ids)) AND (sent_at IS NOT NULL OR skipped_at IS NOT NULL)`,
      [orgId, giftId, giftId]);
    for (const d of drafts) {
      if (d.sent_at) await unsend(orgId, d.id, { anyAge: true });
      else await run("UPDATE thank_you_drafts SET skipped_at=NULL WHERE id=? AND org_id=? AND sent_at IS NULL", [d.id, orgId]);
    }
    await run(`UPDATE gifts SET ${THANKED_BOX_SET} WHERE id=? AND org_id=?`, [...thankedBoxArgs(false, who), giftId, orgId]);
    return { status: 200, body: { ok: true, giftId, draftsBack: drafts.length, donorId: g.donor_id,
      sentence: drafts.length ? "Marked not thanked. Its thank-you is waiting again." : "Marked not thanked." } };
  };
}

module.exports = { makeNotThanked };
