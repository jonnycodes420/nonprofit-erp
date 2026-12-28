// server/db/changes/2026-12-28-fix132-index.js · FIX-132. TWO ROWS OF ONE CAMPAIGN NEVER CARRY AN EMAIL TO ONE ADDRESS.
//
// What makes "Pressing Send again never mails anyone twice" true when two sends of a campaign run at the same moment.
// Partial: address_key is only on a row that carries an email (2026-12-28-fix132-columns.js), so no older row is in it.
const { buildIndex } = require("../concurrentIndex");
exports.outsideTransaction = true;
exports.run = db => buildIndex(db, "campaign_recipients_one_per_address",
  `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS campaign_recipients_one_per_address ON campaign_recipients (campaign_id, address_key) WHERE address_key IS NOT NULL`);
