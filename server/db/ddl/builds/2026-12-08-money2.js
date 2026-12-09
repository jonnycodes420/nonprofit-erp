// server/db/ddl/builds/2026-12-08-money2.js · MONEY-2.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
// Item 1 · a posting whose last ledger row goes is undone, by whichever door took the rows. An import's undo, a
//   gift delete, a merge and a refund's removal each delete fin_transactions rows by gift; none of them knew the
//   posting batch (ledger_post_batches) those rows came from, so Finance kept a live Undo on an empty batch. A
//   statement trigger stamps undone_at (undone_by 'system:gifts-removed') on any batch left with no rows. The
//   posting's own Undo (server/finance/ledgerPost.js) then writes its person over that stamp, in the same
//   transaction. Rows deleted before this file existed are listed by scripts/ops/money2-undone-postings.js (dry run).
//
// Item 3 · thank_you_drafts.amount_note / amount_note_kind: the line a draft carries after a refund changed its gift.
//   'restated': Steward rewrote its own words to the amount after refunds. 'changed': the words are not Steward's
//   (hand-written), so they stay and the note says "Amount changed since you wrote this".
async function run(pool) {
  await pool.query(`
    CREATE OR REPLACE FUNCTION ledger_post_batches_emptied() RETURNS trigger AS $$
    BEGIN
      UPDATE ledger_post_batches b
         SET undone_at = NOW(), undone_by = 'system:gifts-removed', undone_by_name = 'Taken off with its gifts'
       WHERE b.undone_at IS NULL
         AND b.id IN (SELECT DISTINCT g.post_batch_id FROM gone g WHERE g.post_batch_id IS NOT NULL)
         AND NOT EXISTS (SELECT 1 FROM fin_transactions f WHERE f.org_id = b.org_id AND f.post_batch_id = b.id);
      RETURN NULL;
    END $$ LANGUAGE plpgsql`);
  await pool.query(`DROP TRIGGER IF EXISTS trg_ledger_post_batches_emptied ON fin_transactions`);
  await pool.query(`CREATE TRIGGER trg_ledger_post_batches_emptied AFTER DELETE ON fin_transactions
                      REFERENCING OLD TABLE AS gone FOR EACH STATEMENT EXECUTE FUNCTION ledger_post_batches_emptied()`);
  await pool.query(`ALTER TABLE thank_you_drafts ADD COLUMN IF NOT EXISTS amount_note TEXT`);
  await pool.query(`ALTER TABLE thank_you_drafts ADD COLUMN IF NOT EXISTS amount_note_kind TEXT`);
}
module.exports = { run };
