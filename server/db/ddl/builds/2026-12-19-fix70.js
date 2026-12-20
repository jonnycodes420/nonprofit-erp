// server/db/ddl/builds/2026-12-19-fix70.js · FIX-70 item 1. WHAT A LIST NEEDS OF A STATEMENT, WITHOUT OPENING THE PAPER.
//
// A statement's snapshot holds everything the paper prints, the org's logo included (tens of KB each). The year-end screen
// read every snapshot, and once for every person on file, to find the name, the members and the three legal fields.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
//   steward_statement_facts(snapshot)  the few fields a list reads: the name, the members, the year, the day it waits for, what it replaces, the legal
//                        fields printed on it and its lines of property. It reads the snapshot once.
//   receipts.facts       those fields, kept beside a statement by a trigger whenever its snapshot is written, so an erasure
//                        that rewrites the snapshot rewrites these too. A statement from before has none, and a reader
//                        works them out from the snapshot (server/receipts/statementFacts.js).
//   idx_statement_run_items_receipt    which run made a statement: without it the year's sum read every run's items again for
//                        each statement, which is what timed the screen out on staging.
//   idx_receipts_household_statements  the standing household statements of a year, looked through for each person a run makes.
//
// Item 6. A STARTED GIFT THAT WAS FINISHED STAYS FINISHED.
//
// "Started, not finished" was worked out on every read from the gifts on file now, so a gift that came in and was later
// voided (deleted, refunded in full) put its start back on the list. The start now keeps that it was finished.
//
// Additive only; no row is written here (server/give/giftStartSteps.js closes the ones already stale, hourly).
//   gift_starts.closed_at        when it was finished; a closed start is never on the list again
//   gift_starts.closed_reason    'gave', or 'voided' (the gift came and was then taken off)
//   gift_starts.closed_gift_id   the gift that finished it
async function run(pool) {
  await pool.query(`ALTER TABLE receipts ADD COLUMN IF NOT EXISTS facts JSONB`);
  await pool.query(`CREATE OR REPLACE FUNCTION steward_statement_facts(snap JSONB) RETURNS JSONB LANGUAGE sql IMMUTABLE AS $fn$
    SELECT jsonb_strip_nulls(jsonb_build_object('donorName', s -> 'donorName', 'memberIds', s -> 'memberIds', 'holdUntil', s -> 'holdUntil',
             'taxYear', s -> 'taxYear', 'household', s -> 'household', 'replaces', s -> 'replaces', 'replacesSent', s -> 'replacesSent',
             'orgLegalName', s -> 'orgLegalName', 'orgEin', s -> 'orgEin', 'orgAddress', s -> 'orgAddress',
             'lineItems', (SELECT jsonb_agg(l) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s -> 'lineItems') = 'array' THEN s -> 'lineItems' ELSE '[]'::jsonb END) l WHERE l ->> 'kind' = 'property')))
      FROM (SELECT snap - 'orgLogo' AS s OFFSET 0) x $fn$`);
  await pool.query(`CREATE OR REPLACE FUNCTION steward_keep_statement_facts() RETURNS TRIGGER LANGUAGE plpgsql AS $fn$
    BEGIN
      NEW.facts := CASE WHEN NEW.type IN ('year_end', 'household_year_end') THEN steward_statement_facts(NEW.snapshot) END;
      RETURN NEW;
    END; $fn$`);
  const { rows } = await pool.query(`SELECT 1 FROM pg_trigger WHERE tgname = 'trg_receipts_facts'`);
  if (!rows.length) await pool.query(`CREATE TRIGGER trg_receipts_facts BEFORE INSERT OR UPDATE OF snapshot ON receipts FOR EACH ROW EXECUTE FUNCTION steward_keep_statement_facts()`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_statement_run_items_receipt ON statement_run_items (receipt_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_receipts_household_statements ON receipts (org_id, tax_year) WHERE type = 'household_year_end' AND voided_at IS NULL`);
  await pool.query(`ALTER TABLE gift_starts ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE gift_starts ADD COLUMN IF NOT EXISTS closed_reason TEXT`);
  await pool.query(`ALTER TABLE gift_starts ADD COLUMN IF NOT EXISTS closed_gift_id TEXT`);
  await pool.query(`CREATE INDEX IF NOT EXISTS gift_starts_org_email ON gift_starts (org_id, LOWER(email))`);
  // Each start looks its person up by email. Without this it read every donor of the org per start: 7 seconds at 30,000
  // donors and 600 starts, on a number the Thread now shows; 20 ms with it (the older email index is across every org).
  await pool.query(`CREATE INDEX IF NOT EXISTS donors_org_email ON donors (org_id, LOWER(email))`);
}

module.exports = { run };
