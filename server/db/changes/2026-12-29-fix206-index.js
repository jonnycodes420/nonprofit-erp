// server/db/changes/2026-12-29-fix206-index.js · FIX-206. THE PEOPLE ONE ADD STARTED ARE FOUND BY ITS MARK, without reading every journey.
const { buildIndex } = require("../concurrentIndex");
exports.outsideTransaction = true;
exports.run = db => buildIndex(db, "cultivation_plans_batch", `CREATE INDEX CONCURRENTLY IF NOT EXISTS cultivation_plans_batch ON cultivation_plans (org_id, batch_id) WHERE batch_id IS NOT NULL`);
