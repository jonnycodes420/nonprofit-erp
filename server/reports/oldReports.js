// oldReports.js · REPORTS-5. BRING YOUR OLD REPORTS WITH YOU.
//
// An organisation switching to Steward brings years of reports from its old
// system, often as PDFs. This module is the pure half of that: it reads a
// report's text and table, says what kind of report it is and which system it
// came from (and why, in one line), finds the period it covers, and turns a
// table the person has mapped into HISTORICAL TOTALS.
//
// The rules it keeps:
//   - A historical total is a number the old system printed, for a period and
//     a kind of report. It is never a gift and never a person: Steward does not
//     turn an old report into giving history, and nothing here writes either.
//   - A PDF is read for its TEXT. A PDF that is only pictures of pages (a scan)
//     has no text to read, and is said to be so; Steward does not guess at
//     the numbers in a picture (no OCR).
//   - A table's "Total" line is the file's own sum of the lines above it. It is
//     set aside, never added in a second time, and the import says so.
//
// Pure: no database, no network. pdfjs-dist is loaded only to read a PDF.
"use strict";
const FY = require("../../shared/numbers/fiscalYear");

const MAX_BYTES = 25 * 1024 * 1024;          // per file, after decoding
const MAX_FILES = 20;                        // per import
const MAX_TABLE_ROWS = 5000;
const TYPES = { csv: "text/csv", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel", pdf: "application/pdf" };
const TYPES_SENTENCE = "CSV, Excel (.xlsx or .xls) and PDF files, or a .zip of them, up to 25 MB each and 20 files at a time.";

// The kinds of report Steward recognises, and how each one is counted when it
// becomes a historical total.
const KINDS = {
  giving_summary: { label: "Giving summary", giving: true },
  by_fund: { label: "Gifts by fund or campaign", giving: true },
  lybunt: { label: "LYBUNT or SYBUNT list", giving: false },
  retention: { label: "Retention", giving: false },
  top_donors: { label: "Top donors", giving: false },
  board_report: { label: "Board report", giving: false },
  grant_report: { label: "Grant report", giving: false },
  other: { label: "Other", giving: false },
};
const KIND_KEYS = Object.keys(KINDS);

// The systems Steward recognises BY NAME, and the column names their report
// exports use. A name printed in the file wins over a column match.
const SYSTEMS = {
  bloomerang: { label: "Bloomerang", names: [/bloomerang/i],
    columns: ["account number", "account name", "constituent", "last transaction date", "last transaction amount", "transaction number", "appeal", "revenue"] },
  donorperfect: { label: "DonorPerfect", names: [/donor\s*perfect/i],
    columns: ["donor id", "gl code", "gl_code", "solicit code", "solicit_code", "sub solicit code", "gift_date", "gift date", "gift amount", "gift_total", "# of gifts", "no of gifts"] },
  salesforce: { label: "Salesforce", names: [/salesforce|npsp|nonprofit success pack/i],
    columns: ["opportunity name", "close date", "stage", "account name", "primary campaign source", "amount", "record type"] },
  neon: { label: "Neon CRM", names: [/neon\s*(crm|one)?\b/i],
    columns: ["account id", "donation amount", "donation date", "campaign name", "fund", "tender type"] },
  littlegreenlight: { label: "Little Green Light", names: [/little\s*green\s*light|\blgl\b/i],
    columns: ["lgl constituent id", "constituent name", "gift amount", "gift date", "gift category", "lgl gift id"] },
  zeffy: { label: "Zeffy", names: [/zeffy/i],
    columns: ["form name", "payment status", "payment id", "total amount", "campaign"] },
  quickbooks: { label: "QuickBooks", names: [/quick\s*books|\bqbo\b/i],
    columns: ["customer", "memo/description", "num", "split", "class", "account", "transaction type", "debit", "credit", "balance"] },
};
const SYSTEM_KEYS = Object.keys(SYSTEMS);

const norm = s => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

// ── A YEAR, AS A REPORT PRINTS IT (FIX-243) ───────────────────────────────
// Every year in an old report is read here, so the days she is shown are the
// days saved. A year the file calls fiscal ("FY2024", "FY 24", "Fiscal 2024",
// or any year under a heading that says fiscal) is the organization's OWN
// fiscal year, the one that ENDS in 2024; a plain "2024" is January to
// December. "FY2024-25" names two years and is the later one.
const fullYear = t => (t.length === 4 ? Number(t) : Number(t) + (Number(t) >= 70 ? 1900 : 2000));
// The second half of a range: "2024-25" and "2024-2025" are 2025; "2024-06" is no year at all.
function laterYear(first, second) {
  if (!second) return first;
  if (second.length === 2) return (first + 1) % 100 === Number(second) ? first + 1 : null;
  return Number(second) > first ? Number(second) : null;
}
const YR = "((?:19|20)\\d{2}|\\d{2})(?!\\d)";
const TO = "\\s*(?:[-\u2013\u2014/_]|\\b(?:to|thru|through)\\b)\\s*(?:fy\\s*)?'?";
const FISCAL_WORD = "(?:fye?|fiscal(?:[\\s_-]*(?:year|yr))?)";
const MONTHS = "(?:jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)[a-z]*";
const NOT_A_YEAR = /(?<![a-z])fiscal[\s_-]*(?:sponsor|agent)[a-z]*/gi;   // a fiscal sponsor is an organization
// A date names the year written in it, and its month and day are never a year: "06-30-2024", "6.30.24", "2024-06-30" and
// "June 30, 2024" all read as 2024.
const dateYears = t => String(t ?? "").replace(NOT_A_YEAR, " ")
  .replace(/(?<!\d)((?:19|20)\d{2})[-./_](?:0?[1-9]|1[0-2])[-./_](?:0?[1-9]|[12]\d|3[01])(?!\d)/g, "$1")
  .replace(/(?<!\d)(?:0?[1-9]|1[0-2])([-./_ ])(?:0?[1-9]|[12]\d|3[01])\1((?:19|20)\d{2})(?!\d)/g, "$2")
  .replace(/(?<!\d)(?:0?[1-9]|1[0-2])([-./_])(?:0?[1-9]|[12]\d|3[01])\1(\d{2})(?!\d)/g, (m, sep, y) => String(fullYear(y)))
  .replace(new RegExp(`(?<![a-z])${MONTHS}[\\s._-]*(?:\\d{1,2}(?!\\d)[\\s,._-]+)?(?=(?:19|20)\\d{2}(?!\\d))`, "gi"), "");
const FISCAL_REST = new RegExp(`^${YR}(?:${TO}${YR})?$`, "i");
const PLAIN_CELL = /^((?:19|20)\d{2})(?:\s*[-\u2013\u2014/]\s*((?:19|20)\d{2}|\d{2}))?$/;
const saysFiscal = s => /(?:^|[^a-z])(?:fye?(?![a-z])|fiscal(?![\s_-]*(?:sponsor|agent)))/i.test(String(s ?? ""));
// One whole cell or heading → { year, fiscal }, or null when it is not a year.
// `under` says the column it stands in is fiscal.
function readYear(v, under = false) {
  const t = String(v ?? "").trim();
  if (saysFiscal(t)) {   // the words for "fiscal year ended" taken off, a year or a pair of them is all that is left
    const f = dateYears(t).replace(new RegExp(`(?<![a-z])${FISCAL_WORD}(?![a-z])|\\bend(?:ing|ed)?\\b`, "gi"), " ").replace(/^[\s.:'\u2019()-]+|[\s.:()-]+$/g, "").match(FISCAL_REST);
    const y = f && laterYear(fullYear(f[1]), f[2]);
    return y ? { year: y, fiscal: true } : null;
  }
  const p = t.match(PLAIN_CELL);
  if (!p || (p[2] && !under)) return null;
  const y = laterYear(Number(p[1]), p[2]);
  return y ? { year: y, fiscal: !!under } : null;
}
const yearSpan = (y, fiscal, startMonth) => (fiscal ? FY.fiscalSpan(y, startMonth || 1) : { from: `${y}-01-01`, to: `${y}-12-31` });
// The years a file's name or text calls fiscal, wherever they stand in it: the one after the word ("FY2024", "fiscal year
// 2023-24"), or, when none is, the one before it ("2023-2024 fiscal year"). A pair of years is the later one.
function fiscalYearsIn(text) {
  const t = dateYears(text), word = "(?:(?<![A-Za-z])[Ff][Yy][Ee]?|(?<=[a-z])FY|(?<![A-Za-z])[Ff][Ii][Ss][Cc][Aa][Ll](?:[\\s_-]*(?:[Yy]ear|YEAR|[Yy]r))?)";
  const to = TO.replace("fy", "[Ff][Yy]");
  // "FY22 to FY24": a second one that says FY itself is a whole year, however it is written.
  const late = (a, b, sep) => { const y = fullYear(a); return laterYear(y, b && /fy/i.test(sep) ? String(fullYear(b)) : b) || y; };
  const after = [...t.matchAll(new RegExp(`${word}[\\s_.:'\u2019-]*${YR}(?:(${to}|\\s+)${YR})?`, "g"))]
    // "FY 23 24" is a pair; "FY2024 12 donors" is not.
    .map(m => late(m[1], m[2] && !m[2].trim() && (m[1].length !== m[3].length || laterYear(fullYear(m[1]), m[3]) !== fullYear(m[1]) + 1) ? null : m[3], m[2] || ""));
  if (after.length) return after;
  return [...t.matchAll(new RegExp(`(?<!\\d)((?:19|20)\\d{2})(?:${to}${YR})?[\\s_.-]*${word}(?![A-Za-z])`, "g"))].map(m => late(m[1], m[2]));
}
// A file's name says fiscal somewhere, not beside its year ("Fiscal Year Report 2023-2024"): the later of a pair, else the first year.
function yearsNamed(name) {
  const t = dateYears(name), pair = t.match(new RegExp(`(?<!\\d)((?:19|20)\\d{2})${TO}${YR}`, "i"));
  const later = pair && laterYear(Number(pair[1]), pair[2]);
  return later || Number((t.match(/(?<!\d)((?:19|20)\d{2})(?!\d)/) || [])[1]) || null;
}
// The years run across the top: a heading is a year, and none is the amount.
const isWide = headers => (headers || []).some(h => readYear(h)) && !headers.some(h => /^(amount|total|gift total|revenue)$/i.test(String(h).trim()));

// ── READING A PDF ──────────────────────────────────────────────────────────
// The text of every page, as LINES: pieces of text on the same baseline,
// left to right. A line's cells are the runs separated by a wide gap, which is
// how a printed table puts its columns apart.
async function readPdf(bytes) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, disableFontFace: true,
    isEvalSupported: false, verbosity: 0 }).promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    const items = content.items.filter(i => i.str && i.str.trim())
      .map(i => ({ s: i.str, x: i.transform[4], y: Math.round(i.transform[5]), w: i.width || i.str.length * 5 }));
    // Same baseline within two points is the same line.
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines = [];
    for (const it of items) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(last.y - it.y) <= 2) last.items.push(it); else lines.push({ y: it.y, items: [it] });
    }
    pages.push(lines.map(l => {
      l.items.sort((a, b) => a.x - b.x);
      const cells = [];
      let cur = null;
      for (const it of l.items) {
        if (cur && it.x - (cur.x + cur.w) < 12) { cur.s += (it.x - (cur.x + cur.w) > 1.5 ? " " : "") + it.s; cur.w = it.x + it.w - cur.x; }
        else { cur = { s: it.s, x: it.x, w: it.w }; cells.push(cur); }
      }
      return { y: l.y, cells: cells.map(c => ({ text: c.s.trim(), x: c.x })) };
    }));
  }
  const text = pages.map(ls => ls.map(l => l.cells.map(c => c.text).join("  ")).join("\n")).join("\n\f\n");
  return { pages: doc.numPages, lines: pages.flat(), text, scanned: text.replace(/\s/g, "").length < 20 };
}

