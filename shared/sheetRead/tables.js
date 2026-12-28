// shared/sheetRead/tables.js · the tables on a sheet: titles above, totals inside, two side by side.
//
// SPLIT-5: moved VERBATIM from shared/sheetRead.js, which stays as the index. Nothing in it changed.
import { looksMoney } from "../sheetCells.js";
import { HEADER_INDEX, IGNORED_HEADERS } from "./words.js";
import { s, hnorm, isBlank, looksDate, EMAIL_RE } from "./cells.js";
import { betterHeader, markFootLines } from "./reports.js";

function figureKind(label) {
  const l = hnorm(label).replace(/[()]/g, " ");
  if (/\b(attended|checked in|came|present|showed)\b/.test(l)) return "attended";
  if (/\brsvp/.test(l) || /\b(registered|yes responses|coming)\b/.test(l)) return "rsvp";
  if (/\binvit/.test(l)) return "invited";
  if (/^(people|persons|guests|names|contacts|records|rows|households|total people|people listed|on the list)\b/.test(l)) return "people";
  return null;
}

// ── 1. find the tables ────────────────────────────────────────────────────
// A table is a header row and the rows under it. Around it: title lines
// above, section labels and totals inside, notes in the margin. Several
// tables side by side are split at a column that is empty from top to bottom
// of the block; several stacked are split where a new header row appears.
// IMPORT-6: a list of one column ("Full Name" and the names under it) has a
// header of one cell, when that cell names a person's name or email.
const ONE_COLUMN_HEADER_ROLES = new Set(["name", "lastFirst", "first", "last", "org", "email"]);
function headerScore(row, { oneColumn = false } = {}) {
  const cells = row.map(s);
  const filled = cells.filter(Boolean);
  if (oneColumn && filled.length === 1 && ONE_COLUMN_HEADER_ROLES.has(HEADER_INDEX.get(hnorm(filled[0])))) return 4;
  if (filled.length < 2) return 0;
  let known = 0, texty = 0;
  for (const c of filled) {
    const h = hnorm(c);
    if (HEADER_INDEX.has(h) || IGNORED_HEADERS.has(h) || /total|amount|date|name/i.test(h)) known++;
    if (!looksMoney(c) && !looksDate(c, {}) && !EMAIL_RE.test(c) && c.length <= 40) texty++;
  }
  if (texty < filled.length * 0.8) return 0;
  return known * 3 + filled.length;
}

export function findTables(sheetName, grid, { headerLine = null } = {}) {
  const G = (grid || []).map(r => (Array.isArray(r) ? r : []));
  const width = G.reduce((m, r) => Math.max(m, r.length), 0);
  const notes = [];
  // column blocks: split at columns empty for the whole sheet
  const colFilled = [];
  for (let c = 0; c < width; c++) colFilled[c] = G.reduce((n, r) => n + (isBlank(r[c]) ? 0 : 1), 0);
  const blocks = [];
  let start = null;
  for (let c = 0; c <= width; c++) {
    if (c < width && colFilled[c] > 0) { if (start == null) start = c; }
    else if (start != null) { blocks.push([start, c - 1]); start = null; }
  }
  const tables = [];
  for (const [c0, c1] of blocks) {
    const cellCount = colFilled.slice(c0, c1 + 1).reduce((a, b) => a + b, 0);
    // A lone cell or a single sparse column far from everything is a note.
    if (cellCount <= 2 || (c1 === c0 && cellCount < 4)) {
      G.forEach((r, i) => { for (let c = c0; c <= c1; c++) if (!isBlank(r[c])) notes.push({ sheet: sheetName, line: i + 1, col: c, text: s(r[c]) }); });
      continue;
    }
    const sub = G.map(r => r.slice(c0, c1 + 1));
    tables.push(...tablesInBlock(sheetName, sub, c0, notes, headerLine));
  }
  return { tables, notes };
}

function tablesInBlock(sheetName, rows, c0, notes, headerLine = null) {
  const out = [];
  let i = 0;
  const titles = [];
  const oneColumn = rows.every(r => r.slice(1).every(isBlank));
  while (i < rows.length) {
    // find the next header row
    let hi = -1, bestScore = 0;
    for (let j = i; j < Math.min(rows.length, i + 40); j++) {
      const sc = headerScore(rows[j], { oneColumn });
      if (!sc) {
        if (!rows[j].every(isBlank) && hi < 0) continue;
        continue;
      }
      // the row under a header holds data, not another header-like row of words only
      // the next rows hold data (a section label like "Checking" may sit between)
      // IMPORT-6: under a header that names a person's column, a row of one name is data too
      const nameHeader = oneColumn || rows[j].some(c => ONE_COLUMN_HEADER_ROLES.has(HEADER_INDEX.get(hnorm(c))));
      const next = rows.slice(j + 1, j + 6).find(r => r.filter(c => !isBlank(c)).length >= (nameHeader ? 1 : 2));
      if (!next) continue;
      if (sc > bestScore) { bestScore = sc; hi = betterHeader(rows, j, headerScore); }   // FIX-112: never a report's own label and value
      break;
    }
    if (headerLine && headerLine > i && headerLine < rows.length) hi = headerLine - 1;   // FIX-112: the line she chose
    if (hi < 0) {
      for (let j = i; j < rows.length; j++) if (!rows[j].every(isBlank)) notes.push({ sheet: sheetName, line: j + 1, col: c0, text: rows[j].map(s).filter(Boolean).join(" ") });
      break;
    }
    for (let j = i; j < hi; j++) if (!rows[j].every(isBlank)) titles.push({ line: j + 1, text: rows[j].map(s).filter(Boolean).join(" ") });
    const header = rows[hi].map(s);
    const width = header.length;
    // trim trailing empty header columns that never carry data
    const body = [];
    let j = hi + 1;
    for (; j < rows.length; j++) {
      const r = rows[j];
      if (r.every(isBlank)) { body.push({ line: j + 1, blank: true, cells: [] }); continue; }
      const cells = r.slice(0, width).map(s);
      // a repeated header (a report that prints its header on every page)
      if (cells.join("|").toLowerCase() === header.join("|").toLowerCase()) { body.push({ line: j + 1, repeatHeader: true, cells }); continue; }
      // a NEW header after a gap of 2+ blank rows starts another stacked table
      const gap = body.length >= 2 && body.slice(-2).every(b => b.blank);
      if (gap && headerScore(r) >= 6 && cells.join("|") !== header.join("|")) break;
      const own = r.length - [...r].reverse().findIndex(x => !isBlank(x));   // TYPES-1: a row wider or narrower than its header reads shifted
      body.push({ line: j + 1, cells, raw: r.slice(0, width), ...(own !== width && (own > width || r.length < width) ? { width: Math.min(own, r.length) } : {}) });
    }
    markFootLines(header, body);
    // columns with no header and no data are not columns
    const used = header.map((h, c) => !!h || body.some(b => b.cells && !isBlank(b.cells[c])));
    out.push({ sheet: sheetName, colOffset: c0, headerLine: hi + 1, header, used, body, titles: titles.splice(0) });
    i = j;
  }
  return out;
}

// ── 2. map the columns ────────────────────────────────────────────────────
// Each column gets a role by its header, checked against its contents; a
// header nobody recognises gets a role from its contents alone when the
// contents are unmistakable (emails, money with a $, dates). Otherwise the
// column is a question.
function dataRows(table) { return table.body.filter(b => b.cells && !b.blank && !b.repeatHeader && !b.report); }

// read by the other parts; not one of sheetRead.js's exports
export { figureKind, dataRows };
