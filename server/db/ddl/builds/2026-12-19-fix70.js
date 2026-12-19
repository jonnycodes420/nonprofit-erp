// server/db/ddl/builds/2026-12-19-fix70.js · FIX-70 item 6. A STARTED GIFT THAT WAS FINISHED STAYS FINISHED.
//
// "Started, not finished" was worked out on every read from the gifts on file now, so a gift that came in and was later
// voided (deleted, refunded in full) put its start back on the list. The start now keeps that it was finished.
//
// Additive only; no row is written here (server/give/giftStartSteps.js closes the ones already stale, hourly).
//   gift_starts.closed_at        when it was finished; a closed start is never on the list again
//   gift_starts.closed_reason    'gave', or 'voided' (the gift came and was then taken off)
//   gift_starts.closed_gift_id   the gift that finished it
async function run(pool) {
  await pool.query(`ALTER TABLE gift_starts ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE gift_starts ADD COLUMN IF NOT EXISTS closed_reason TEXT`);
  await pool.query(`ALTER TABLE gift_starts ADD COLUMN IF NOT EXISTS closed_gift_id TEXT`);
  await pool.query(`CREATE INDEX IF NOT EXISTS gift_starts_org_email ON gift_starts (org_id, LOWER(email))`);
  // Each start looks its person up by email. Without this it read every donor of the org per start: 7 seconds at 30,000
  // donors and 600 starts, on a number the Thread now shows; 20 ms with it (the older email index is across every org).
  await pool.query(`CREATE INDEX IF NOT EXISTS donors_org_email ON donors (org_id, LOWER(email))`);
}

module.exports = { run };
