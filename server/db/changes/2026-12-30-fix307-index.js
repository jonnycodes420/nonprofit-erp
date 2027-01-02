// server/db/changes/2026-12-30-fix307-index.js · FIX-307. WHO WAS MERGED INTO THIS PERSON, FOUND WITHOUT READING EVERY MERGE.
//
// "Not a duplicate" goes with a person who is merged, so the thank-you list asks, for each two records that look alike, who was
// merged into them (shared/numbers/sameThanks.js ANSWERED). donor_merges_open answers the other way round. No row changes.
const { buildIndex } = require("../concurrentIndex");
exports.outsideTransaction = true;
exports.run = async db => {
  await buildIndex(db, "donor_merges_kept_open", `CREATE INDEX CONCURRENTLY IF NOT EXISTS donor_merges_kept_open ON donor_merges (kept_id) WHERE undone_at IS NULL`);
};
