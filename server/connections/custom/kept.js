// server/connections/custom/kept.js · FIX-111. WHAT A SCREEN READS AND WRITES ABOUT THE MESSAGES KEPT FOR ONE CONNECTION.
// The setup page's routes (server/give/customRoutes.js) ask here, so the four tables stay with the code that owns them.
"use strict";
const { query } = require("../../db/query");
const { newId } = require("../../shared/newId");
const parse = v => (typeof v === "string" ? JSON.parse(v) : v);

const LOOKED_AT = 25;
// Newest first, with their words.
const recent = (orgId, sourceId) => query("SELECT id, body, received_at, pasted FROM source_messages WHERE org_id=? AND source_id=? AND blanked_at IS NULL ORDER BY seq DESC LIMIT ?", [orgId, sourceId, LOOKED_AT])
  .then(rows => rows.map(r => ({ ...r, body: parse(r.body) })));
// How many a read would look at: the new ones, and with `all` the ones that wait too.
const toRead = (orgId, sourceId, all) => query(`SELECT COUNT(*) FILTER (WHERE state='new')::int + CASE WHEN ?::boolean THEN COUNT(*) FILTER (WHERE state='waiting')::int ELSE 0 END AS n
   FROM source_messages WHERE org_id=? AND source_id=?`, [all, orgId, sourceId]).then(r => r[0].n);
const message = (orgId, sourceId, id) => query("SELECT id, body, received_at, pasted, state, blanked_at FROM source_messages WHERE id=? AND org_id=? AND source_id=?", [id, orgId, sourceId])
  .then(r => (r[0] ? { ...r[0], body: r[0].body == null ? null : parse(r[0].body) } : null));
// Each save is its own row, with who and when. The newest is the one in use.
const saveMapping = (orgId, sourceId, mapping, who) => query("INSERT INTO source_mappings (id, org_id, source_id, mapping, created_by, created_by_name) VALUES (?,?,?,?::jsonb,?,?) RETURNING id", [newId("smap"), orgId, sourceId, JSON.stringify(mapping), who.id, who.name]);
const setSecret = (orgId, sourceId, sealed) => query("UPDATE source_addresses SET signing_sealed=? WHERE org_id=? AND source_id=? AND closed_at IS NULL RETURNING id", [sealed, orgId, sourceId]);
const startAgain = (orgId, sourceId) => query("UPDATE source_addresses SET stopped_at=NULL, hour_start=NULL, hour_count=0 WHERE org_id=? AND source_id=? AND closed_at IS NULL RETURNING id", [orgId, sourceId]);
// Which gift a refund is of stays beside whatever else she answers about it.
const answer = (orgId, sourceId, problem, how, who, value) => query("UPDATE source_message_gifts SET answer=COALESCE(answer, '{}'::jsonb) || ?::jsonb, updated_at=NOW() WHERE org_id=? AND source_id=? AND problem=? AND state='waiting' RETURNING n",
  [JSON.stringify({ ...(how === "which" ? { which: value } : { do: how }), by: who.id, byName: who.name, at: new Date().toISOString() }), orgId, sourceId, problem]);

module.exports = { recent, toRead, message, saveMapping, setSecret, startAgain, answer };
