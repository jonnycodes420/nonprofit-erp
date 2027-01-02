// server/majorGifts/regreetDrafts.js · FIX-302. A waiting milestone draft nobody has reviewed follows the greeting
// after a death and its Undo (server/core/afterDeath.js). One somebody reviewed is left as they wrote it.
"use strict";
const { query, run } = require("../../db");

const STILL = "status = 'pending_review' AND reviewed_at IS NULL";
const ids = async orgId => (await query(`SELECT DISTINCT donor_id FROM milestone_drafts WHERE org_id = ? AND ${STILL}`, [orgId])).map(r => r.donor_id);
const read = (orgId, donorId) => query(`SELECT id, body FROM milestone_drafts WHERE org_id = ? AND donor_id = ? AND ${STILL}`, [orgId, donorId]);
// Only onto the words that were read, and only while it still waits.
const write = (orgId, id, body, was) => run(`UPDATE milestone_drafts SET body = ? WHERE id = ? AND org_id = ? AND body = ? AND ${STILL}`, [body, id, orgId, was]);

require("../core/afterDeath").on({ drafts: { milestone: { ids, read, write } } });