// A table from a PDF's lines: the first line with three or more cells, at
// least one of them a word, is the header; every following line with the
// same number of cells (or one fewer, an empty first column) is a row.
function tableFromLines(lines) {
  const isNum = t => /^[-(]?\$?\s?[\d,]+(\.\d+)?\)?%?$/.test(String(t).trim());
  // A year is a heading ("2022  2023"), not a number in the table.
  const isYear = t => !!readYear(t);
  for (let i = 0; i < lines.length; i++) {
    const h = lines[i].cells;
    if (h.length < 2 || h.some(c => isNum(c.text) && !isYear(c.text)) || !h.some(c => /[a-z]/i.test(c.text))) continue;
    const rows = [];
    for (let j = i + 1; j < lines.length && rows.length < MAX_TABLE_ROWS; j++) {
      const c = lines[j].cells;
      if (c.length === h.length && c.some(x => isNum(x.text))) rows.push(c.map(x => x.text));
      else if (rows.length && c.length !== h.length) break;
    }
    if (rows.length >= 2) return { headers: h.map(c => c.text), rows };
  }
  return null;
}

// ── WHAT IS IT, AND FROM WHERE ─────────────────────────────────────────────
function guessSystem({ fileName = "", headers = [], text = "" }) {
  const hay = `${fileName}\n${headers.join(" ")}\n${String(text).slice(0, 20000)}`;
  for (const k of SYSTEM_KEYS) {
    if (SYSTEMS[k].names.some(re => re.test(hay))) return { key: k, label: SYSTEMS[k].label, why: `the file names ${SYSTEMS[k].label}` };
  }
  const hs = new Set(headers.map(norm));
  const scored = SYSTEM_KEYS.map(k => ({ k, hits: SYSTEMS[k].columns.filter(c => hs.has(c)) }))
    .filter(x => x.hits.length >= 2).sort((a, b) => b.hits.length - a.hits.length);
  if (scored.length && !(scored[1] && scored[1].hits.length === scored[0].hits.length)) {
    const s = scored[0];
    return { key: s.k, label: SYSTEMS[s.k].label, why: `columns ${s.hits.slice(0, 3).map(h => `"${h}"`).join(", ")} are how ${SYSTEMS[s.k].label} names them` };
  }
  return { key: "spreadsheet", label: "A spreadsheet or another system", why: "no system's name or column names were found" };
}

