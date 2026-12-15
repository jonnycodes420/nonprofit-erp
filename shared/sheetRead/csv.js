// shared/sheetRead/csv.js · CSV, TSV or semicolon text into one grid, with its line check.
//
// SPLIT-5: moved VERBATIM from shared/sheetRead.js, which stays as the index. Nothing in it changed.
import { bestDelimiter, lineCheck } from "../csvLineCheck.js";

// CSV / TSV / semicolon text → one grid. Quotes honoured; the delimiter is
// the one that splits the most lines into the same number of cells.
export function gridFromText(text) {
  const t = String(text || "").replace(/^\uFEFF/, "");
  const best = bestDelimiter(t);   // SAFE-3: shared/csvLineCheck.js, which also counts the file's lines
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"' && cell.trim() === "") { q = true; cell = ""; }   // TYPES-1: `, "Ortiz, Ben"` is one quoted cell, not two
    else if (ch === best) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && t[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.map(r => r.map(c => (c === "" ? null : c)));
}
// SAFE-3 item 2: a CSV's sheet carries its line check (shared/csvLineCheck.js), so the preview can say
// when a row ran into another row's cell; the server asks about it before anything is written.
export function sheetFromText(name, text) {
  const check = lineCheck(text);
  return { name, grid: gridFromText(text), ...(check.lost.length ? { lineCheck: { lost: check.lost, into: check.into, unclosed: check.unclosed, lines: check.lines, rows: check.rows } } : {}) };
}
