// shared/importShape/workbookCells.js · typed cells: ids, money, dates and constant formulas.
//
// SPLIT-5: moved VERBATIM from shared/importShape.js, which stays as the index. Nothing in it changed.
import { normalizeDate, inferDateConvention, normalizeMoney } from "./cells.js";

// ═══════════════════════════════════════════════════════════════════════════
// BUILD-82 — THE WORKBOOK LAYER
// A workbook is one import: sheets get roles with evidence, typed cells go
// through the same money/date seams a CSV string does, Donor ID is a standard
// field and the first identity key, and the join refuses orphans instead of
// inventing donors. All pure/JSX-free; tests/import-workbook-v3.test.js is
// the golden suite over tests/fixtures/build82/steward-messy-25k-v3.xlsx.
// ═══════════════════════════════════════════════════════════════════════════

// ── Part 2.2 — Donor ID comparison key. Trim, strip a trailing ".0" (a
// float-through-spreadsheet artifact), strip leading zeros for COMPARISON
// only (the record keeps the original string), compare as case-folded text.
// 4212 matches "004212", "4212.0" and " 4212 ".
export function donorIdKey(v) {
  if (v === null || v === undefined) return "";
  let s = String(v).trim();
  if (!s) return "";
  s = s.replace(/\.0+$/, "");          // 4212.0 / 4212.000 → 4212
  s = s.replace(/^0+(?=[0-9])/, "");   // 004212 → 4212 (never eats a lone 0)
  return s.toLowerCase();
}

// ── Part 3.3 — an identifier cell read as its integer text, never a float.
// A numeric 8763 that Excel held as 8763.0 must come out "8763"; scientific
// notation (1.2E+7) is damage, not an id. `siblingsZeroPadded` (the column
// carries text ids like "004212") means numeric cells LOST leading zeros —
// noted on the record, since the padding cannot be reconstructed.
export function normalizeIdCell(cell, opts = {}) {
  if (cell === null || cell === undefined || cell === "") return { value: null };
  if (typeof cell === "object" && cell.t === "n") {
    const v = cell.v;
    if (v === null || v === undefined || isNaN(v)) return { value: null };
    if (!isFinite(v) || Math.abs(v) >= 1e15) return { value: String(v), warn: "id too large for a spreadsheet number — likely damaged" };
    if (Math.round(v) !== v) return { value: String(v), warn: `id ${v} is not a whole number` };
    const out = { value: String(Math.round(v)) };
    if (opts.siblingsZeroPadded) out.warn = "numeric id — any leading zeros were lost by the spreadsheet";
    return out;
  }
  const s = String(typeof cell === "object" ? cell.v ?? "" : cell).trim();
  if (!s) return { value: null };
  if (/e\+/i.test(s)) return { value: s, warn: `id '${s}' is scientific notation — damaged by the spreadsheet` };
  return { value: s };
}

// BUILD-83 Part 2.4 — evaluate a CONSTANT formula (arithmetic over literals and
// nothing else: no cell reference, no range, no function, no defined name, no
// sheet reference). Returns the number, or null when the formula reaches
// outside itself and must stay refused with its text shown.
const CONSTANT_FORMULA_RE = /^[\s0-9.+\-*/()]+$/;
export function evaluateConstantFormula(formula) {
  let s = String(formula == null ? "" : formula).trim().replace(/^=/, "").trim();
  if (!s || !CONSTANT_FORMULA_RE.test(s)) return null;   // any letter, !, :, $, , or " disqualifies it
  if (!/\d/.test(s)) return null;
  if (/\/\s*0(?![.\d])/.test(s)) return null;             // divide by zero is not a number
  let out;
  try {
    // eslint-disable-next-line no-new-func
    out = Function(`"use strict";return (${s});`)();       // input already restricted to digits and + - * / ( )
  } catch { return null; }
  if (typeof out !== "number" || !isFinite(out)) return null;
  return out;
}

