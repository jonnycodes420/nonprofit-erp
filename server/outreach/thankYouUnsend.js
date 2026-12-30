// server/outreach/thankYouUnsend.js · COMMS-3 item 1. "I SENT IT" HAS AN UNDO.
//
// Drafts to review takes the row away the moment she says she sent it, with the
// shared Undo toast. Marking it sent did three things (server/outreach/thanks.js
// POST /thank-yous/:id/sent): logged "Thank-you sent." on the timeline in her
// name, marked the gift acknowledged and thanked, and closed a thank-you thread
// as an outcome. Undo puts back exactly those, and only those:
//   · the interaction it logged is removed (the one whose metadata names this draft);
//   · the gift's acknowledgement columns go back to what they were, which the send
//     kept in that interaction's metadata (previousGift); FIX-156: a receipt or a
//     tax letter made since keeps its mark, and an old thank-you stays one;
//   · the thread it closed opens again, unless a newer step is already open;
//   · the draft is waiting again (sent_at cleared).
// FIX-209: all of it is one transaction, the gift's own task and step included. It used to delete the line, which holds
// what the gift said before, and only then put the gift back: a stop in between left that gift thanked for good.
// Nothing is sent by Steward either way: she sent it from her own email.
"use strict";
const SIG = require("../core/signals");

const UNDO_WINDOW_MINUTES = 60;   // an undo is for a slip, not a history edit

function makeUnsend({ query, run }) {
  // NUMBERS-11 item 1: `anyAge` is "Mark not thanked" on the gift (giftNotThanked.js), which
  // takes the thank-you back for good, after the hour's Undo has gone.
  const unsend = async (orgId, draftId, { anyAge, who }) => {
    const [d] = await query("SELECT id, donor_id, gift_id, sent_at FROM thank_you_drafts WHERE id=? AND org_id=? FOR UPDATE", [draftId, orgId]);
    if (!d) return { status: 404, body: { error: "Draft not found" } };
    if (!d.sent_at) return { status: 200, body: { ok: true, alreadyWaiting: true } };
    if (!anyAge && Date.now() - new Date(d.sent_at).getTime() > UNDO_WINDOW_MINUTES * 60000)
      return { status: 409, body: { error: "too_late", sentence: "This was marked sent over an hour ago, so it stays sent. The timeline keeps the record." } };
    const [int] = await query(
      `SELECT id, metadata FROM interactions WHERE org_id=? AND donor_id=? AND metadata->>'draftId' = ? AND metadata->>'via' IN ('thank_you_queue', 'thank_you_queue_all', 'approval_queue')
        ORDER BY created_at DESC LIMIT 1`, [orgId, d.donor_id, d.id]);
    const meta = int ? (typeof int.metadata === "string" ? JSON.parse(int.metadata || "{}") : (int.metadata || {})) : {};
    const prev = meta.previousGift || null;
    if (int) {
      const [th] = await query("SELECT id FROM threads WHERE org_id=? AND donor_id=? AND closing_interaction_id=?", [orgId, d.donor_id, int.id]);
      if (th) {
        const [busy] = await query("SELECT id FROM threads WHERE org_id=? AND donor_id=? AND closed_at IS NULL AND id<>?", [orgId, d.donor_id, th.id]);
        if (!busy) await run("UPDATE threads SET closed_at=NULL, close_kind=NULL, close_reason=NULL, closing_interaction_id=NULL WHERE id=? AND org_id=?", [th.id, orgId]);
        else await run("UPDATE threads SET close_kind='dismissed', close_reason=COALESCE(close_reason, 'done'), closing_interaction_id=NULL WHERE id=? AND org_id=?", [th.id, orgId]);   // FIX-70: an outcome names its line, and the line goes
      }
      await run("DELETE FROM interactions WHERE id=? AND org_id=? AND metadata->>'via' IN ('thank_you_queue', 'thank_you_queue_all', 'approval_queue')", [int.id, orgId]);
    }
    // Only what this send set goes back: a gift acknowledged before it stays acknowledged.
    // ONE-MOVE-1: a draft for one day's gifts put each one's mark back (previousGifts)
    const each = meta.previousGifts && typeof meta.previousGifts === "object" ? meta.previousGifts : (prev ? { [d.gift_id]: prev } : {});
    const TH = require("../../shared/numbers/thanks");
    for (const [gid, pg] of Object.entries(each)) await run("UPDATE gifts SET acknowledgement_sent=?, acknowledgement_sent_at=?, thanked_at=? WHERE id=? AND org_id=?",
      [!!pg.acknowledgement_sent, pg.acknowledgement_sent_at || null, pg.thanked_at || null, gid, orgId]);   // ACK-READ-OK: Undo restores the mark the send changed, to its value before
    await TH.keepWritten(run, orgId, Object.keys(each));
    for (const [gid, pg] of Object.entries(each)) if (pg.thanked === true && !pg.thanked_at) await TH.keepThanked(run, orgId, gid, pg.thanked_day || null);
    await run("UPDATE thank_you_drafts SET sent_at=NULL WHERE id=? AND org_id=?", [d.id, orgId]);
    // FIX-70 item 3: the gift's thank-you task (and a step the line above did not name) opens again with it
    const giftIds = Object.keys(meta.previousGifts || { [d.gift_id]: 1 });
    await require("../donors/giftSignals").unthanked(orgId, giftIds, who || { id: "system:undo", name: null });
    return { donorId: d.donor_id, giftIds, status: 200, body: { ok: true, sentence: "Back in Drafts to review. Nothing was sent by Steward." } };
  };
  return async (orgId, draftId, { anyAge = false, who = null } = {}) => {
    const r = await SIG.together(() => unsend(orgId, draftId, { anyAge, who }));
    // FIX-285: its step's place was taken since. Inside "Mark not thanked", that door does it once it is saved.
    if (r.giftIds && !require("../db/query").inAmbientTransaction()) await require("../thanks/contactStep").waitAgain(orgId, r.donorId, r.giftIds, who || undefined);
    return r;
  };
}

module.exports = { makeUnsend, UNDO_WINDOW_MINUTES };
