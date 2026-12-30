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
const SIG = require("../core/signals");
const { THANKED_BOX_SET, thankedBoxArgs } = require("../donors/giftThankedBox");

function makeNotThanked({ query, run, unsend }) {
  return async function notThanked(orgId, giftId, who, req = null) {
    const [g] = await query("SELECT id, donor_id, amount, thanked_at FROM gifts WHERE id=? AND org_id=?", [giftId, orgId]);
    if (!g || !(Number(g.amount) > 0)) return { status: 404, body: { error: "Gift not found" } };
    const drafts = await query(
      `SELECT id, sent_at, skipped_at, retired_reason FROM thank_you_drafts
        WHERE org_id=? AND (gift_id=? OR ? = ANY(also_gift_ids)) AND (sent_at IS NOT NULL OR skipped_at IS NOT NULL)`,
      [orgId, giftId, giftId]);
    // HONEST-12 item 4: a draft that a task's or step's Done took out of the queue comes back with that task or step,
    // as the Done's own Undo brings it back (thanks/doneUndo.js): the task opens again, not only the draft.
    const back = req ? await require("../thanks/doneUndo").reopenDones({ query }, req, drafts.filter(d => !d.sent_at && d.retired_reason).map(d => d.id))
      : { reopened: 0, kept: [] };
    // FIX-209: the drafts, the gift's own mark and what its thanks closed go back together, or none of them does.
    await SIG.together(async () => {
      for (const d of drafts) {
        if (d.sent_at) await unsend(orgId, d.id, { anyAge: true, who });
        else await run("UPDATE thank_you_drafts SET skipped_at=NULL, skipped_by=NULL, skipped_by_name=NULL, retired_reason=NULL WHERE id=? AND org_id=? AND sent_at IS NULL", [d.id, orgId]);
      }
      await require("../../shared/numbers/thanks").moveOldLetter(run, orgId, giftId);   // FIX-156
      await run(`UPDATE gifts SET ${THANKED_BOX_SET} WHERE id=? AND org_id=?`, [...thankedBoxArgs(false, who), giftId, orgId]);
      await require("../donors/giftSignals").unthanked(orgId, giftId, who);   // FIX-70: the task and step its thanks closed
    });
    await require("../thanks/contactStep").waitAgain(orgId, g.donor_id, giftId, who);   // FIX-285: its step's place was taken since
    return { status: 200, body: { ok: true, giftId, draftsBack: drafts.length, donorId: g.donor_id,
      reopened: back.reopened,
      sentence: (drafts.length ? `Marked not thanked. Its thank-you is waiting again${back.reopened ? ", and its task is open again" : ""}.` : "Marked not thanked.")
        + (back.kept.length ? " " + back.kept.join(" ") : "") } };
  };
}

module.exports = { makeNotThanked };
