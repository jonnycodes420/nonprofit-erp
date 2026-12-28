// server/db/changes/2026-12-27-fix95-index.js · FIX-95. AN UNDO FINDS WHO UNSUBSCRIBED WITHOUT READING THE WHOLE LIST.
//
// It asks once a person whether their address is on the list, and every reader compares it in lower case.
const { buildIndex } = require("../concurrentIndex");
exports.outsideTransaction = true;
exports.run = db => buildIndex(db, "idx_email_suppressions_lower", `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_email_suppressions_lower ON email_suppressions (LOWER(email))`);
