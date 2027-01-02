// server/db/changes/2027-01-02-fix203.js · FIX-203. WHEN AN ORGANIZATION WAS ARCHIVED, AND THAT IT HAS CAUGHT UP SINCE.
exports.run = async db => {
  await db.query(`CREATE TABLE IF NOT EXISTS org_sleeps (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    slept_at TIMESTAMPTZ NOT NULL,
    woke_at TIMESTAMPTZ NOT NULL,
    first_day DATE NOT NULL,
    last_day DATE,
    long BOOLEAN NOT NULL,
    caught_up_at TIMESTAMPTZ,
    created_by TEXT NOT NULL,
    created_by_name TEXT)`);
  await db.query(`CREATE INDEX IF NOT EXISTS org_sleeps_org ON org_sleeps (org_id)`);
  await db.query(`ALTER TABLE pledges ADD COLUMN IF NOT EXISTS reminders_put_away_at TIMESTAMPTZ`);
};
