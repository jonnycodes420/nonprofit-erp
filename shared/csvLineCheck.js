// shared/csvLineCheck.js · SAFE-3 item 2. AN IMPORT NEVER LOSES A ROW WITHOUT SAYING SO.
//
// Fleet (3 to 4 Dec): "a row with an unclosed quote swallows the following row (Otto's $35 never
// lands), the preview says 'Nothing is lost', and the receipt reports '0 errored'." A quote mark that
// opens a cell and never closes turns every line after it into that one cell, so the parser hands the
// reader fewer rows than the file has, and nothing downstream could tell.
//
// So the file's physical lines are counted before the rows are read. lineCheck walks the text with the
// parser's own quote rule (shared/sheetRead.js gridFromText) and notes where each row starts and ends.
// A line inside another row's quoted cell that has, on its own, as many cells as the file's rows usually
// have, is a row the parser swallowed: it is named, with the line whose quote swallowed it. A quoted cell
// that legitimately runs over two lines (an address, a long note) has fewer cells on its later lines and
// is not named. Pure, and the same in the browser (the import reads the file there) and on the server.

const DELIMS = [",", "\t", ";", "|"];

// One line split on a delimiter, honouring quotes (the parser's rule).
export function splitLine(line, d) {
  const out = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"' && cur.trim() === "") { q = true; cur = ""; }
    else if (ch === d) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

const modeOf = xs => {
  const c = new Map(); let best = null, n = 0;
  for (const x of xs) { const k = (c.get(x) || 0) + 1; c.set(x, k); if (k > n || (k === n && x > best)) { n = k; best = x; } }
  return best;
};

// The delimiter that splits the most of the first 30 lines into the same number of cells.
export function bestDelimiter(text) {
  const sample = String(text || "").replace(/^﻿/, "").split(/\r?\n/).slice(0, 30);
  let best = ",", bestScore = -1;
  for (const d of DELIMS) {
    const counts = sample.map(l => splitLine(l, d).length).filter(n => n > 1);
    if (!counts.length) continue;
    const mode = counts.sort((a, b) => counts.filter(x => x === b).length - counts.filter(x => x === a).length)[0];
    const score = counts.filter(x => x === mode).length * 10 + mode;
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

// { lines, rows, lost: [{ line, text }], into: line whose cell swallowed them | null, unclosed }
//   lines  the file's non-blank physical lines
//   rows   the rows the parser reads from them (header included)
export function lineCheck(text) {
  const t = String(text || "").replace(/^﻿/, "");
  const d = bestDelimiter(t);
  const phys = t.split(/\r\n|\r|\n/);
  const records = [];   // { start, end } physical lines, 1-based
  let q = false, cell = "", line = 1, start = 1, any = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"') { if (t[i + 1] === '"') i++; else q = false; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && t[i + 1] === "\n") i++; line++; }
      any = true;
    } else if (ch === '"' && cell.trim() === "") { q = true; cell = ""; any = true; }
    else if (ch === d) { cell = ""; any = true; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && t[i + 1] === "\n") i++;
      records.push({ start, end: line }); line++; start = line; cell = ""; any = false;
    } else { cell += ch; any = true; }
  }
  if (any) records.push({ start, end: line });
  const blank = n => !String(phys[n - 1] || "").trim();
  const cellsOf = n => splitLine(String(phys[n - 1] || ""), d).length;
  const width = modeOf(records.filter(r => r.start === r.end && !blank(r.start)).map(r => cellsOf(r.start))) || 0;
  const lost = []; let into = null;
  for (const r of records) for (let n = r.start + 1; n <= r.end; n++) {
    if (blank(n) || width < 2 || cellsOf(n) < width) continue;
    lost.push({ line: n, text: String(phys[n - 1]).slice(0, 160) });
    if (into == null) into = r.start;
  }
  return { lines: phys.filter(l => l.trim()).length, rows: records.filter(r => !blank(r.start) || r.end > r.start).length,
    lost, into, unclosed: q, delimiter: d };
}

const listWords = xs => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

// The preview's one sentence about the lines the parser swallowed, or null.
export function lostLinesSentence(check, fileName = "this file") {
  if (!check || !check.lost || !check.lost.length) return null;
  const ls = check.lost.map(x => x.line);
  const shown = ls.length > 8 ? [...ls.slice(0, 8).map(String), `${ls.length - 8} more`] : ls.map(String);
  const which = ls.length === 1 ? `Line ${ls[0]}` : `Lines ${listWords(shown)}`;
  return `${which} of ${fileName} ${ls.length === 1 ? "isn't" : "aren't"} read as ${ls.length === 1 ? "a row" : "rows"}: a quote mark on line ${check.into} ${check.unclosed ? "is never closed" : "isn't closed where the cell ends"}, so ${ls.length === 1 ? "it ran" : "they ran"} into a cell on line ${check.into}. Under its headings the file has ${(check.lines - 1).toLocaleString("en-US")} lines; Steward reads ${(check.rows - 1).toLocaleString("en-US")} ${check.rows - 1 === 1 ? "row" : "rows"}.`;
}
