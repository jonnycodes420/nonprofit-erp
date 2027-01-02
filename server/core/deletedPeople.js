// server/core/deletedPeople.js · FIX-54, moved from routes/sheetImport.js by FIX-152, unchanged.
//
// SOMEONE YOU DELETED STAYS DELETED. The matcher reads only the
// people still here, so a file naming a person she deleted made them again as
// "new". Every name the matcher calls new is asked of the people she deleted
// (by the old system's ID, the email, then the exact name); a record that
// matches one is not imported, and the preview says so with a Bring them back
// she has to press. A record merged into another is not a deletion.
// INTEGRITY-3: nor is a person an undo put in the trash because the undone
// file created them (their trash row says __created). An undo used to delete
// them outright, so a file imported again never met them; it still doesn't,
// and the same file imports again as it always did.
"use strict";

// fits: whether an ID's person is the row's (IMPORT-15, server/imports/fileIds.js fits). An ID under another name is not hers.
async function deletedPeopleIndex(query, orgId, fits) {
  const rows = await query(
    `SELECT d.id, d.name, d.salutation, d.middle_name, d.suffix, d.file_name_as_written, LOWER(TRIM(COALESCE(d.name,''))) AS lname, LOWER(TRIM(COALESCE(d.email,''))) AS email,
            LOWER(COALESCE(d.external_donor_id,'')) AS ext, d.external_donor_ids AS exts
       FROM donors d
      WHERE d.org_id=? AND d.deleted_at IS NOT NULL AND d.staged_import_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM donor_merges m WHERE m.org_id=d.org_id AND m.merged_id=d.id AND m.undone_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM deleted_records r WHERE r.org_id=d.org_id AND r.table_name='donors' AND r.record_id=d.id
                          AND r.restored_at IS NULL AND (r.row_data ->> '__created') = 'true')`, [orgId]);
  const byExt = new Map(), byEmail = new Map(), byName = new Map(), ever = await require("./everyName").everyName(query, orgId, rows.filter(r => r.ext || (r.exts && r.exts.length)));
  for (const r of rows) {
    let more = r.exts;
    if (typeof more === "string") { try { more = JSON.parse(more); } catch { more = []; } }
    for (const x of [r.ext, ...(Array.isArray(more) ? more : [])]) { const k = String(x || "").toLowerCase(); if (k && !byExt.has(k)) byExt.set(k, r); }
    if (r.email && !byEmail.has(r.email)) byEmail.set(r.email, r);
    if (r.lname && !byName.has(r.lname)) byName.set(r.lname, r);
  }
  return {
    find({ externalId, email, name }) {
      const ext = externalId && byExt.get(String(externalId).toLowerCase());
      if (ext && fits(ext, ever.get(ext.id), { name, email })) return { id: ext.id, name: ext.name, by: "the ID in your file" };
      const em = email && byEmail.get(String(email).trim().toLowerCase());
      if (em) return { id: em.id, name: em.name, by: "email" };
      const nm = name && byName.get(String(name).trim().toLowerCase());
      if (nm) return { id: nm.id, name: nm.name, by: "the same name" };
      return null;
    },
  };
}

module.exports = { deletedPeopleIndex };
