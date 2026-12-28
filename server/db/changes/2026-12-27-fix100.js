// server/db/changes/2026-12-27-fix100.js · FIX-100. MONEY HAS TWO DECIMAL PLACES ON A NEW DATABASE TOO.
//
// The old script (ddl/part2.js, BUILD-73) makes ten money columns NUMERIC(12,2), but it adds four of them further down than the
// step that does it. So a new database got those four right only when the script ran a second time, which every edit under
// server/db/ used to cause. It runs once now, so this finishes the job. Where they are already right it does nothing.
//
// Safe because: the build before this one makes the same change to the same columns itself, each time its script runs.
exports.run = async db => {
  for (const [tbl, col] of [["gifts", "cover_fee_amount"], ["gifts", "deductible_amount"], ["pledges", "amount"], ["recurring_subscriptions", "amount"]]) {
    await db.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema='public' AND table_name='${tbl}' AND column_name='${col}'
                   AND data_type='numeric' AND numeric_scale IS DISTINCT FROM 2) THEN
        ALTER TABLE ${tbl} ALTER COLUMN ${col} TYPE NUMERIC(12,2) USING ROUND(${col}::numeric, 2);
      END IF;
    END $$;`);
  }
};
