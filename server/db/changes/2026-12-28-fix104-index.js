// server/db/changes/2026-12-28-fix104-index.js · FIX-104. A NEW PERSON'S DO-NOT MARKS ARE FOUND WITHOUT READING THE WHOLE TRASH.
//
// Every new person with an email is looked up once among the deleted ones (2026-12-28-fix104.js, which says why these start with
// the email and the id, not the organization). donors_org_email keeps an address as it was typed, so an old one with a stray
// space would be missed; the first here keeps it trimmed, and only for deleted people. The other two answer, for one person, "was
// this record merged into another?" and "did an import's Undo take it away?".
const { buildIndex } = require("../concurrentIndex");
exports.outsideTransaction = true;
exports.run = async db => {
  await buildIndex(db, "donors_deleted_email", `CREATE INDEX CONCURRENTLY IF NOT EXISTS donors_deleted_email ON donors (LOWER(TRIM(email)), org_id) WHERE deleted_at IS NOT NULL`);
  await buildIndex(db, "donor_merges_open", `CREATE INDEX CONCURRENTLY IF NOT EXISTS donor_merges_open ON donor_merges (merged_id) WHERE undone_at IS NULL`);
  await buildIndex(db, "deleted_records_open_person", `CREATE INDEX CONCURRENTLY IF NOT EXISTS deleted_records_open_person ON deleted_records (record_id) WHERE table_name = 'donors' AND restored_at IS NULL`);
};
