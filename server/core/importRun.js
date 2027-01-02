// server/core/importRun.js · FIX-237. WHAT AN IMPORT'S OWN STEPS READ AND WRITE ON CORE'S TABLES.
//
//   toldOnce(orgId, importId)              is the import's one audit entry written already?
//   valuesWritten(newId, orgId, who, f)    one entry for the custom values a file wrote: on people, or on its gifts (BUILD-78 part 9)
//   filesArrived(orgId, interactionIds)    the lines that have a file attached: id → when the last one came
//   letterRefused(orgId, importId, line, name, why)  a file a notes file named, that Steward can't take: kept on its import, for the list
//   engagement(orgId, donorIds)            how engaged these people are, for a notes file's before and after
"use strict";
const { query, run } = require("../db/query");

const toldOnce = async (orgId, importId) => (await query("SELECT 1 FROM fin_audit_log WHERE org_id=? AND action='imported' AND entity_id=? LIMIT 1", [orgId, importId])).length > 0;

const valuesWritten = (id, orgId, who, { entity, detail }) => run(
  "INSERT INTO custom_field_events (id,org_id,entity,field_id,entity_id,event,detail,created_by,created_by_name) VALUES (?,?,?,NULL,NULL,'values_written',?,?,?)",
  [id, orgId, entity, detail, who.id, who.name]);

const filesArrived = async (orgId, ids) => new Map((await query(
  "SELECT interaction_id AS id, MAX(created_at) AS at FROM interaction_attachments WHERE org_id=? AND interaction_id = ANY(?::text[]) GROUP BY 1", [orgId, ids])).map(r => [r.id, new Date(r.at).getTime()]));

let keep = null;   // the import run's own writer (server/imports/runSaved.js), which registers it here
const onLetterRefused = fn => { keep = fn; };
const letterRefused = (orgId, importId, interactionId, name, why) => (keep && importId ? keep(orgId, importId, interactionId, name, why) : null);

async function engagement(orgId, donorIds) {
  const out = {};
  if (!donorIds.length) return out;
  const rows = await query(
    `SELECT COALESCE(s.band, 'none') AS band,
            EXISTS (SELECT 1 FROM interactions i WHERE i.org_id=? AND i.donor_id=d.id AND i.type NOT IN ('gift','payment','email_open')) AS has_history
       FROM donors d LEFT JOIN donor_scores s ON s.donor_id=d.id AND s.org_id=d.org_id
      WHERE d.org_id=? AND d.id = ANY(?)`, [orgId, orgId, donorIds]);
  for (const x of rows) { const k = x.has_history ? x.band : "no_history"; out[k] = (out[k] || 0) + 1; }
  return out;
}

module.exports = { toldOnce, valuesWritten, filesArrived, letterRefused, onLetterRefused, engagement };
