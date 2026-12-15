// shared/importShape/workbookSheets.js · a workbook's sheets: total lines, each sheet's role, the legend and the colour signals.
//
// SPLIT-5: moved VERBATIM from shared/importShape.js, which stays as the index. Nothing in it changed.
import { plural } from "../countWords.js";
import { normalizeMoney, moneyOptsFor } from "./cells.js";
import { cellNonEmpty, detectHeaderRow, dedupeHeaderCells, classifyBodyRow } from "./readText.js";
import { donorIdKey, excelSerialToCivil, cellFormatIsDate } from "./workbookCells.js";

// ── Part 1.3 — rows that are not data, for WORKBOOK sheets. Adds to
// classifyBodyRow the shapes a spreadsheet grows that a report export doesn't:
// year-subtotal rows ("2023 Total" + a SUBTOTAL/SUM formula in the amount
// column), a GRAND TOTAL row, single-cell note rows ("Exported by Cheryl —
// please do not edit"), and the stray cell that inflates the used range ("x").
const YEAR_TOTAL_RE = /^((19|20)\d{2}|q[1-4]|fy\s*\d{2,4})\s+(sub)?total$/i;
const GRAND_TOTAL_RE = /^grand\s+total$/i;
const NOTE_ROW_RE = /exported|do not edit|confidential|generated|page \d+ of|report [A-Z0-9-]|as of \d/i;
export function classifyWorkbookBodyRow(cells, typedCells, headerCells) {
  const base = classifyBodyRow(cells, headerCells);
  if (base) return base;
  const filled = cells.map(c => String(c ?? "").trim()).filter(Boolean);
  const first = filled[0] || "";
  if (YEAR_TOTAL_RE.test(first) || filled.some(c => GRAND_TOTAL_RE.test(c))) {
    const amountCell = filled.find(c => /^\$?-?[\d,]+(\.\d+)?$/.test(c) && c !== first);
    const { value } = amountCell ? normalizeMoney(amountCell) : { value: null };
    return { kind: filled.some(c => GRAND_TOTAL_RE.test(c)) ? "total_row" : "subtotal_row", amount: value };
  }
  // a SUBTOTAL()/SUM() formula anywhere on the row = an aggregate row, not a gift
  if (typedCells && typedCells.some(tc => tc && typeof tc === "object" && tc.f && /^\s*(SUBTOTAL|SUM)\s*\(/i.test(tc.f))) {
    const amt = typedCells.find(tc => tc && tc.f && /^\s*(SUBTOTAL|SUM)\s*\(/i.test(tc.f));
    return { kind: "subtotal_row", amount: typeof amt.v === "number" ? amt.v : null };
  }
  if (filled.length === 1) {
    if (NOTE_ROW_RE.test(first)) return { kind: "note_row" };
    if (first.length <= 2 && !/^\d+$/.test(first)) return { kind: "stray_cell" };  // "x", "." — the used-range inflator
  }
  return null;
}

// analyzeWorkbookSheet(records, opts) — analyzeSheetRows with the workbook
// row rules above. records may carry a parallel `typed` array per record
// (null-sparse: only non-string/format-bearing cells). Returns the same shape
// as analyzeSheetRows plus `typedRows` aligned with `rows`.
export function analyzeWorkbookSheet(records, opts = {}) {
  const det = detectHeaderRow(records);
  const headerRec = records[det.index];
  const headerCells = (headerRec?.cells || []).map(c => String(c ?? "").trim());
  const headers = dedupeHeaderCells(headerCells);
  const chromeAbove = records.slice(0, det.index)
    .map(r => ({ line: r.line, text: r.cells.map(c => String(c ?? "").trim()).filter(Boolean).join(" · ") }));
  const rows = [], typedRows = [], rowLines = [], chromeRows = [];
  let totalRow = null;
  for (const rec of records.slice(det.index + 1)) {
    const chrome = classifyWorkbookBodyRow(rec.cells, rec.typed, headerCells);
    if (chrome) {
      if (chrome.kind !== "blank" || rec.cells.some(cellNonEmpty)) {
        chromeRows.push({ line: rec.line, kind: chrome.kind,
          text: rec.cells.map(c => String(c ?? "").trim()).filter(Boolean).join(" · ").slice(0, 120),
          ...(chrome.amount != null ? { amount: chrome.amount } : {}) });
      }
      if ((chrome.kind === "total_row" || chrome.kind === "currency_only") && chrome.amount != null && !totalRow) {
        totalRow = { line: rec.line, amount: chrome.amount };
      }
      continue;
    }
    const obj = {};
    headers.forEach((h, i) => { obj[h] = String(rec.cells[i] ?? "").trim(); });
    if (rec.cells.length > headers.length) obj.__parsed_extra = rec.cells.slice(headers.length).map(c => String(c ?? "").trim());
    rows.push(obj);
    rowLines.push(rec.line);
    if (rec.typed) {
      let t = null;
      rec.typed.forEach((tc, i) => { if (tc && headers[i]) { (t = t || {})[headers[i]] = tc; } });
      typedRows.push(t);
    } else typedRows.push(null);
  }
  let maxOverflow = 0, overflowRows = 0;
  for (const r of rows) {
    const extra = r.__parsed_extra ? r.__parsed_extra.length : 0;
    if (extra > 0) { overflowRows++; if (extra > maxOverflow) maxOverflow = extra; }
  }
  return {
    headers, headerCells, rows, typedRows, rowLines, records: rows.length,
    chromeAbove, chromeRows, totalRow,
    headerLine: { line: headerRec?.line ?? 1, index: det.index, evidence: det.evidence, fallback: !!det.fallback },
    physical: { headerCells, headerCount: headerCells.length, orphanColumns: maxOverflow, overflowRows, total: headerCells.length + maxOverflow },
  };
}

// ── Part 1.1 — EVERY SHEET GETS A ROLE, WITH EVIDENCE ──────────────────────
// classifyWorkbookSheets(sheets) — sheets = [{name, headers, rows, typedRows?,
// rowCount, formulaCellRatio?}] (analyzeWorkbookSheet output + name). Returns
// [{name, role, evidence, ...perRole}] in the input order. Roles are a closed
// set; chrome and decoy are never imported without an explicit override.
const DECOY_NAME_RE = /\b(old|do not use|don'?t use|backup|archive|copy|superseded)\b|\bv1\b/i;
const PLEDGE_HDR_RE = /pledge\s*(id|#)|total\s*pledged|installments?|balance|paid\s*to\s*date/i;
const RECURRING_HDR_RE = /frequency|last\s*charge|card\s*on\s*file|next\s*charge/i;
const LIFETIME_HDR_RE = /lifetime|total\s*giv|cumulative/i;
const CONTACT_HDR_RE = /e-?mail|phone|mobile|address|city|state|zip/i;
const NAMEID_HDR_RE = /^(last|first|name|full\s*name)$|\b(last|first)\s*name\b|constituent|donor\s*id|account\s*(no|#|id)/i;
const AMOUNT_HDR_RE = /amount|^amt$|gift\s*\$|\$$/i;
const DATE_HDR_RE = /date/i;

export function classifyWorkbookSheets(sheets = []) {
  const fmtN = x => (x == null ? "?" : Number(x).toLocaleString());
  // first pass — role by structure
  const roled = sheets.map(s => {
    const headers = (s.headers || []).map(h => String(h));
    const rc = s.rowCount != null ? s.rowCount : (s.rows || []).length;
    const has = re => headers.some(h => re.test(h));
    const matching = re => headers.filter(h => re.test(h));
    if (rc === 0) return { ...s, role: "empty", evidence: "no cells — nothing to import" };
    const pledgeHits = matching(PLEDGE_HDR_RE);
    if (pledgeHits.length >= 2) return { ...s, role: "pledges", evidence: `pledge-shaped headers: ${pledgeHits.slice(0, 3).join(", ")} — commitments, not cash` };
    const recurringHits = matching(RECURRING_HDR_RE);
    if (recurringHits.length >= 2) return { ...s, role: "recurring", evidence: `sustainer-shaped headers: ${recurringHits.slice(0, 3).join(", ")}` };
    const amount = has(AMOUNT_HDR_RE), date = has(DATE_HDR_RE), nameid = has(NAMEID_HDR_RE), contact = has(CONTACT_HDR_RE), lifetime = has(LIFETIME_HDR_RE);
    // chrome: too small to be data, or no amount and no name/id, or mostly formulas
    const fr = s.formulaCellRatio || 0;
    if (rc < 15 && !(amount && date) && !(nameid && contact)) {
      return { ...s, role: "chrome", evidence: `${fmtN(rc)} ${plural(rc, "row")}, no donor or gift shape — a cover page, summary or legend` };
    }
    if (fr > 0.5) return { ...s, role: "chrome", evidence: `${Math.round(fr * 100)}% of its cells are formulas — a computed summary, not records` };
    if (!amount && !nameid) return { ...s, role: "chrome", evidence: "no amount column and no name column — nothing importable" };
    if (nameid && contact && (!amount || lifetime) && !(amount && date && !lifetime)) {
      return { ...s, role: "donors", evidence: `name/ID plus contact columns${lifetime ? " and a lifetime-total column" : ""}, no per-gift amount — one row per person` };
    }
    if (amount && date) {
      return { ...s, role: "gifts", evidence: `an amount column and a date column — one row per gift` };
    }
    return { ...s, role: "unknown", evidence: "shape unclear — pick its role" };
  });
  // second pass — decoys: name says so, or its gift rows duplicate another
  // gift sheet at a high rate (probed on a sample, by donor-id + amount).
  const giftSheets = roled.filter(s => s.role === "gifts");
  for (const s of roled) {
    if (s.role !== "gifts") continue;
    const nameHit = DECOY_NAME_RE.test(String(s.name || ""));
    let dupRate = 0;
    if (giftSheets.length > 1) {
      const others = giftSheets.filter(o => o !== s && !DECOY_NAME_RE.test(String(o.name || "")));
      if (others.length && nameHit) {
        // probe: sample this sheet's rows against the union of others' id+amount keys
        const sheetOpts = new Map();   // MONEY-1: each sheet's convention, read once
        const keyOfRow = (sheet, row) => {
          const idHdr = sheet.headers.find(h => /constituent|donor|^id$/i.test(String(h))) || sheet.headers[0];
          const amtHdr = sheet.headers.find(h => AMOUNT_HDR_RE.test(String(h)));
          if (!idHdr || !amtHdr) return null;
          if (!sheetOpts.has(sheet)) sheetOpts.set(sheet, moneyOptsFor((sheet.rows || []).map(x => x[amtHdr])));
          const m = normalizeMoney(row[amtHdr], sheetOpts.get(sheet));
          if (m.value == null) return null;
          return donorIdKey(row[idHdr]) + "|" + Math.round(m.value * 100);
        };
        const target = new Set();
        for (const o of others) for (const r of (o.rows || [])) { const k = keyOfRow(o, r); if (k) target.add(k); }
        const sample = (s.rows || []).slice(0, 2000);
        let hit = 0, tried = 0;
        for (const r of sample) { const k = keyOfRow(s, r); if (!k) continue; tried++; if (target.has(k)) hit++; }
        dupRate = tried ? hit / tried : 0;
      }
    }
    if (nameHit || dupRate >= 0.5) {
      // the dollars an override would add — the warning the spec requires
      const amtHdr = s.headers.find(h => AMOUNT_HDR_RE.test(String(h)));
      let dollars = 0;
      const sOpts = amtHdr ? moneyOptsFor((s.rows || []).map(x => x[amtHdr])) : {};
      if (amtHdr) for (const r of (s.rows || [])) { const m = normalizeMoney(r[amtHdr], sOpts); if (m.value != null && m.value > 0) dollars += m.value; }
      s.role = "decoy";
      s.decoyDollars = Math.round(dollars * 100) / 100;
      s.decoyDupRate = Math.round(dupRate * 100);
      s.evidence = nameHit
        ? `its name says so ("${s.name}")${dupRate ? ` and ${Math.round(dupRate * 100)}% of its sampled rows duplicate another sheet's gifts` : ""} — importing it would add $${s.decoyDollars.toLocaleString(undefined, { minimumFractionDigits: 2 })} that is already there or superseded`
        : `${Math.round(dupRate * 100)}% of its sampled rows duplicate another gift sheet by donor and amount`;
    }
  }
  return roled;
}

// ── Part 1.4 — THE LEGEND. Chrome sheets are read for sentences about
// hidden rows, colours and comments; what is found is QUOTED back on the
// mapper next to what the file's own structure shows. Never acted on
// automatically.
const LEGEND_RE = /hidden|yellow|colou?r|highlight|comment/i;
export function extractWorkbookLegend(sheets = []) {
  const lines = [];
  for (const s of sheets) {
    if (s.role !== "chrome") continue;
    const scan = txt => { const t = String(txt || "").trim(); if (t && LEGEND_RE.test(t) && t.length < 300) lines.push({ sheet: s.name, text: t }); };
    for (const c of (s.chromeAbove || [])) scan(c.text);
    for (const r of (s.rows || [])) for (const v of Object.values(r)) scan(v);
    // header cells of a chrome sheet are content too (Cover has no real header)
    for (const h of (s.headers || [])) scan(h);
  }
  return lines;
}

// ── Part 3.5 — WHAT THE SHEET KNOWS THAT THE CELLS DON'T. Hidden rows,
// hidden columns, fill colours and cell comments are detected (by the reader)
// and SURFACED as questions, never silently included or excluded. `meta` is
// {hiddenRows:[rowNo], hiddenCols:[{index, header}], fillRows:{rowNo:count},
// comments:[{row, col, header, text}]} from the workbook reader; rowToLine
// maps a physical sheet row to the analyzed body row (or null for chrome).
const EXCLUSION_COMMENT_RE = /deceas|passed away|\bd\.\s*\d{4}|do not (call|contact|mail|solicit|email)|dnc\b/i;

// BUILD-83 Part 1.2 — a legend line is about ONE colour. The yellow family is
// the set a human calling something "yellow" means; anything else is a colour
// the legend did not name, and it gets its own prompt with NO legend text.
export const YELLOW_FAMILY = ["FFFF00", "FFFF99", "FFF2CC", "FFEB9C"];
const COLOUR_WORDS = { FFFF00: "yellow", FFFF99: "pale yellow", FFF2CC: "cream yellow", FFEB9C: "amber yellow" };
export function colourName(rgb) {
  const k = String(rgb || "").toUpperCase().replace(/^FF(?=[0-9A-F]{6}$)/, "");
  return COLOUR_WORDS[k] || COLOUR_WORDS[String(rgb || "").toUpperCase()] || `#${String(rgb || "").toUpperCase()}`;
}
const inYellowFamily = rgb => YELLOW_FAMILY.includes(String(rgb || "").toUpperCase().replace(/^FF(?=[0-9A-F]{6}$)/, ""))
  || YELLOW_FAMILY.includes(String(rgb || "").toUpperCase());

// ── Part 3.5 (BUILD-82) + Part 1 (BUILD-83) — WHAT THE SHEET KNOWS THAT THE
// CELLS DON'T. Hidden rows, hidden columns, fill colours and cell comments are
// detected and SURFACED as questions, never silently included or excluded.
// BUILD-83 adds three rules:
//   1.1 chrome never comes back — a title/header/subtotal/TOTAL/note row is
//       formatting, not a highlight convention, so every group is computed
//       over DATA ROWS ONLY (opts.dataLines, from the analyzed sheet).
//   1.2 one prompt per colour per sheet; the legend's sentence is attached
//       ONLY to the colour the legend actually names.
//   1.3 each prompt owns its state, keyed (sheet, kind, colour) — answering
//       one can never change another. (The BUILD-82 shared `filled_rows` key
//       is what silently discarded 100 do-not-contact rows on Sept 7.)
export function buildSheetSignals(sheetName, meta = {}, legend = [], opts = {}) {
  const signals = [];
  const dataLines = opts.dataLines instanceof Set ? opts.dataLines
    : Array.isArray(opts.dataLines) ? new Set(opts.dataLines) : null;
  const isData = row => !dataLines || dataLines.has(row);
  const legendLine = re => legend.find(l => re.test(l.text)) || null;
  const legendSentence = l => l ? `The ${l.sheet} sheet says: \u201c${l.text}\u201d` : null;
  const sid = (kind, colour) => `${sheetName}|${kind}${colour ? "|" + String(colour).toUpperCase() : ""}`;

  // hidden rows — data rows only
  const hr = (meta.hiddenRows || []).filter(isData);
  if (hr.length) {
    const l = legendLine(/hidden/i);
    signals.push({ id: sid("hidden_rows"), kind: "hidden_rows", sheet: sheetName, count: hr.length, rows: hr,
      legend: legendSentence(l), legendText: l ? l.text : null,
      question: `${hr.length} rows on ${sheetName} are hidden.` + (l ? ` ${legendSentence(l)}` : " The file's legend doesn't say why."),
      // Part 1.4 — mailing the dead is allowed; it is not allowed to be the unlabelled option.
      options: [
        ...(l ? [{ value: "legend", label: "Treat them per the legend" }] : []),
        { value: "import", label: "Import as normal (treated as live donors)" },
        { value: "skip", label: "Skip these rows" },
      ] });
  }

  // fills — one signal per colour, data rows only, legend only where named
  for (const f of (meta.fills || [])) {
    const rows = (f.rows || []).filter(isData);
    if (!rows.length) continue;
    const named = inYellowFamily(f.rgb) ? legendLine(/yellow/i) : legendLine(new RegExp(colourName(f.rgb).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
    const cname = colourName(f.rgb);
    signals.push({ id: sid("filled_rows", f.rgb), kind: "filled_rows", sheet: sheetName, colour: f.rgb, colourName: cname,
      count: rows.length, rows,
      legend: named ? legendSentence(named) : null, legendText: named ? named.text : null,
      question: named
        ? `${rows.length} rows on ${sheetName} are shaded ${cname}. ${legendSentence(named)}`
        : `${rows.length} rows on ${sheetName} are shaded ${cname}. The legend does not say what this means.`,
      options: named
        ? [{ value: "legend", label: "Treat them per the legend" }, { value: "import", label: "Import as normal" }, { value: "skip", label: "Skip these rows" }]
        : [{ value: "import", label: "Import as normal" }, { value: "skip", label: "Skip these rows" }, { value: "flag", label: "Mark with a flag" }],
      defaultAnswer: named ? null : "import" });
  }

  // comments — data rows only
  const comments = (meta.comments || []).filter(c => isData(c.row));
  if (comments.length) {
    const excl = comments.filter(c => EXCLUSION_COMMENT_RE.test(String(c.text || "")));
    signals.push({ id: sid("comments"), kind: "comments", sheet: sheetName, count: comments.length,
      exclusionCount: excl.length, comments: comments.slice(0, 60), rows: comments.map(c => c.row),
      question: `${comments.length} names carry a comment. ${excl.length} of them mention deceased or do-not-contact. Here they are.`,
      options: [{ value: "route", label: `Flag the ${excl.length} that match the exclusion family (deceased / do-not-contact)` },
                { value: "ignore", label: "Keep as note text only" }] });
  }

  for (const hc of (meta.hiddenCols || [])) {
    const header = hc.header || (opts.headerCells ? opts.headerCells[hc.index] : null);
    signals.push({ id: sid("hidden_column", hc.ref || hc.index), kind: "hidden_column", sheet: sheetName, index: hc.index, header,
      question: `Column ${hc.ref || ""} is hidden. It's called ${header || "(no header)"}. It was not auto-mapped.`,
      options: [{ value: "ignore", label: "Leave it unmapped" }] });
  }
  return signals;
}

// Every signal a workbook raises, across its DATA sheets only (Part 1.1: a
// chrome sheet's formatting is not a question).
export function buildWorkbookSignals(roled = [], legend = []) {
  const out = [];
  for (const s of roled) {
    if (!["donors", "gifts", "pledges", "recurring"].includes(s.role)) continue;
    const dataLines = new Set(s.rowLines || []);
    out.push(...buildSheetSignals(s.name, s.meta || {}, legend, { dataLines, headerCells: s.headerCells }));
  }
  return out;
}

// ── THE WORKBOOK READER — one pass over a SheetJS workbook, shared verbatim
// by the client (which lazy-imports xlsx) and the Node suites (which require
// it). Produces, per sheet: records ({cells, typed, line}) ready for
// analyzeWorkbookSheet, plus the Part 3.5 meta the cells can't carry (hidden
// rows/cols, fill colours, comments) and a formula ratio for role evidence.
// The file is read ONCE; `typed` is null-sparse (only non-text cells and
// %-formatted cells allocate), so 92,000 rows are never held as strings four
// times over.
export function extractWorkbookFromSheetJS(wb, XLSX) {
  const out = [];
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws || !ws["!ref"]) { out.push({ name, records: [], meta: {}, formulaCellRatio: 0 }); continue; }
    const range = XLSX.utils.decode_range(ws["!ref"]);
    const records = [];
    let formulaCells = 0, totalCells = 0;
    for (let r = range.s.r; r <= range.e.r; r++) {
      const cells = [];
      let typed = null;
      for (let c = range.s.c; c <= range.e.c; c++) {
        const cell = ws[XLSX.utils.encode_cell({ r, c })];
        if (!cell || cell.v === undefined || cell.v === null) { cells.push(""); continue; }
        totalCells++;
        if (cell.f !== undefined) formulaCells++;
        const t = cell.t;
        if (t === "s") {
          cells.push(String(cell.v).trim());
          if (cell.f !== undefined) { (typed = typed || [])[c - range.s.c] = { t, v: cell.v, f: cell.f }; }
          continue;
        }
        const tc = { t, v: cell.v };
        if (cell.z && cell.z !== "General") tc.z = cell.z;
        if (cell.f !== undefined) tc.f = cell.f;
        if (t === "e") tc.w = cell.w;
        (typed = typed || [])[c - range.s.c] = tc;
        if (t === "n") cells.push(cellFormatIsDate(cell.z) ? (excelSerialToCivil(cell.v) || String(cell.v)) : String(cell.v));
        else if (t === "d" || cell.v instanceof Date) cells.push(isNaN(cell.v) ? "" : new Date(cell.v).toISOString().split("T")[0]);
        else if (t === "b") cells.push(cell.v ? "TRUE" : "FALSE");
        else if (t === "e") cells.push(String(cell.w || "#ERROR"));
        else cells.push(String(cell.v).trim());
      }
      const rec = { cells, line: r + 1 };
      if (typed) rec.typed = typed;
      records.push(rec);
    }
    // Part 3.5 meta — hidden rows/cols, fills, comments
    const meta = { hiddenRows: [], hiddenCols: [], fills: [], comments: [] };
    (ws["!rows"] || []).forEach((rw, i) => { if (rw && rw.hidden) meta.hiddenRows.push(i + 1); });
    (ws["!cols"] || []).forEach((cl, i) => {
      if (cl && cl.hidden) meta.hiddenCols.push({ index: i, ref: XLSX.utils.encode_col(i), header: null });
    });
    const fillCount = {};   // rgb → Set of rows
    for (const addr in ws) {
      if (addr[0] === "!") continue;
      const cell = ws[addr];
      const m = addr.match(/^([A-Z]+)(\d+)$/);
      if (!m) continue;
      const row = +m[2];
      if (cell.s && cell.s.patternType === "solid" && cell.s.fgColor && cell.s.fgColor.rgb) {
        const rgb = String(cell.s.fgColor.rgb).toUpperCase();
        (fillCount[rgb] = fillCount[rgb] || new Set()).add(row);
      }
      if (cell.c && cell.c.length) {
        meta.comments.push({ row, col: m[1], text: cell.c.map(x => String(x.t || "")).join(" ").trim() });
      }
    }
    // BUILD-83 Part 1.2 — EVERY fill colour is carried with its own row list.
    // The old code picked one "dominant body fill" by row count and threw the
    // rest away, which is why a header band could stand in for a highlight
    // convention. Which rows are DATA (and therefore which fills are a reader's
    // business at all) is decided later, by buildSheetSignals, from the
    // analyzed sheet — the reader hasn't found the header row yet.
    meta.fills = Object.entries(fillCount)
      .map(([rgb, rowsSet]) => ({ rgb, rows: [...rowsSet].sort((a, b) => a - b) }))
      .sort((a, b) => b.rows.length - a.rows.length);
    out.push({ name, records, meta, formulaCellRatio: totalCells ? formulaCells / totalCells : 0 });
  }
  return out;
}
