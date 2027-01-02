// shared/sheetRead/columns.js · each column by its name and its contents, and what a person chose instead.
//
// SPLIT-5: moved VERBATIM from shared/sheetRead.js, which stays as the index. Nothing in it changed.
import { shapeColumn } from "../exportShapes.js";
import { tidyAuctionColumns } from "../auctionSheet.js";
import { placePledgeDates } from "../pledgeDates.js";
import { looksMoney, hasCurrencyMark, serialToIso } from "../sheetCells.js";
import { currencyWord, CURRENCY_HEADER_RE } from "../localeCells.js";
import {
  ROLE_LABELS, TOTAL_OF_RE, VOLUNTEER_HDR, HEADER_INDEX, IGNORED_HEADERS, NUMERIC_TOTAL_RE, STATUS_PAID, STATUS_PLEDGE,
  STATUS_ASIDE, METHOD_MAP, RECURRING_RE, ONCE_RE, MULTIYEAR_RE, ANNUAL_RE, QUARTERLY_RE, DATE_HDR_WORD, SAID_TWICE_ROLES,
} from "./words.js";
import { doNotHeader } from "../doNotWords.js";
import { anonymousHeading } from "../anonymousWords.js";
import { s, hnorm, isBlank, looksDate, yesNo, EMAIL_RE, PHONE_RE, ZIP_RE, STATE_RE } from "./cells.js";
import { isOrgName } from "./names.js";
import { dataRows } from "./tables.js";

