// server/db/changes/2027-01-02-fix305.js · FIX-305. WHAT TWO WEB SERVERS BOTH NEED TO KNOW.
//
// setup_runs.runner: which press of Start or Resume has the run (server/onboard/setup.js). The table is made here too, as that file
// makes it, because on a new database this runs first.
// import_column_answers: what AI said an import's columns are, for half an hour, by the organization and the file's fingerprint
// (server/imports/columnAnswers.js). A role for each column by its place. No name, no cell and no heading is in it.
exports.run = async db => {
  await db.query(`CREATE TABLE IF NOT EXISTS setup_runs (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  instruction_id TEXT, agent_run_id TEXT,
  -- planned | running | done | undone | failed
  status TEXT NOT NULL DEFAULT 'planned',
  site_url TEXT, tools JSONB NOT NULL DEFAULT '[]'::jsonb,
  site JSONB, files_read JSONB, plan JSONB, answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  steps JSONB NOT NULL DEFAULT '{}'::jsonb, readout JSONB, error TEXT,
  heartbeat_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ, completed_at TIMESTAMPTZ, undone_at TIMESTAMPTZ,
  created_by TEXT NOT NULL, created_by_name TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
)`);
  await db.query(`ALTER TABLE setup_runs ADD COLUMN IF NOT EXISTS runner TEXT`);
  await db.query(`CREATE TABLE IF NOT EXISTS import_column_answers (
    org_id TEXT NOT NULL, file_key TEXT NOT NULL, answer JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by TEXT NOT NULL, created_by_name TEXT, PRIMARY KEY (org_id, file_key))`);
};
