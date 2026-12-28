// server/db/changes/2026-12-28-fix109-index.js · FIX-109. ONE EVENT, ONE ADDRESS, ONE MESSAGE; ONE KEY, ONE ADDRESS, ONE ROW.
//
// Both partial: no row from before this build has either column (2026-12-28-fix109-columns.js).
const { buildIndex } = require("../concurrentIndex");
exports.outsideTransaction = true;
exports.run = async db => {
  await buildIndex(db, "webhook_deliveries_event_once",
    `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS webhook_deliveries_event_once ON webhook_deliveries (endpoint_id, event_key) WHERE event_key IS NOT NULL`);
  await buildIndex(db, "webhook_endpoints_key_url",
    `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS webhook_endpoints_key_url ON webhook_endpoints (api_key_id, url) WHERE api_key_id IS NOT NULL`);
};
