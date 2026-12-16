# main-fix · A gift can be deleted after the day's other gift was refunded in full (16 Dec 2026)

`numbers1-foot` went red on #781 with "delete answered 500" (seed 803447600, sequence 18) and passed on its retry. Not a
flake: one person's gifts on one day share one thank-you draft (`thank_you_drafts.also_gift_ids`, no foreign key). A card
refund in full, or a lost dispute, takes the gift off file and left its id in that list. Deleting the draft's own gift then
moved the draft to the gift that was gone, and the foreign key refused the whole delete.

`onGiftDelete` (`server/thanks/thankPair.js`) now counts only the gifts still on file. `numbers1-foot` §3a replays it with two
and three gifts in a day: both answered 500 before.

Still open: after such a refund the unsent draft's words can still name the refunded gift (a refund in full does not rewrite
the draft; only a partial one does, `refundDraft.js`).

**lag1 L5**, red on this PR's first CI run (passed on its retry): the worker's build landed 443 ms after the gift, before Home
had drawn its moves, so the check's 5 seconds ran out with no look at a deck (`last: {}`). The clock now starts once there are
both a build and a drawn deck. With the deck's read held 8 s the old check fails the same way and the new one passes; with Home
stuck on its old deck the new one still fails.