export function profileColumn(table, c, ctx = {}) {
  const vals = dataRows(table).map(b => (b.raw ? b.raw[c] : b.cells[c])).filter(v => !isBlank(v));
  const n = vals.length || 1;
  const frac = f => vals.filter(f).length / n;
  const serials = vals.length > 0 && vals.every(v => /^\d{5}(\.\d+)?$/.test(s(v))) && vals.every(v => serialToIso(Number(s(v))));
  const dayFirst = vals.some(v => { const m = s(v).match(/^(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}$/); return m && +m[1] > 12 && +m[2] <= 12; });
  const lc = vals.map(v => s(v).toLowerCase());
  return {
    count: vals.length,
    sample: [...new Set(vals.map(s))].slice(0, 6),
    money: frac(looksMoney), currency: frac(hasCurrencyMark),
    date: frac(v => looksDate(v, { serials, today: ctx.today })), serials, dayFirst,
    // a header that says date may hold an Excel serial among written dates
    dateLoose: frac(v => looksDate(v, { serials: true, today: ctx.today })),
    email: frac(v => EMAIL_RE.test(s(v))), phone: frac(v => PHONE_RE.test(s(v))),
    zip: frac(v => ZIP_RE.test(s(v))), state: frac(v => STATE_RE.test(s(v))),
    yesno: frac(v => yesNo(v) !== undefined),
    lastFirst: frac(v => /^[A-Za-z'’ .-]+,\s*[A-Za-z'’ .&-]+$/.test(s(v)) && !isOrgName(s(v))),
    method: frac(v => METHOD_MAP.some(([re]) => re.test(s(v))) || /^(unknown|other|pledge)$/i.test(s(v))),
    frequency: frac(v => RECURRING_RE.test(s(v)) || ONCE_RE.test(s(v)) || MULTIYEAR_RE.test(s(v)) || ANNUAL_RE.test(s(v)) || QUARTERLY_RE.test(s(v))),
    status: frac(v => STATUS_PAID.has(s(v).toLowerCase()) || STATUS_PLEDGE.has(s(v).toLowerCase()) || STATUS_ASIDE.has(s(v).toLowerCase())),
    wordy: frac(v => /^[A-Za-z][A-Za-z'’.&, -]*$/.test(s(v))),
    smallCount: frac(v => /^\d{1,2}$/.test(s(v)) && +s(v) <= 60),
    distinct: new Set(lc).size,
  };
}

// A column with no header whose cells are only section labels ("Checking")
// and total lines is the report's left margin, not data.
function labelsOnly(table, c) {
  return dataRows(table).every(b => {
    const v = s(b.cells[c]);
    if (!v) return true;
    return NUMERIC_TOTAL_RE.test(v) || b.cells.filter(x => !isBlank(x)).length === 1 || b.cells.every((x, i) => i === c || isBlank(x) || looksMoney(x));
  });
}

function contentFits(role, p) {
  if (!p.count) return true;
  switch (role) {
    case "amount": return p.money >= 0.5;
    case "pledgeTotal": return p.money >= 0.8;
    // TYPES-1: mostly dates (or mostly money) is enough; the cells that don't read are set aside by name, row by row (IMPORT-13)
    case "date": case "dueDate": case "pledgedOn": return p.date >= 0.5 || p.dateLoose >= 0.5;
    case "email": return p.email >= 0.6;
    case "phone": return p.phone >= 0.6 || p.money < 0.5;
    case "zip": return p.zip >= 0.6 || p.money < 0.5;
    case "paid": return p.yesno >= 0.8;
    case "status": return p.status >= 0.6 || p.yesno >= 0.8;
    case "invited": case "rsvp": case "attended": case "volunteer": case "board": case "staff":
    case "deceased":
      return p.yesno >= 0.6 || p.date >= 0.6 || p.distinct <= 4;
    case "partySize": return p.smallCount >= 0.9 && p.currency < 0.2;
    // FIX-153: the header decides. A cell that is neither a yes nor a no is shown to her, never a reason to lose the column;
    // only a column that is mostly money is refused (Excel's own day numbers and a 1 look like money, and are a date and a yes)
    case "doNotEmail": case "doNotMail": case "doNotCall": case "doNotContact": case "doNotSolicit":
      return p.money < 0.5 || p.yesno >= 0.5 || p.dateLoose >= 0.5;
    case "optOut": case "mailingList": case "commRestrictions": return p.money < 0.5;
    case "first": case "last": case "name": case "lastFirst": return p.money < 0.5 && p.email < 0.5;
    default: return true;
  }
}

export function mapColumns(table, opts = {}) {
  const cols = [];
  const taken = new Set();
  const header = table.header;
  for (let c = 0; c < header.length; c++) {
    if (!table.used[c]) continue;
    const h = hnorm(header[c]);
    const p = profileColumn(table, c, opts);
    const col = { index: c, header: header[c], profile: p, role: null, reason: "", by: null };
    if (!p.count) { col.role = "ignore"; col.reason = "the column is empty"; col.by = "rule"; cols.push(col); continue; }
    if (CURRENCY_HEADER_RE.test(h) && p.sample.some(v => currencyWord(v) && !/^usd$/i.test(v))) { col.role = "giftNote"; col.reason = "the currency, kept on each gift's note"; col.by = "rule"; cols.push(col); continue; }   // IMPORT-14
    if (IGNORED_HEADERS.has(h)) { col.role = "ignore"; col.reason = IGNORED_HEADERS.get(h); col.by = "rule"; cols.push(col); continue; }
    if (!h && labelsOnly(table, c)) { col.role = "ignore"; col.reason = "section labels and totals, not a column"; col.by = "rule"; cols.push(col); continue; }
    // FIX-116: a date the organization keeps itself ("Pledge visit") goes to that field, never to the gifts' date.
    if (!HEADER_INDEX.has(h) && (opts.ownDates || []).some(l => hnorm(l) === h) && contentFits("date", p)) { col.role = "keep"; col.by = "header"; col.reason = `your own date, "${header[c]}"`; cols.push(col); continue; }
    let role = HEADER_INDEX.get(h) || doNotHeader(header[c]) || (anonymousHeading(header[c]) ? "anonymous" : null);   // FIX-257
    // "Donor #", "Member ID": a person's number. "Locker #" is not (IMPORT-4).
    if (!role && /^((donor|constituent|member|account|contact|supporter|person|record|customer|household|guest|attendee|gift|transaction|receipt)\s*)?(id|number|no|#)$/.test(h) && p.money < 1.01)
      role = /^(gift|transaction|receipt)/.test(h) || taken.has("externalId") ? "giftId" : "externalId";
    // a header with "total" and years over a money column is a multi-year total
    if (!role && /\b(\d|three|two|five)\s*(yr|year)s?\b.*total|total.*\b(\d|three)\s*(yr|year)/i.test(h)) role = "pledgeTotal";
    if (!role && /\bamount\b|\bgift\b.*\$|donation/i.test(h) && p.money >= 0.8) role = "amount";
    if (!role && DATE_HDR_WORD.test(h) && contentFits("date", p)) role = "date";   // TYPES-1
    if (!role && /\bname\b/.test(h) && !/\b(user|campaign|fund|event|opportunity|appeal|page|file|company|employer|team|product|item|form)\b/.test(h) && p.money < 0.5) role = "name";
    if (!role && /\be-?mail\b/.test(h) && p.email >= 0.6) role = "email";
    if (role === "status" && p.yesno >= 0.8 && p.status < 0.6) role = "paid";
    if (role === "date" && !contentFits("date", p) && p.yesno >= 0.8) role = "paid";
    if (role === "name" && p.lastFirst >= 0.8) role = "lastFirst";
    if (role === "type" && p.method >= 0.8) role = "method";
    // FIX-89 item 4: a column called Date is the gifts' date even when no cell of it reads ("next Friday"): those rows are
    // set aside by name (plan.js). It was kept under its own name, and the gift came in with no date and nothing said.
    const namedDate = role === "date" && HEADER_INDEX.get(h) === "date" && p.money < 0.5 && !p.serials;
    if (role && !namedDate && !contentFits(role, p)) { col.mismatch = `the header says ${ROLE_LABELS[role].toLowerCase()}, but the cells do not read that way`; role = null; }
    if (role) { col.by = "header"; col.reason = `the header "${header[c]}"`; }
    // contents alone, only when unmistakable
    if (!role && !col.mismatch) {
      if (p.email >= 0.9) role = "email";
      else if (p.money >= 0.9 && p.currency >= 0.5) role = "amount";
      else if (p.date >= 0.9 && !p.serials) role = "date";
      else if (p.yesno >= 0.95 && p.distinct <= 4 && !isBlank(header[c])) role = null;   // a yes/no we cannot name: ask
      else if (p.lastFirst >= 0.9) role = "lastFirst";
      else if (p.frequency >= 0.9) role = "frequency";
      else if (p.method >= 0.9) role = "method";
      if (role) { col.by = "contents"; col.reason = `the cells read as ${ROLE_LABELS[role].toLowerCase()}`; }
    }
    // IMPORT-4: a total of another sheet, and a volunteer sheet's own columns
    if (!role && !col.mismatch && TOTAL_OF_RE.test(h) && p.money >= 0.8) { role = "totalOf"; col.by = "header"; col.reason = `the header "${header[c]}"`; }
    if (!role && !col.mismatch && VOLUNTEER_HDR.has(h)) { role = "keep"; col.volunteerSignal = true; col.by = "header"; col.reason = `the header "${header[c]}" is about volunteering`; }
    if (role && taken.has(role) && !["note", "logistics", "keep", "totalOf"].includes(role) && !SAID_TWICE_ROLES.has(role)) {
      col.duplicateOf = role; col.role = null;
    } else if (role) { col.role = role; taken.add(role); }
    cols.push(col);
  }
  // FIX-83: "Soft Credit" is a name in most exports and the dollars in some. Read as a name in a file with no other
  // amount, "Soft Credit: $500" made the row a person with nothing given: a $0 contact. Dollars on every row, and no
  // other amount column, are the credit's own amount, and its header says it is never money (plan.js softByHeader).
  // A contact list that carries a Soft Credit total beside addresses and phones stays a list of people.
  if (!cols.some(c => c.role === "amount" || c.role === "pledgeTotal")) {
    const has = (...r) => cols.some(c => r.includes(c.role)), soft = cols.find(c => c.role === "softCredit");
    const p = soft && soft.profile, dollars = p && p.money >= 0.8 && p.count === dataRows(table).length;
    if (dollars && (has("date") || (p.sample.every(v => /[$.]/.test(v)) && !has("phone", "address", "street", "city", "state", "zip")))) {
      soft.role = "amount"; soft.reason = `the header "${soft.header}", and its cells are dollars`;
    }
  }
  // A second unclaimed money column next to "Amount" is unknown, not a gift.
  return tidyAuctionColumns(placePledgeDates(cols, c => c.profile.count > 0 && contentFits("date", c.profile)));   // FIX-91
}

// IMPORT-5: a known export's shape places the columns it knows. Each role is
// still checked against the cells; a role the cells refuse is left to the
// reader. A role the shape gives one column is let go by any other.
const MULTI_ROLES = new Set(["ignore", "note", "giftNote", "keep", "logistics", "totalOf"]);
function applyShape(table, cols, shape) {
  const placed = [];
  for (const col of cols) {
    const spec = shapeColumn(shape, col.header, dataRows(table).map(b => (b.raw ? b.raw[col.index] : b.cells[col.index])));
    if (!spec || !ROLE_LABELS[spec.role]) continue;
    // a column of the system's own codes fits when its cells are those codes
    const fits = spec.values
      ? (() => { const v = dataRows(table).map(b => s(b.raw ? b.raw[col.index] : b.cells[col.index]).toLowerCase()).filter(Boolean); return v.length > 0 && v.filter(x => spec.values[x]).length >= v.length * 0.6; })()
      : MULTI_ROLES.has(spec.role) || contentFits(spec.role, col.profile);
    if (!fits) continue;
    placed.push([col, spec]);
  }
  for (const [col, spec] of placed) {
    if (!MULTI_ROLES.has(spec.role) && !SAID_TWICE_ROLES.has(spec.role)) for (const o of cols) if (o !== col && o.role === spec.role && !placed.some(([p]) => p === o)) { o.role = null; o.by = null; o.reason = ""; }
    col.role = spec.role; col.by = "shape"; col.mismatch = null; col.duplicateOf = null;
    col.reason = spec.reason || `${shape.system}'s "${col.header}" column`;
    if (spec.values) col.values = spec.values;
  }
}

// Apply a person's (or a model's) overrides: {headerOrIndex: role}. Each is
// checked against the contents; a role that does not fit is refused by name.
export function applyOverrides(cols, overrides = {}) {
  const refused = [];
  if (!overrides || typeof overrides !== "object") return { cols, refused };
  const byKey = k => cols.find(c => String(c.index) === String(k) || c.header === k);
  const next = cols.map(c => ({ ...c }));
  for (const [k, role] of Object.entries(overrides)) {
    const col = next.find(c => String(c.index) === String(k) || c.header === k);
    if (!col || !byKey(k)) continue;
    if (!ROLE_LABELS[role]) { refused.push({ header: col.header, role, reason: "not a place Steward can put a column" }); continue; }
    const herDate = role === "date" && (col.profile.date > 0 || col.profile.dateLoose > 0 || DATE_HDR_WORD.test(hnorm(col.header)));   // TYPES-1: her Date given stands; unreadable rows are set aside
    if (!herDate && !["ignore", "note", "giftNote", "category", "keep", "logistics"].includes(role) && !contentFits(role, col.profile)) {
      refused.push({ header: col.header, role, reason: `This column has no ${role === "amount" || role === "pledgeTotal" ? "amounts" : ["date", "dueDate", "pledgedOn"].includes(role) ? "dates" : ROLE_LABELS[role].toLowerCase()} Steward can read: ${(col.profile.sample || []).slice(0, 3).map(v => `'${v}'`).join(", ")}…` });   // IMPORT-14: said on the column, never a silent revert
      continue;
    }
    // the role moves: whoever held it lets go
    if (!["ignore", "note", "giftNote", "keep", "logistics", "totalOf"].includes(role) && !SAID_TWICE_ROLES.has(role)) for (const o of next) if (o !== col && o.role === role) { o.role = null; o.duplicateOf = role; }
    col.role = role; col.by = "person"; col.reason = "you chose it"; col.mismatch = null; col.duplicateOf = null;
  }
  return { cols: next, refused };
}

// FIX-281 · THE WHOLE NAME BESIDE FIRST AND LAST. A known export's "Constituent Name" repeats First and Last for a person and is the only
// name a company has. -> that column, for the rows with no other name. With no other name column at all, it is the name.
function wholeNameColumn(table, cols, shape) {
  const all = cols.filter(c => c.role === "ignore" && c.by === "shape" && c.profile.count && (shapeColumn(shape, c.header) || {}).wholeName);
  const w = all.sort((a, b) => a.profile.lastFirst - b.profile.lastFirst)[0];
  if (!w) return null;
  if (!cols.some(c => ["first", "last", "name", "lastFirst", "org"].includes(c.role))) { w.role = "name"; w.reason = `${shape.system}'s "${w.header}" column`; return null; }
  return w;
}
// read by the other parts; not one of sheetRead.js's exports
export { applyShape, wholeNameColumn };
