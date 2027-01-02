// server/imports/eraseJobs.js · FIX-241. A FILE SENT TO STEWARD TO LOAD LOSES AN ERASED PERSON'S LINE.
// The rule, and how a line is known to be theirs, is in server/erasure/fileLines.js. Loaded by server/boot/signalReaders.js.
"use strict";
const ALSO = require("../erasure/alsoErase");
const W = require("../erasure/eraseWords");
const FILES = require("../erasure/fileWords");
const LINES = require("../erasure/fileLines");
const { open, same } = require("../erasure/uploads");

ALSO.onFamily("files-to-load", async ({ step, orgId, about, whole }) => {
  if (!whole || !W.needles(about).length) return;
  const C = LINES.reader(about);
  const jobs = (await step(`SELECT id, file_name, note, file_data, sheets, mapping, mapped_at FROM onboard_concierge_jobs WHERE org_id = $1`, [orgId])).rows;
  for (const j of jobs) {
    const sheets = open(j.sheets), left = Array.isArray(sheets) ? sheets.map(s => ({ ...s, name: C.swap(s.name), grid: C.rows(s.grid || []) })) : sheets;
    const hit = !same(sheets, left) || (j.file_data && await FILES.inFile(j.file_data, C));
    if (!hit && !C.names(`${j.file_name} ${j.note || ""} ${JSON.stringify(j.mapping) || ""}`)) continue;
    let bytes = j.file_data;
    if (hit && bytes) {
      const was = /\.(csv|tsv|txt)$/i.test(j.file_name) ? LINES.letters(bytes) : null, now = was && C.text(was.text), again = was && was.write(now);
      // A name still in it is somebody else's when it reads as a name here and going over the lines again changes nothing.
      bytes = again && (!(await FILES.inFile(again, C)) || (C.names(now) && C.text(now) === now)) ? again : null;
    }
    await step(`UPDATE onboard_concierge_jobs SET sheets = $3::jsonb, file_data = $4, file_size = $5, file_name = $6, note = $7, mapping = $8::jsonb, load_error = NULL,
         map_error = CASE WHEN $4::bytea IS NULL AND mapped_at IS NULL THEN 'Somebody in this file was erased, so the file was removed. Ask for it again without them.' ELSE map_error END WHERE org_id = $1 AND id = $2`,
      [orgId, j.id, left ? JSON.stringify(left) : null, bytes, bytes ? bytes.length : 0, C.swap(j.file_name), j.note === null ? null : C.swap(j.note), j.mapping ? JSON.stringify(C.deep(open(j.mapping))) : null]);
  }
});