function guessKind({ fileName = "", headers = [], text = "" }) {
  const hs = headers.map(norm);
  const has = re => hs.some(h => re.test(h));
  const words = `${fileName} ${String(text).slice(0, 4000)}`.toLowerCase();
  const say = (key, why) => ({ key, label: KINDS[key].label, why });
  // The report's own name first: a board report that mentions retention is
  // still a board report.
  if (/lybunt|sybunt|last year but unfortunately not this|some year but unfortunately not this/.test(words)) return say("lybunt", "it says LYBUNT or SYBUNT");
  if (/board report|board of directors|report to the board|executive summary/.test(words)) return say("board_report", "it is addressed to the board");
  if (/grant report|report to the funder|grant award|funder report/.test(words)) return say("grant_report", "it reads as a report to a funder");
  if (/retention report|donor retention|retention rate/.test(words.slice(0, 400)) || has(/retention|retained/)) return say("retention", "it is about retention");
  if (/top\s*\d*\s*donors|largest donors|major donors/.test(words)) return say("top_donors", "it lists top donors");
  if (has(/^(fund|fund name|fund description|gl code|gl_code|designation|campaign|campaign name|appeal|solicit code|solicit_code)$/) && has(/amount|total|giving|revenue|raised/))
    return say("by_fund", "its rows are funds or campaigns with an amount");
  if (has(/last (gift|transaction)|lifetime/) && has(/name|constituent|donor/) && !has(/^(year|month|period)$/))
    return say("lybunt", "it lists people with their last gift and no gift this year");
  if (has(/^(year|fiscal year|fiscal yr|fy|month|period|quarter)$/) && has(/amount|total|giving|revenue|raised/))
    return say("giving_summary", "its rows are periods with a total");
  if (/giving summary|total raised|total giving|revenue summary|year in review/.test(words)) return say("giving_summary", "it summarizes giving");
  return say("other", "it does not match one of the report kinds Steward knows");
}

