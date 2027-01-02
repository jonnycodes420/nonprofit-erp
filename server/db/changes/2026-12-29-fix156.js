// server/db/changes/2026-12-29-fix156.js · FIX-156. A TAX LETTER IS ITS OWN FACT ON A GIFT: when it was marked sent, and by whom.
exports.run = async db => {
  await db.query(`ALTER TABLE gifts ADD COLUMN IF NOT EXISTS tax_letter_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS tax_letter_by TEXT, ADD COLUMN IF NOT EXISTS tax_letter_by_name TEXT`);
};
