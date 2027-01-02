// server/atlas/regreetDrafts.js · FIX-302. A draft Steward wrote that still waits follows the greeting after a death
// and its Undo (server/core/afterDeath.js).
"use strict";
const { query, run } = require("../../db");

const STILL = "status = 'pending' AND sent_at IS NULL";
const ids = async orgId => (await query(`SELECT DISTINCT donor_id FROM agent_drafts WHERE org_id = ? AND ${STILL}`, [orgId])).map(r => r.donor_id);
const swap = async (orgId, donorId, fn) => {
  for (const r of await query(`SELECT id, body FROM agent_drafts WHERE org_id = ? AND donor_id = ? AND ${STILL}`, [orgId, donorId])) {
    const body = fn(r.body);
    if (body != null) await run("UPDATE agent_drafts SET body = ? WHERE id = ? AND org_id = ?", [body, r.id, orgId]);
  }
};

require("../core/afterDeath").on({ drafts: { atlas: { ids, swap } } });
