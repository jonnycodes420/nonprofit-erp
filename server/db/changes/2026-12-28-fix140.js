// server/db/changes/2026-12-28-fix140.js · FIX-140. WHAT A KEPT DRIFT ANSWER WAS WORKED OUT FROM.
//
// gifts_seen: the snapshot taken before the person's gifts were read. had_gifts: whether there were any. seen_at: the save
// that wrote them, equal to computed_at unless the build before this one saved over the answer. All empty on a row saved
// before this build, and such a row is worked out again. What reads them: shared/numbers/driftKeptSql.js.
exports.run = async db => {
  await db.query(`ALTER TABLE donor_drift ADD COLUMN IF NOT EXISTS gifts_seen PG_SNAPSHOT,
    ADD COLUMN IF NOT EXISTS had_gifts BOOLEAN, ADD COLUMN IF NOT EXISTS seen_at TIMESTAMPTZ`);
};