// The period: a year printed in the file name, title or text (FY2024 counts),
// or the span of a date column. Calendar years unless the file says fiscal.
// `fiscalStart` is the month the organization's year starts in.
function guessPeriod({ fileName = "", headers = [], rows = [], text = "", fiscalStart = 1 }) {
  const year = (y, fiscal, where) => {
    const s = yearSpan(y, fiscal, fiscalStart), label = `${fiscal ? "FY" : ""}${y}`;
    return { ...s, label, days: FY.spanWords(s.from, s.to), why: `${fiscal ? `the fiscal year ${y}` : `the year ${y}`} ${where}` };
  };
  // A year in the file's NAME is the period it was saved as ("lybunt-2024"),
  // and wins over the dates inside it (a LYBUNT's dates are last gifts).
  const namedFiscal = fiscalYearsIn(fileName);
  if (namedFiscal.length) return year(Math.max(...namedFiscal), true, "in the file name");
  const named = String(fileName).match(/(?:^|[^0-9])((?:19|20)\d{2})(?![0-9])/);
  const inWords = saysFiscal(fileName) ? yearsNamed(fileName) : null;
  if (inWords) return year(inWords, true, "in the file name");
  if (named) return year(Number(named[1]), false, "in the file name");
  const hay = `${fileName} ${String(text).slice(0, 3000)}`;
  const years = [...hay.matchAll(/(?:^|[^0-9])((?:19|20)\d{2})(?![0-9])/g)].map(m => Number(m[1])).filter(y => y >= 1990 && y <= 2100);
  const dateCol = headers.findIndex(h => /date/i.test(h));
  if (dateCol >= 0) {
    const ds = rows.map(r => String(r[dateCol] || "")).map(isoDay).filter(Boolean).sort();
    if (ds.length) return { from: ds[0], to: ds[ds.length - 1], label: FY.spanWords(ds[0], ds[ds.length - 1]), days: null, why: "the dates in the file" };
  }
  const printedFiscal = fiscalYearsIn(hay);
  if (printedFiscal.length || years.length) {
    const counts = {};
    for (const y of printedFiscal.length ? printedFiscal : years) counts[y] = (counts[y] || 0) + 1;
    const y = Number(Object.entries(counts).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0]);
    return year(y, printedFiscal.length > 0, "printed in it");
  }
  return null;
}
function isoDay(s) {
  const t = String(s).trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return null;
}

