// server/outreach/unsubscribeRows.js · FIX-146. THE ROWS AN UNSUBSCRIBE WRITES HERE (server/core/unsubscribed.js asks).
// Loaded by server/boot/signalReaders.js.
"use strict";
const { queryTx, runTx, withTransaction } = require("../../db");
const { newId } = require("../shared/newId");

require("../core/unsubscribed").wire({
  // Pressed twice, it is saved once. A file's own line isn't them pressing it.
  async save(client, orgId, email, from, donorIds) {
    await runTx(client, `INSERT INTO email_suppressions (id, org_id, email, reason, source) SELECT ?,?,?,?,?
        WHERE NOT EXISTS (SELECT 1 FROM email_suppressions WHERE org_id=? AND LOWER(email)=? AND reason='unsubscribed' AND source NOT LIKE 'import:%')`,
    [newId("sup"), orgId, email, "unsubscribed", from, orgId, email]);
    if (donorIds.length) await runTx(client, "UPDATE sequence_enrollments SET status='unsubscribed', completed_at=NOW() WHERE org_id=? AND status='active' AND donor_id = ANY(?)", [orgId, donorIds]);
  },
  saveEverywhere: (email, from, donorIds) => withTransaction(async client => {
    await runTx(client, "INSERT INTO email_suppressions (id, org_id, email, reason, source) VALUES (?,?,?,?,?)", [newId("sup"), null, email, "unsubscribed", from]);
    await runTx(client, "UPDATE sequence_enrollments SET status='unsubscribed', completed_at=NOW() WHERE status='active' AND donor_id = ANY(?)", [donorIds]);
  }),
  since: async (client, orgId, emails, when) => (await queryTx(client, `SELECT 1 AS n FROM email_suppressions
      WHERE org_id=? AND LOWER(email) = ANY(?) AND reason='unsubscribed' AND source NOT LIKE 'import:%' AND created_at > ? LIMIT 1`, [orgId, emails, when])).length > 0,
});
