// server/db/changes/2027-01-02-fix303.js · FIX-303. HOW LONG EVERY DATABASE CONNECTION WAS IN USE.
//
// The Capacity card's two counts: the seconds a process looked at its connections, and those with every one in use. The table
// is made here too, as server/perf/capacity.js makes it, because on a new database this runs before that does.
exports.run = async db => {
  await db.query(`CREATE TABLE IF NOT EXISTS capacity_samples (
    at TIMESTAMPTZ NOT NULL DEFAULT NOW(), process TEXT NOT NULL, role TEXT NOT NULL,
    lag_p95 REAL, busy_pct REAL, req_p95 REAL, req_n INTEGER, pool_wait_p95 REAL, pool_peak INTEGER, pool_max INTEGER,
    queue_oldest_s INTEGER, failed_hour INTEGER)`);
  await db.query(`ALTER TABLE capacity_samples ADD COLUMN IF NOT EXISTS pool_seconds INTEGER`);
  await db.query(`ALTER TABLE capacity_samples ADD COLUMN IF NOT EXISTS pool_full_seconds INTEGER`);
};