// The whole guess, with the one line that says why.
function guessReport(input) {
  const kind = guessKind(input), system = guessSystem(input), period = guessPeriod(input);
  const why = `${kind.label}, from ${system.label}: ${kind.why}, and ${system.why}${period ? `; the period is ${period.label}, from ${period.why}` : "; no period was found, so say which"}.`;
  return { kind: kind.key, system: system.key, systemLabel: system.label, period, why };
}

// ── A CSV, read on the server ──────────────────────────────────────────────
// RFC 4180: quoted cells may hold commas, quotes ("") and line breaks. A UTF-8
// byte-order mark is dropped. Excel files are read in the browser (SheetJS),
// as SHEETS-1 does; a CSV the server can read itself, so it does.
function parseCsv(text) {
  const t = String(text || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"' && t[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && t[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some(c => c.trim() !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); if (row.some(c => c.trim() !== "")) rows.push(row); }
  if (!rows.length) return { headers: [], rows: [] };
  const headers = rows[0].map(h => h.trim());
  return { headers, rows: rows.slice(1, MAX_TABLE_ROWS + 1).map(r => headers.map((_, i) => (r[i] ?? "").trim())) };
}

// ── THE NUMBERS ────────────────────────────────────────────────────────────
// Money as the old system printed it: "$1,250.50", "(300.00)" (a negative),
// "1250.5". Returns CENTS, or null for a cell that is not an amount.
function cents(v) {
  const t = String(v ?? "").trim().replace(/\s/g, "");
  if (!t) return null;
  const neg = /^\(.*\)$/.test(t) || /^-/.test(t);
  const body = t.replace(/^[-(]|\)$/g, "").replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(body)) return null;
  const [w, f = ""] = body.split(".");
  return (neg ? -1 : 1) * (Number(w) * 100 + Number((f + "00").slice(0, 2)));
}
function count(v) {
  const t = String(v ?? "").trim().replace(/,/g, "");
  return /^\d+$/.test(t) ? Number(t) : null;
}

