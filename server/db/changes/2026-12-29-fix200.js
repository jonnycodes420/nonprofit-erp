// server/db/changes/2026-12-29-fix200.js · FIX-200. HOW A NAME IS PRINTED, REMEMBERED.
//
// print_names, one row per answer:
//   person_ids          everybody the answer was about. A merge moves them, an erasure takes the row
//   speaks_for_person_ids   those of them it still answers for: somebody answered again since leaves it. A merge moves these too, so
//                       an old "don't print" for the record that went away still speaks for the one that stayed
//   told_person_ids         people who gave only anonymously whose name she was told is in this one, and printed anyway (a namesake)
//   print_as, off       the name to print, or "don't print"
//   based_on            a fingerprint of what she was looking at: who was shown, their names, who has died and why it was asked
//   settled_rows        the older answers this one took over from, so its Undo hands them back
exports.run = async db => {
  await db.query(`CREATE TABLE IF NOT EXISTS print_names (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    person_ids TEXT[] NOT NULL,
    speaks_for_person_ids TEXT[] NOT NULL DEFAULT '{}',
    told_person_ids TEXT[] NOT NULL DEFAULT '{}',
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
