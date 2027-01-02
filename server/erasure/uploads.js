// server/erasure/uploads.js · FIX-241. AN ERASED PERSON'S LINE LEAVES THE FILES SOMEBODY UPLOADED WHOLE.
//
// A file given to setup, or sent to Steward to load (server/imports/eraseJobs.js), is kept with every line in it. The line that is theirs
// comes out, and a line of somebody else's that names them keeps its place without the name (whose it is: fileLines.js). What is left still
// opens and still loads. The file's own bytes can't be edited, so a text file is written again and a workbook's bytes go; its sheets, as
// read, stay.
//
// A stored report (stored_sheets) is a table somebody showed a board, so every line stays and the name in it becomes "an erased person".
// The file it came from goes when it names them, whichever of its sheets does; the page already says "The original file is no longer
// there." A scan has no words to read, so Steward can't tell, and it stays. A file that can't be fetched at all stops the erasure, which
// says so and can be tried again: nothing was changed.
"use strict";
const ALSO = require("./alsoErase");
const W = require("./eraseWords");
const FILES = require("./fileWords"), LINES = require("./fileLines");
const open = v => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch { return null; } };

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const holds = (expr, n) => `EXISTS (SELECT 1 FROM unnest($${n}::text[]) n WHERE strpos(lower(${expr}), n) > 0)`;

ALSO.onFamily("uploads", async ({ step, orgId, about, whole }) => {
  const out = { files: [] };
  if (!whole) return out;
  const C = LINES.reader(about), needles = W.needles(about);
  if (!needles.length) return out;

  for (const f of (await step(`SELECT id, name, body FROM setup_files WHERE org_id = $1 AND (${holds("body", 2)} OR ${holds("name", 2)})`, [orgId, needles])).rows) {
    const b = open(f.body) || { text: f.body }, now = { ...b };
    if (Array.isArray(b.sheets)) now.sheets = b.sheets.map(s => ({ ...s, name: C.swap(s.name), grid: C.rows(s.grid || []) }));
    if (Array.isArray(b.records)) now.records = C.rows(b.records);
    if (typeof b.text === "string") now.text = C.text(b.text);
    if (!same(b, now) && b.bytes) {
      delete now.bytes;
      if (now.text === undefined && now.sheets) now.text = LINES.csv([...now.sheets].sort((x, y) => y.grid.length - x.grid.length)[0].grid);
    }
    const body = JSON.stringify(now);
    await step(`UPDATE setup_files SET body = $3, bytes = $4, name = $5 WHERE org_id = $1 AND id = $2`, [orgId, f.id, body, body.length, C.swap(f.name)]);
  }

  const theirs = new Set(await require("./personTables").idsIn(step, orgId, "grants", about.ids));
  for (const s of (await step(`SELECT id, title, file_name, sheet_name, asset_id, headers, rows, unplaced, grant_ids FROM stored_sheets WHERE org_id = $1`, [orgId])).rows) {
    const was = { title: s.title, file_name: s.file_name, sheet_name: s.sheet_name, headers: open(s.headers), rows: open(s.rows), unplaced: open(s.unplaced) };
    const now = { ...C.deep(was), ...(was.rows ? { rows: C.rows(was.rows, { drop: false, head: was.headers }) } : {}) };
    if (was.unplaced && Array.isArray(was.unplaced.rows)) now.unplaced = { ...was.unplaced, rows: was.unplaced.rows.map(r => ({ ...r, values: C.rows([r.values || {}], { drop: false })[0] })) };
    const named = !same(was, now) || (open(s.grant_ids) || []).some(g => theirs.has(g));
    const file = s.asset_id && !named ? await require("../shared/assetStore").getThemeAsset(s.asset_id, { mustRead: true }) : null;
    const gone = named || (file && (await FILES.inFile(file.buffer, C)) === true);
    if (!gone) continue;
    if (s.asset_id) out.files.push(s.asset_id);
    await step(`UPDATE stored_sheets SET title = $3, file_name = $4, sheet_name = $5, headers = $6::jsonb, rows = $7::jsonb, unplaced = $8::jsonb, asset_id = NULL WHERE org_id = $1 AND id = $2`,
      [orgId, s.id, now.title, now.file_name, now.sheet_name, JSON.stringify(now.headers), JSON.stringify(now.rows), JSON.stringify(now.unplaced)]);
  }
  return out;
});
module.exports = { open, same };