// A mapped table → historical totals. `mapping` names column indexes:
//   amount (required), label, period (a year or a date per row), gifts, donors.
// A row with no amount is skipped; a "Total" line is the file's own sum and is
// set aside. Returns the rows, the sum in cents, and what was set aside.
// A row that names a year carries it (`year`, `fiscal`) beside its days, so
// nobody has to work the year back out of them. `fiscalStart` as above.
function totalsFromTable({ headers = [], rows = [] }, mapping, filePeriod, fiscalStart = 1) {
  if (mapping && mapping.wide) return totalsFromWide({ headers, rows }, mapping, fiscalStart);
  const col = k => (mapping && Number.isInteger(mapping[k]) && mapping[k] >= 0 && mapping[k] < headers.length ? mapping[k] : -1);
  const A = col("amount"), Lb = col("label"), P = col("period"), G = col("gifts"), D = col("donors");
  if (A < 0) return { ok: false, error: "Say which column holds the amount." };
  // One line that says FY, or the heading, speaks for the whole column.
  const fiscal = P >= 0 && (saysFiscal(headers[P]) || rows.some(r => (readYear(r[P]) || {}).fiscal));
  const out = [], setAside = [];
  for (const r of rows.slice(0, MAX_TABLE_ROWS)) {
    const label = Lb >= 0 ? String(r[Lb] ?? "").trim() : "";
    const first = String(r[0] ?? "").trim();
    if (/^(grand\s+)?totals?:?$|^sub-?totals?:?$/i.test(label) || /^(grand\s+)?totals?:?$/i.test(first)) { setAside.push({ reason: "total line", row: r, cents: cents(r[A]) }); continue; }
    const c = cents(r[A]);
    if (c === null) { setAside.push({ reason: "no amount", row: r }); continue; }
    let from = filePeriod && filePeriod.from, to = filePeriod && filePeriod.to, year = null;
    if (P >= 0) {
      const pv = String(r[P] ?? "").trim();
      const y = readYear(pv, fiscal);
      const d = isoDay(pv);
      if (y) { year = y.year; ({ from, to } = yearSpan(year, fiscal, fiscalStart)); }
      else if (d) { from = d; to = d; }
    }
    if (!from || !to) { setAside.push({ reason: "no period", row: r }); continue; }
    out.push({ label: label || null, from, to, ...(year ? { year, fiscal } : {}), cents: c, gifts: G >= 0 ? count(r[G]) : null, donors: D >= 0 ? count(r[D]) : null });
  }
  const sum = out.reduce((s, x) => s + x.cents, 0);
  // The file's own Total line, when it has one, is the check: what was pulled
  // in must add up to what the old system printed, to the cent.
  const tl = setAside.find(x => x.reason === "total line" && x.cents !== null && x.cents !== undefined);
  return { ok: true, rows: out, cents: sum, fiscal, setAside, fileTotal: tl ? tl.cents : null, footsToFile: tl ? tl.cents === sum : null };
}

// A table with the years across the top ("Measure | 2022 | 2023", the way a
// board report prints it). The person says which row is the total raised (and,
// if they like, which rows are gifts and donors); each year column is a period.
function totalsFromWide({ headers = [], rows = [] }, mapping, fiscalStart = 1) {
  const row = k => (Number.isInteger(mapping[k]) && mapping[k] >= 0 && mapping[k] < rows.length ? rows[mapping[k]] : null);
  const A = row("amountRow");
  if (!A) return { ok: false, error: "Say which row holds the total raised." };
  const G = row("giftsRow"), D = row("donorsRow");
  const fiscal = headers.some(h => (readYear(h) || {}).fiscal) || saysFiscal(headers[0]);
  const out = [], setAside = [];
  headers.forEach((h, i) => {
    const y = readYear(h, fiscal);
    if (!y) return;
    const c = cents(A[i]);
    if (c === null) { setAside.push({ reason: "no amount", row: [h, A[i]] }); return; }
    out.push({ label: String(A[0] || "Total raised").trim(), ...yearSpan(y.year, fiscal, fiscalStart), year: y.year, fiscal, cents: c,
      gifts: G ? count(G[i]) : null, donors: D ? count(D[i]) : null });
  });
  if (!out.length) return { ok: false, error: "No column is headed with a year, so there is no period to put the numbers in." };
  return { ok: true, rows: out, cents: out.reduce((s, x) => s + x.cents, 0), fiscal, setAside, fileTotal: null, footsToFile: null };
}