// ── Part 3.1 — MONEY THROUGH THE TYPED SEAM. A cell is {t,v,z,f} from the
// xlsx reader (t: n/s/b/e/d, z: number format, f: formula text) or a bare
// string from a CSV. Every typed shape lands on the table in the spec:
//   number (any currency/plain format)      → the number, rounded to cents
//   number with float noise (1000.0000001)  → rounded to cents (flagged)
//   number with a PERCENT format            → ×100, flagged "stored as 25%, read as $25"
//   parens-negative FORMAT                  → the number; format is display only
//   text                                    → normalizeMoney (BUILD-80), unchanged
//   formula with a cached value             → the cached value
//   formula cached 0 / none                 → REFUSED with the formula text
//   boolean, error (#N/A, #REF!)            → REFUSED with reason
export function normalizeMoneyCell(cell, opts = {}) {
  if (cell === null || cell === undefined || cell === "") return { value: null, warn: null, blank: true };
  if (typeof cell !== "object" || cell instanceof Date) return normalizeMoney(cell, opts);
  const { t, v, z, f } = cell;
  if (t === "e") return { value: null, refuse: "excel_error", warn: `cell is a spreadsheet error (${cell.w || v})` };
  if (t === "b") return { value: null, refuse: "boolean", warn: `cell is TRUE/FALSE, not an amount` };
  if (t === "n" || typeof v === "number") {
    if (f !== undefined && (v === 0 || v === null || v === undefined)) {
      // BUILD-83 Part 2.4 — a formula with no cell reference, function or name
      // is a NUMBER written with arithmetic. `=250*1` is $250; a spreadsheet
      // that cached 0 doesn't change what the cell says. Anything that reaches
      // outside itself stays refused WITH its formula text.
      const konst = evaluateConstantFormula(f);
      if (konst !== null) {
        const cents0 = Math.round(konst * 100);
        return { value: cents0 / 100, warn: null, fromFormula: true,
                 flag: { kind: "computed_formula", text: `computed from formula =${f}` } };
      }
      return { value: null, refuse: "formula_no_value", formula: f,
               warn: `formula =${f} has no computed value — refusing to import $0` };
    }
    if (v === null || v === undefined || isNaN(v)) return { value: null, warn: null, blank: true };
    let n = v, flag = null;
    if (z && /%/.test(String(z))) {
      n = v * 100;
      const pctShown = (v * 100) % 1 === 0 ? (v * 100).toLocaleString() : (v * 100).toFixed(2);
      const usdShown = n.toLocaleString(undefined, { minimumFractionDigits: n % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });
      flag = { kind: "percent_format", text: `stored as ${pctShown}%, read as $${usdShown}` };
    }
    const cents = Math.round(n * 100);
    const out = { value: cents / 100, warn: null };
    if (Math.abs(n * 100 - cents) > 1e-7) out.floatNoise = true;   // 1000.0000001 → $1,000.00
    if (flag) out.flag = flag;
    if (f !== undefined) out.fromFormula = true;
    return out;
  }
  if (t === "d" || v instanceof Date) return { value: null, refuse: "date_in_amount", warn: "cell is a date, not an amount" };
  return normalizeMoney(v, opts);   // t === "s" — text through the BUILD-80 grammar, unchanged
}

// ── Part 3.2 — DATES THROUGH THE TYPED SEAM.
//   date cell            → the civil date, time dropped, NO timezone conversion
//   General number in a date column → Excel serial if 1990..(currentYear); else refused
//   serial 0, 60, pre-1900 → refused by name (Excel's blank / the leap-year ghost)
//   text                 → normalizeDate with the SHEET's inferred convention
const EXCEL_EPOCH_UTC = Date.UTC(1899, 11, 30);   // serial 1 = 1900-01-01 (Excel's fictional calendar)
export function excelSerialToCivil(serial) {
  if (typeof serial !== "number" || isNaN(serial)) return null;
  const days = Math.floor(serial);                 // time of day dropped
  const ms = EXCEL_EPOCH_UTC + days * 86400000;
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}
export function cellFormatIsDate(z) {
  if (!z || typeof z !== "string") return false;
  if (/^general$/i.test(z)) return false;
  // strip color/locale sections and quoted literals — "[RED]" carries a 'd'
  const bare = z.replace(/\[[^\]]*\]/g, "").replace(/"[^"]*"/g, "");
  if (/[#0?]/.test(bare)) return false;    // numeric placeholders → a number format
  return /[dmy]/i.test(bare);
}
export function normalizeDateCell(cell, opts = {}) {
  const currentYear = opts.currentYear || new Date().getFullYear();
  if (cell === null || cell === undefined || cell === "") return { value: null, warn: null };
  if (cell instanceof Date) return normalizeDate(cell, opts);
  if (typeof cell !== "object") return normalizeDate(cell, opts);
  const { t, v, z } = cell;
  if (t === "e") return { value: null, warn: `cell is a spreadsheet error (${cell.w || v})` };
  if (t === "b") return { value: null, warn: "cell is TRUE/FALSE, not a date" };
  if (t === "d" || v instanceof Date) return normalizeDate(v, opts);
  if (t === "n" || typeof v === "number") {
    const serial = v;
    if (serial === 0) return { value: null, warn: "serial 0 — a spreadsheet's blank date, refused by name" };
    if (serial === 60) return { value: null, warn: "serial 60 — Excel's fictional 1900-02-29, refused by name" };
    if (cellFormatIsDate(z)) {
      if (serial < 2) return { value: null, warn: `serial ${serial} — an Excel epoch artifact, not a gift date` };
      const civil = excelSerialToCivil(serial);
      const y = +civil.slice(0, 4);
      if (y < 1900) return { value: null, warn: `date ${civil} is before 1900 — refused` };
      return { value: civil, warn: null };
    }
    // General-format number in a date column: an Excel serial only if it lands
    // in a plausible gift window (1990..today); otherwise it is just a number.
    const civil = excelSerialToCivil(serial);
    const y = civil ? +civil.slice(0, 4) : 0;
    if (y >= 1990 && y <= currentYear) return { value: civil, warn: null, viaSerial: true };
    return { value: null, warn: `number ${serial} in a date column is not a plausible Excel serial (lands ${civil || "nowhere"})` };
  }
  return normalizeDate(v, opts);
}

// Convention inference over a TYPED date column: only the text cells vote
// (date cells and serials carry no day/month ambiguity).
export function inferDateConventionCells(cells = []) {
  const texts = [];
  for (const c of cells) {
    if (c === null || c === undefined) continue;
    if (typeof c === "object" && c.t !== "s") continue;
    texts.push(typeof c === "object" ? c.v : c);
  }
  return inferDateConvention(texts);
}
