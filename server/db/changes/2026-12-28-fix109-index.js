// server/db/changes/2026-12-28-fix109-index.js · FIX-109. ONE EVENT, ONE ADDRESS, ONE MESSAGE; ONE KEY, ONE ADDRESS, ONE ROW.
//
// Both partial: no row from before this build has either column (2026-12-28-fix109-columns.js). The third finds the few messages
// that were closed because their gift was taken out, which the pass asks about each minute (webhooksOut.js putBack).
const { buildIndex } = require("../concurrentIndex");
exports.outsideTransaction = true;
exports.run = async db => {
  await buildIndex(db, "webhook_deliveries_event_once",
    `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS webhook_deliveries_event_once ON webhook_deliveries (endpoint_id, event_key) WHERE event_key IS NOT NULL`);
  await buildIndex(db, "webhook_endpoints_key_url",
    `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS webhook_endpoints_key_url ON webhook_endpoints (api_key_id, url) WHERE api_key_id IS NOT NULL`);
  await buildIndex(db, "webhook_deliveries_taken_out",
    `CREATE INDEX CONCURRENTLY IF NOT EXISTS webhook_deliveries_taken_out ON webhook_deliveries (gave_up_at) WHERE outcome = 'taken_out' AND delivered_at IS NULL`);
};