// FIX-243: a report kept before a fiscal year was read as one. Which fiscal years would bringing the same file in again, as
// Steward reads it by itself, save on other days than the January to December it is on now? → [2023, 2024], or [].
// → { says: [2024], saved: [2023] }, both empty when nothing would move. `totals` are its pulled-in totals as they are kept
// ({ from, to, amount, label }), each set beside the same line read again; with none pulled in, `period` is the file's days.
function fiscalSavedAsCalendar({ fileName, headers = [], rows = [], mapping, totals, period }, startMonth) {
  const says = new Set(), saved = new Set(), out = () => ({ says: [...says].sort(), saved: [...saved].sort() });
  if (!(startMonth > 1)) return out();
  const file = guessPeriod({ fileName, fiscalStart: startMonth }), named = file && file.label.startsWith("FY") ? Number(file.label.slice(2)) : null;
  const calendar = d => (d && d.from && d.from.slice(4) === "-01-01" && d.to === `${d.from.slice(0, 4)}-12-31` ? Number(d.from.slice(0, 4)) : null);
  const beside = (y, was) => { if (y && calendar(was)) { says.add(y); saved.add(calendar(was)); } };
  if (!(totals || []).length) { beside(named, period); return out(); }
  const t = totalsFromTable({ headers, rows }, mapping || {}, file || period, startMonth);
  if (!t.ok) return out();
  const key = (c, label) => `${c}|${label || ""}`, byDay = (a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0), kept = new Map();
  for (const h of [...totals].sort(byDay)) { const k = key(cents(h.amount), h.label); kept.set(k, [...(kept.get(k) || []), h]); }
  for (const r of [...t.rows].sort(byDay)) {
    const was = (kept.get(key(r.cents, r.label)) || []).shift();
    beside(r.year ? (r.fiscal ? r.year : null) : named && r.from === file.from && r.to === file.to ? named : null, was);
  }
  return out();
}

// What a person would map, guessed from the headers.
function guessMapping(headers = []) {
  const find = re => headers.findIndex(h => re.test(norm(h)));
  const m = {};
  const amount = [/^(total|amount|gift amount|gift total|gift_total|total amount|total giving|revenue|raised|total raised|donation amount|prior year total|last year|last year giving)$/, /amount|total|giving|revenue|raised/];
  for (const re of amount) { const i = find(re); if (i >= 0) { m.amount = i; break; } }
  // A name over a code: "Fund Description" before "GL Code".
  // RECONCILE-1: a fund before a person, when a report has both ("Donor
  // Name, Fund Description, Gift Total" is a by-fund report naming people).
  for (const re of [/^(fund name|fund description|campaign name|appeal name)$/, /^(fund|campaign|appeal|designation)$/,
                    /^(account name|constituent name|donor name)$/,
                    /^(name|constituent|donor)$/, /^(gl code|gl_code|solicit code|fund code)$/]) {
    const i = find(re); if (i >= 0 && i !== m.amount) { m.label = i; break; }
  }
  const period = find(/^(year|fiscal year|fiscal yr|fy|period|month|quarter)$/);
  if (period >= 0) m.period = period;
  const gifts = find(/^(gifts|# of gifts|no of gifts|number of gifts|gift count|count)$/);
  if (gifts >= 0) m.gifts = gifts;
  const donors = find(/^(donors|# of donors|no of donors|number of donors|donor count|unique donors)$/);
  if (donors >= 0) m.donors = donors;
  return m;
}

module.exports = { MAX_BYTES, MAX_FILES, TYPES, TYPES_SENTENCE, KINDS, KIND_KEYS, SYSTEMS, SYSTEM_KEYS,
  readPdf, tableFromLines, parseCsv, guessReport, guessKind, guessSystem, guessPeriod, totalsFromTable, readYear, yearSpan, isWide, fiscalSavedAsCalendar, guessMapping, cents };
