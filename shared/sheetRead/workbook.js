// shared/sheetRead/workbook.js · an Excel workbook into grids: merged cells, dates, and the row numbers she sees.
//
// SPLIT-5: moved VERBATIM from shared/sheetRead.js, which stays as the index. Nothing in it changed.
import { serialToIso } from "../sheetCells.js";

// ── 0. any file → grids ───────────────────────────────────────────────────
// One grid per sheet: rows of cells, a cell a string, number, or ISO date
// string (Excel date cells arrive as Dates and leave as "YYYY-MM-DD").
// Merged cells are filled with their value across the merge, so a merged
// title or a merged "Arnold" over two rows reads as the person would read it.
export function gridsFromWorkbook(wb, XLSX) {
  const out = [];
  for (const name of wb.SheetNames || []) {
    const ws = wb.Sheets[name];
    if (!ws || !ws["!ref"]) { out.push({ name, grid: [] }); continue; }
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true, blankrows: true });
    const grid = rows.map(r => (r || []).map(c => (c instanceof Date ? (isNaN(c) ? null : c.toISOString().slice(0, 10)) : c)));
    // a sheet whose used range starts below row 1 or right of column A keeps
    // its real row numbers, so "row 26" is the row she sees in Excel
    const range0 = XLSX.utils.decode_range(ws["!ref"]);
    for (let k = 0; k < range0.s.r; k++) grid.unshift([]);
    if (range0.s.c) for (const r of grid) if (r.length) r.unshift(...new Array(range0.s.c).fill(null));
    // A cell whose number format is a date but that SheetJS left as a number
    // (cellDates off) is a serial; mark it by converting here.
    const range = range0;
    for (let R = range.s.r; R <= range.e.r; R++) for (let C = range.s.c; C <= range.e.c; C++) {
      const cell = ws[XLSX.utils.encode_cell({ r: R, c: C })];
      if (cell && cell.t === "n" && cell.z && /[dmy]/i.test(String(cell.z)) && !/^[#0.,%$ ]+$/.test(String(cell.z))) {
        const iso = serialToIso(cell.v);
        if (iso && grid[R]) grid[R][C] = iso;
      }
    }
    for (const m of ws["!merges"] || []) {
      const v = grid[m.s.r]?.[m.s.c];
      if (v == null) continue;
      for (let R = m.s.r; R <= m.e.r; R++) for (let C = m.s.c; C <= m.e.c; C++) {
        // a merged title across columns stays one cell (it is a title, not
        // several); a merged value down rows fills each row (it is each row's)
        if (R === m.s.r) continue;
        const row = grid[R] || (grid[R] = []);
        if (row[C] == null) row[C] = v;
      }
    }
    out.push({ name, grid });
  }
  return out;
}
