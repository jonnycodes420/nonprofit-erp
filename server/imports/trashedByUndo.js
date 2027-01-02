// server/imports/trashedByUndo.js · IMPORT-14 item 2. THE SAME FILE AFTER ITS UNDO
// BRINGS ITS PEOPLE BACK, NOT COPIES OF THEM.
//
// An import's Undo sends the people its file created to the trash (INTEGRITY-3,
// a trash row with __created). Importing that file again made every one of them
// a second time, beside the copy in the trash: FIX-54's deleted-people check
// leaves them out on purpose so the file imports as it always did. Now a person
// in the trash because an undo of their own file put them there is matched by
// the old system's ID or the email (never a name alone), counted on the preview
// as coming back from the trash, and brought back by the import's write, inside
// its one transaction, through the one door back (personTrash.bringPeopleBack).
// The bring-back is stamped for this file and this person (restoredPeople.js),
// so the import claims them and its own Undo puts them back on that trash row.
"use strict";

async function undoneIndex(query, orgId) {
  const rows = await query(
    `SELECT d.id, d.name, d.salutation, d.middle_name, d.suffix, d.file_name_as_written, LOWER(TRIM(COALESCE(d.email,''))) AS email, LOWER(COALESCE(d.external_donor_id,'')) AS ext, d.external_donor_ids AS exts
       FROM donors d
      WHERE d.org_id=? AND d.deleted_at IS NOT NULL AND d.staged_import_id IS NULL
        AND EXISTS (SELECT 1 FROM deleted_records r WHERE r.org_id=d.org_id AND r.table_name='donors' AND r.record_id=d.id
                      AND r.restored_at IS NULL AND (r.row_data ->> '__created') = 'true' AND (r.row_data ->> '__importUndo') IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM donor_merges m WHERE m.org_id=d.org_id AND m.merged_id=d.id AND m.undone_at IS NULL)
      ORDER BY d.created_at ASC NULLS LAST, d.id`, [orgId]);
  const byExt = new Map(), byEmail = new Map(), merged = await require("../core/atOneEmail").foldedNames(query, orgId, rows.map(r => r.id)), ever = await require("../core/everyName").everyName(query, orgId, rows);
  for (const r of rows) {
    let more = r.exts;
    if (typeof more === "string") { try { more = JSON.parse(more); } catch { more = []; } }
    for (const x of [r.ext, ...(Array.isArray(more) ? more : [])]) { const k = String(x || "").toLowerCase(); if (k && !byExt.has(k)) byExt.set(k, r); }
    if (r.email) byEmail.set(r.email, [...(byEmail.get(r.email) || []), { id: r.id, r, names: [require("../core/asWritten").nameOf(r), ...(merged.get(r.id) || [])] }]);
  }
  const fits = await require("./fileIds").fits();   // IMPORT-15
  return {
    size: rows.length,
    // FIX-152: the ID first, then the email and the name (shared/sheetRead/oneEmail.js), one record for each of them. -> [[person, { id, name, by }]]
    async place(people) {
      if (!rows.length) return [];
      const { placeAtEmail } = await import("../../shared/sheetRead/oneEmail.js"), out = [], taken = new Set(), at = new Map();
      for (const p of people) {
        const x = p.externalId && byExt.get(String(p.externalId).toLowerCase()), a = x && fits(x, ever.get(x.id), { name: (p.people[0] || p).name, email: p.email }) ? x : null, e = String(p.email || "").trim().toLowerCase();
        if (a && !taken.has(a.id)) { taken.add(a.id); out.push([p, { id: a.id, name: a.name, by: "the ID in your file" }]); }
        else if (byEmail.has(e)) at.set(e, [...(at.get(e) || []), p]);
      }
      for (const [e, ps] of at) {
        const here = byEmail.get(e).filter(x => !taken.has(x.id));
        placeAtEmail(ps.map(p => (p.people.length > 1 ? [p.people[0].name] : require("./sameEmail").namesIn(p))), here).forEach(({ who }, i) => {
          if (who && !taken.has(who.id)) { taken.add(who.id); out.push([ps[i], { id: who.id, name: who.r.name, by: "email" }]); }
        });
      }
      return out;
    },
  };
}

// Inside the import's write: bring them back, stamped for this file and person.
async function bringBackForImport(orgId, ids, who, fileKey) {
  if (!ids.length) return [];
  const { ambientClient } = require("../db/query");
  await require("../donors/personTrash").dropUndoneMarks(orgId, ids, ambientClient());   // FIX-104: not what the undone file marked
  const back = await require("../donors/personTrash").bringPeopleBack(orgId, ids, { exceptMerged: true, touch: true, client: ambientClient() });
  await require("./restoredPeople").markBroughtBack(require("../../db"), orgId, back, who, fileKey);
  return back;
}

module.exports = { undoneIndex, bringBackForImport };
