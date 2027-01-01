// server/db/changes/2026-12-30-fix296-2.js · FIX-296 part 2. ENOUGH IS KEPT ABOUT A SENT GIFT TO SEE THAT IT CHANGED.
//
// On gift_bookkeeping_syncs, the gift's row for one QuickBooks company:
//   sent_key          the gift as it was when it went, in one line (shared/numbers/sentGift.js SENT_KEY). The same line today: unchanged
//   sent_donor_id     whose gift it was then
//   sent_customer     the customer's name in QuickBooks, when Steward read it there
//   read_back_at      when a row from before this build was read from QuickBooks, for the date and the person it never kept
//   change_try        one update somebody pressed: its request number, the exact entry, and what the row says once it's there.
//                     Written before it goes, and gone once the answer is known (server/qbo/changed.js)
//   change_done_*     who said a change was made in QuickBooks by hand, and when
// Additive only; no saved row is written here. An older build reads none of these.
exports.run = async db => {
  for (const c of ["sent_key TEXT", "sent_donor_id TEXT", "sent_customer TEXT", "read_back_at TIMESTAMPTZ", "change_try JSONB", "change_done_at TIMESTAMPTZ", "change_done_by TEXT", "change_done_by_name TEXT"])
    await db.query(`ALTER TABLE gift_bookkeeping_syncs ADD COLUMN IF NOT EXISTS ${c}`);
};
