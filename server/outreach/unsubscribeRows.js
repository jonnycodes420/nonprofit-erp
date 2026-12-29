// server/outreach/unsubscribeRows.js · FIX-146. THE ROWS AN UNSUBSCRIBE WRITES HERE (server/core/unsubscribed.js asks).
// Loaded by server/boot/signalReaders.js.
"use strict";
const { query, runTx, withTransaction } = require("../../db");
const { newId } = require("../shared/newId");

require("../core/unsubscribed").wire({
  // Pressed twice, it is saved once: a line newer than `changed` already says it. A file's own line isn't them pressing it.
  // clock_timestamp: after the mark, which is set in the same transaction.
  async save(client, orgId, email, from, donorIds, changed) {
    await runTx(client, `INSERT INTO email_suppressions (id, org_id, email, reason, source, created_at) SELECT ?,?,?,?,?, clock_timestamp()
        WHERE NOT EXISTS (SELECT 1 FROM email_suppressions WHERE org_id=? AND LOWER(email)=? AND reason='unsubscribed' AND source NOT LIKE 'import:%'
          AND created_at > COALESCE(?::timestamptz, '-infinity'))`,
    [newId("sup"), orgId, email, "unsubscribed", from, orgId, email, changed]);
    if (donorIds.length) await runTx(client, "UPDATE sequence_enrollments SET status='unsubscribed', completed_at=NOW() WHERE org_id=? AND status='active' AND donor_id = ANY(?)", [orgId, donorIds]);
  },
  // FIX-241: an erased person who was marked do not email. A file's own line goes when that file is undone, so it doesn't count as one that is there.
  keep: (client, orgId, emails, from) => runTx(client, `INSERT INTO email_suppressions (id, org_id, email, reason, source)
      SELECT 'sup_' || LEFT(REPLACE(gen_random_uuid()::text, '-', ''), 20), ?, a.e, 'unsubscribed', ? FROM UNNEST(?::text[]) AS a(e)
       WHERE NOT EXISTS (SELECT 1 FROM email_suppressions s WHERE s.org_id = ? AND LOWER(s.email) = a.e AND s.source NOT LIKE 'import:%')`, [orgId, from, emails, orgId]),
  saveEverywhere: (email, from, donorIds) => withTransaction(async client => {
    await runTx(client, "INSERT INTO email_suppressions (id, org_id, email, reason, source) VALUES (?,?,?,?,?)", [newId("sup"), null, email, "unsubscribed", from]);
    await runTx(client, "UPDATE sequence_enrollments SET status='unsubscribed', completed_at=NOW() WHERE status='active' AND donor_id = ANY(?)", [donorIds]);
  }),
  stopped: async (orgId, emails) => new Set((emails.length ? await query(`SELECT DISTINCT LOWER(email) AS e FROM email_suppressions
      WHERE (org_id=? OR org_id IS NULL) AND LOWER(email) = ANY(?::text[]) AND source NOT LIKE 'import:%'`, [orgId, emails]) : []).map(r => r.e)),
  since: async (q, orgId, emails, when) => (emails.length ? await q(`SELECT DISTINCT LOWER(TRIM(email)) AS e FROM email_suppressions
      WHERE org_id=? AND LOWER(email) = ANY(?::text[]) AND reason='unsubscribed' AND source NOT LIKE 'import:%' AND created_at > ?`, [orgId, emails, when]) : []).map(r => r.e),
});
