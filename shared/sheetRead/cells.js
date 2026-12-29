// shared/sheetRead/cells.js · one cell: text, a date with a missing year, a yes or no, an email, phone, ZIP or state.
//
// SPLIT-5: moved VERBATIM from shared/sheetRead.js, which stays as the index. Nothing in it changed.
import { normalizeDate } from "../importShape.js";
import { countLabel } from "../countWords.js";
import { serialToIso } from "../sheetCells.js";
import { MONTHS, YES, NO } from "./words.js";
import { withoutZone } from "./zoneWords.js";

// ── small helpers ─────────────────────────────────────────────────────────
const s = v => (v == null ? "" : String(v)).replace(/\s+/g, " ").trim();
const hnorm = h => s(h).toLowerCase().replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
const isBlank = v => s(v) === "";
const cents = v => Math.round(v * 100);
const fmt$ = c => (c < 0 ? "-$" : "$") + (Math.abs(Math.round(c)) / 100).toLocaleString("en-US", { minimumFractionDigits: (c % 100) ? 2 : 0, maximumFractionDigits: 2 });
const plural = countLabel;

// A date cell → ISO, or null. `ctx.year` fills a missing year ("Oct 22"),
// stepping back a year when that would put the gift in the future.
function dateOf(v, ctx = {}) {
  if (v == null || v === "") return null;
  if (v instanceof Date) return isNaN(v) ? null : v.toISOString().slice(0, 10);
  if (typeof v === "number") return ctx.serials ? serialToIso(v) : null;
  // IMPORT-5, FIX-210: an export's timestamp may name its zone ("2025-04-02 10:11:12 UTC", "…T10:11:12+00:00"); moments.js uses it
  const t = withoutZone(s(v));
  if (/^\d{5}(\.\d+)?$/.test(t)) return ctx.serials ? serialToIso(Number(t)) : null;
  const md = t.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?$/) || null;
  const dm = !md && t.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\.?$/);
  const slash = !md && !dm && t.match(/^(\d{1,2})[/-](\d{1,2})$/);
  if (md || dm || slash) {
    let mon, day;
    if (slash) { mon = +slash[1]; day = +slash[2]; if (ctx.dayFirst) [mon, day] = [day, mon]; }
    else {
      const word = (md ? md[1] : dm[2]).slice(0, 3).toLowerCase();
      mon = MONTHS.indexOf(word) + 1; day = +(md ? md[2] : dm[1]);
    }
    if (!(mon >= 1 && mon <= 12 && day >= 1 && day <= 31)) return null;
    const today = ctx.today || new Date().toISOString().slice(0, 10);
    let year = ctx.year || +today.slice(0, 4);
    const iso = y => `${y}-${String(mon).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    if (!ctx.year && iso(year) > today) year -= 1;
    const check = normalizeDate(iso(year));
    return check.value || null;
  }
  const r = normalizeDate(t, { dayFirst: !!ctx.dayFirst });
  return r.value || null;
}
// IMPORT-4: "Oct 2026" is a month (dated the 1st, with the file's words kept);
// "FY26" names a year Steward cannot place in a month, so the gift is undated
// with the words kept. Both still read as a date column.
const MONTH_YEAR_RE = /^([A-Za-z]{3,9})\.?\s+((19|20)\d{2})$/;
const FISCAL_RE = /^fy\s*'?(\d{2}|\d{4})$/i;
function looksDate(v, ctx) {
  if (v instanceof Date) return true;
  if (typeof v === "number") return !!(ctx && ctx.serials && serialToIso(v));
  const t = s(v);
  if (FISCAL_RE.test(t)) return true;
  if (!t || /^\d{1,3}$/.test(t)) return false;
  if (/^\$/.test(t)) return false;
  return !!dateOf(t, { ...(ctx || {}), serials: !!(ctx && ctx.serials) });
}
function yesNo(v) {
  const t = s(v).toLowerCase();
  if (!t) return null;
  if (YES.has(t)) return true;
  if (NO.has(t)) return false;
  return undefined;
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?1?[\s.-]?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}$/;
const ZIP_RE = /^\d{4,5}([\s-]?\d{4})?$/;
const STATE_RE = /^(A[LKZR]|C[AOT]|D[EC]|FL|GA|HI|I[DLNA]|K[SY]|LA|M[EDAINSOT]|N[EVHJMYCD]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[TA]|W[AVIY]|PR|GU|VI)$/i;

// read by the other parts; not one of sheetRead.js's exports
export {
  s, hnorm, isBlank, withoutZone, cents, fmt$, plural, dateOf, MONTH_YEAR_RE, FISCAL_RE, looksDate, yesNo, EMAIL_RE, PHONE_RE,
  ZIP_RE, STATE_RE,
};
