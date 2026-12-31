// server/imports/importedBefore.js · IMPORT-10 item 6. THE SAME FILE TWICE IS ASKED, NEVER ONE CLICK.
//
// On 12 Nov, after a 251-gift auction import, the importer showed the same file
// again with Import enabled, one click from importing every gift twice. Now a
// file this org imported in the last 30 days (and did not undo) is a question:
// "You imported this file on Nov 12 (251 gifts). Import again anyway?" Import
// waits for the answer (answers.importAgain = that import's id), and the
// commit refuses without it, whichever screen the file was opened from.
//
// The same file: the same cells (summary_json.fileKey, the preview's
// fingerprint, stored on every import from this build), or, for an import
// made before it, the same file name.
"use strict";

const DAYS = 30;
const SQL = `
  SELECT id, gifts_created, donors_created, committed_at
    FROM imports
   WHERE org_id = ? AND shape = 'sheet' AND committed_at IS NOT NULL AND reversed_at IS NULL
     AND committed_at > NOW() - INTERVAL '${DAYS} days'
     AND (summary_json->>'fileKey' = ? OR (summary_json->>'fileKey' IS NULL AND LOWER(source_filename) = LOWER(?)))
   ORDER BY (gifts_created > 0) DESC, committed_at, id LIMIT 1   -- the import that brought its gifts in
`;

// IMPORT-13: the earlier import's day and time in the org's zone (it was the database's UTC day)
const localDay = (at, tz) => new Date(at).toLocaleDateString("en-CA", { timeZone: tz || "UTC" });
const localWhen = (at, tz) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz || "UTC" });

// FIX-237 item 5 · THE SAME QUESTION AT THE WORKBOOK'S AND THE NOTES' DOORS, on the preview only. There a gift with no ID in the file, a
// line and a task all come in again, so nothing here says they are skipped. A run from before its cells were kept is known by its name.
async function sameFileAgain({ query, orgId, shapes, fileKey, fileName, timeZone }) {
  const [row] = await query(`
    SELECT id, shape, gifts_created, donors_created, committed_at, summary_json->'written' AS written FROM imports
     WHERE org_id = ? AND shape = ANY(?::text[]) AND committed_at IS NOT NULL AND reversed_at IS NULL AND undo_state IS NULL
       AND committed_at > NOW() - INTERVAL '${DAYS} days'
       AND (summary_json->>'fileKey' = ? OR ((summary_json->>'fileKey' IS NULL OR ?::text IS NULL) AND LOWER(source_filename) = LOWER(?)))
     ORDER BY (gifts_created > 0) DESC, committed_at, id LIMIT 1`, [orgId, shapes, fileKey || null, fileKey || null, String(fileName || "")]);
  if (!row) return null;
  const n = (v, one, many) => `${Number(v).toLocaleString("en-US")} ${Number(v) === 1 ? one : many}`;
  const gifts = Number(row.gifts_created) || 0, people = Number(row.donors_created) || 0, w = (typeof row.written === "string" ? JSON.parse(row.written) : row.written) || {};
  const what = row.shape === "history" ? [Number(w.interactions) && n(w.interactions, "line", "lines"), Number(w.tasks) && n(w.tasks, "open task", "open tasks")].filter(Boolean).join(" and ") || "no lines"
    : gifts ? n(gifts, "gift", "gifts") : n(people, "person", "people");
  return { importId: row.id, text: `You imported this file on ${localWhen(row.committed_at, timeZone)} (${what}). Import again anyway?`,
    hint: `${row.shape === "history" ? "Every line and task in it would be added a second time." : "Gifts without an ID in the file would be added a second time."} To replace the earlier import instead, undo it from Settings, Imports first.` };
}

async function importedBefore({ query, orgId, fileKey, fileName, u, answers, timeZone }) {
  const [row] = await query(SQL, [orgId, fileKey, String(fileName || "")]);
  if (!row) return null;
  const gifts = Number(row.gifts_created || 0), people = Number(row.donors_created || 0);
  const what = gifts ? `${gifts.toLocaleString("en-US")} ${gifts === 1 ? "gift" : "gifts"}` : `${people.toLocaleString("en-US")} ${people === 1 ? "person" : "people"}`;
  const said = { importId: row.id, day: localDay(row.committed_at, timeZone), gifts, sentence: `You imported this file on ${localWhen(row.committed_at, timeZone)} (${what}). Gifts already here are skipped.` };
  if ((answers || {}).importAgain !== row.id)
    u.questions.push({ id: "importedBefore", kind: "importedBefore", optional: false, ...said, text: `${said.sentence} Import again anyway?` });
  return said;
}

module.exports = { importedBefore, sameFileAgain, DAYS };
