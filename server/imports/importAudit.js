// server/imports/importAudit.js · FIX-77 item 6. ONE PLAIN AUDIT ENTRY FOR EACH IMPORT.
//
// Fleet (20 to 21 Dec, reproduced on staging 68f0a5df): a spreadsheet import left "created · commit · imp_…" with no
// file and no counts, the classic importer's record step left "created import" with no summary, and its pipeline steps
// said "Created 1 donor" without the file. Nobody reading the log could say which file came in, or what it brought.
//
// Now each import, once its run is on file (the `imports` row), has ONE entry: who ran it (the row's actor), when (the
// entry's time), which file, how many people it added and matched, and how many gifts and dollars. Read from the run's
// own row, so it says what the Imports page says.
//
// The one audit write (middleware/auditTrail.js) still writes it. While the request that committed the run is still
// open, the entry IS that request's row (req.audit.*). A spreadsheet import finishes in a job after its request has
// answered 202, and then there is no request row left to improve: the job writes the one row itself through the
// middleware's own insert, the way a background sweep does (helpers-2.js writeAuditLog), stamped with the person who
// ran the file. Either way: one entry per import, never two.
"use strict";
const { query } = require("../db/query");
const cents = require("../money/cents");

const n = (k, one, many) => `${Number(k).toLocaleString("en-US")} ${Number(k) === 1 ? one : many}`;

// The sentence, from an imports row. Pure.
function sentence(row) {
  const file = row.source_filename || row.name || "a file";
  const parts = [];
  const added = Number(row.donors_created) || 0, matched = Number(row.donors_merged) || 0, gifts = Number(row.gifts_created) || 0;
  parts.push(added ? `${n(added, "person", "people")} added` : "no people added");
  if (matched) parts.push(`${n(matched, "person", "people")} matched to people already here`);
  const c = cents.storedCentsOr0(row.dollars_created);
  parts.push(gifts ? `${n(gifts, "gift", "gifts")} (${cents.formatCentsPlain(c)})` : "no gifts");
  return `Imported ${file}: ${parts.join(", ")}.`;
}

// The entry's fields, from the run's row.
function entry(row) {
  return { entityType: "import", entityId: row.id, label: row.source_filename || row.name || null, action: "imported",
    summary: sentence(row), count: (Number(row.donors_created) || 0) + (Number(row.gifts_created) || 0) };
}

// Called once a run is on file. `req` is the request that committed it (or started its job).
async function importCommitted(req, orgId, importId) {
  try {
    const [row] = await query(`SELECT id, name, source_filename, donors_created, donors_merged, gifts_created, dollars_created,
                                      actor_user_id, actor_user_name FROM imports WHERE id=? AND org_id=?`, [importId, orgId]);
    if (!row) return null;
    const e = entry(row);
    const open = req && req.audit && req.res && !req.res.headersSent;
    if (open) {
      req.audit.entity(e.entityType, e.entityId, e.label);
      req.audit.action(e.action);
      req.audit.summary(e.summary, { count: e.count });
      return e;
    }
    const M = require("../../middleware/auditTrail");
    await M.insertAuditRow({
      orgId, actorId: row.actor_user_id || "system:import", actorName: null,   // a row keeps the id; the name is read at display (resolveAuditNames)
      actorKind: row.actor_user_id && !String(row.actor_user_id).startsWith("system:") ? "user" : "system",
      action: e.action, entityType: e.entityType, entityId: e.entityId, entityLabel: e.label, changes: {}, before: null, after: null,
      summary: e.summary, recordCount: e.count, method: null, path: null, status: null, ip: null,
    });
    return e;
  } catch (err) { console.error("[import audit]", importId, err.message); return null; }
}

module.exports = { importCommitted, sentence, entry };
