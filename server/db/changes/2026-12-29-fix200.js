// server/db/changes/2026-12-29-fix200.js · FIX-200. HOW A NAME IS PRINTED, REMEMBERED.
//
// print_names, one row per answer:
//   person_ids          everybody the answer was about. A merge moves them, an erasure takes the row
//   settled_person_ids  those of them somebody has answered for again since; this row no longer speaks for them
//   print_as, off       the name to print, or "don't print"
//   based_on            a fingerprint of what she was looking at: who was shown, their names, who has died and why it was asked
//   settled_rows        the older answers this one took over from, so its Undo hands them back
exports.run = async db => {
  await db.query(`CREATE TABLE IF NOT EXISTS print_names (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    person_ids TEXT[] NOT NULL,
    settled_person_ids TEXT[] NOT NULL DEFAULT '{}',
    print_as TEXT,
    off BOOLEAN NOT NULL DEFAULT FALSE,
    based_on TEXT NOT NULL DEFAULT '',
    settled_rows TEXT[] NOT NULL DEFAULT '{}',
    created_by TEXT NOT NULL,
    created_by_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await db.query(`CREATE INDEX IF NOT EXISTS print_names_org ON print_names (org_id)`);
  await db.query(`ALTER TABLE orgs ADD COLUMN IF NOT EXISTS name_levels JSONB`);
};
