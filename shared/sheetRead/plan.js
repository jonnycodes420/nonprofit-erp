// shared/sheetRead/plan.js · the plan: who is in the file, what each is, every gift and pledge, and every question.
//
// SPLIT-5: moved VERBATIM from shared/sheetRead.js, which stays as the index. Nothing in it changed.
import { normalizeDate } from "../importShape.js";
import { EXPORT_SHAPES, shapeOfTable, knownShapeSentence, reshapeKnownGrid } from "../exportShapes.js";
import { splitAddress, contactNoteFlags } from "../addressSplit.js";
import { nearDuplicate, nameAndNotes } from "../nearNames.js";
import { guessDates, amountTidier } from "../sheetGuesses.js";
import { auctionFactsOf, auctionValueQuestion } from "../auctionSheet.js";
import { moneyOf } from "../sheetCells.js";
import { localiseGrid, currencyWord, CURRENCY_HEADER_RE } from "../localeCells.js";
import { SECTION_LABEL_RE, noteLine as NOTE_LINE, fixZip, rowLedger as ledgerOf } from "../importRows.js";
import { readTotalRow, checkHeadline, isTotalLabel } from "../totalRows.js";
import { applySheetKinds, linkGiftSheetsById, joinSentence, sheetsSetAside, markPledgeSheets } from "../sheetWorkbook.js";
import { readPlanSheets, planSheetQuestions, monthlyMarks } from "../monthlyGivers.js";   // FIX-292
import { rowChecks, rowCheckLists } from "../importRowChecks.js";
import * as GR from "../importGiftRules.js";
import { typeSaysPledge, typeSaysPayment, linkTypePayments, softCreditPeople } from "../importTypeWords.js";
import { saysSoftCredit, kindOfWords } from "../importRowKind.js";
import { matchRowsOf, kindCells, creditCell } from "../matchRows.js";   // FIX-268
import { namedOnRow, keepDeath } from "./deaths.js";   // FIX-144
import { emailsOfFile, sameEmailQuestion } from "./oneEmail.js";   // FIX-152
import { nobodyAt, joinNobody, customerWords } from "./onlyEmail.js";   // FIX-212
import { hasReadableColumn, NOT_PEOPLE_OR_GIFTS, EMAIL_CELL_RE, personFlagQuestions } from "../importUnreadable.js";
import { SOFT_CREDIT_STATUS, softCreditRow, creditsOnlyItself, moneyBack, takeGiftExtras, settleGiftExtras, writtenDay, anonymousCells } from "../giftExtras.js";
// FIX-76 item 4: the file says a row is a soft credit in its headers: a "Credit Type" of Soft, or the amount column is the
// soft credit's own ("Soft Credit Amount"). Read before any money is counted, so such a row is never a gift.
const SOFT_TYPE_HDR_RE = /^(credit type|credit|credit kind|hard\/soft|hard or soft|soft\/hard)$/i;
function softByHeader(role, type) {
  const amtCol = role("amount"), typeCol = role("type");
  if (amtCol && /\bsoft[ -]?credit/i.test(String(amtCol.header || ""))) return true;
  return !!(typeCol && SOFT_TYPE_HDR_RE.test(String(typeCol.header || "").trim()) && /^soft\b/i.test(String(type || "").trim()));
}
import {
  MAILING_REMOVE_RE, SHARED_PHONE_MAX, countLines, demotePeopleSheetAmounts, mergedLinesOf,
  partnersAndHouseholds, spouseQuestion, choiceLines, amountChecks, notePreferences, personFields, peopleSheetGiftsOf,
  dateColumnLines,
} from "../sheetReadLines.js";
import * as AM from "./addressMarks.js";
import { DO_NOT_HEADERS, marksNamed, readDoNot, unreadMarksOf } from "../doNotWords.js";
import {
  ROLE_LABELS, SHEET_ROLES, OPT_OUT_WORDS, EVENT_WORD_RE, ENGAGE_ROLES, COMMS_ROLES, NOTES_HDR_RE, SHEET_FIGURE_RE,
  NUMERIC_TOTAL_RE, STATUS_PAID, STATUS_PLEDGE, STATUS_ASIDE, TYPE_GIFT, TYPE_ASIDE, GIFT_CATEGORY_HDR,
  EVENT_APPEAL_WORDS, PAID_OUT_RE, METHOD_MAP,
} from "./words.js";
import { s, hnorm, isBlank, cents, fmt$, plural, dateOf, MONTH_YEAR_RE, FISCAL_RE, looksDate, yesNo, withoutZone } from "./cells.js";
import { dayReader, momentSentence } from "./moments.js";   // FIX-210
import { isOrgName, readName } from "./names.js";
import { figureKind, findTables, dataRows } from "./tables.js";
import { profileColumn, mapColumns,  applyShape, wholeNameColumn, applyOverrides } from "./columns.js";
import { methodOf, frequencyOf } from "./giftWords.js";
import { isColumnWord, markFootLines, BANK_STATEMENT, isBankStatement, headerQuestion, headerLineFor, reportSentences } from "./reports.js";
import { eventNameFromFile, eventNameFromTitles } from "./events.js";
const GOODS_CELL = /^(?:(?:gift )?in[- _]?kind|gik|(?:gift of |donated )?(?:stock|securities|shares)|donated goods)(?: (?:gift|donation|transfer))?$/i;   // as server/imports/giftTwins.js reads the note

// IMPORT-5: two files from one system that go together (a Salesforce Contacts
// export and its Donations export) are one import. files: [{ id, name, sheets }]
// → groups, each { ids, name, sheets }; a pair's sheets carry their file's name
// (as the import screen names them, readSheetFile), every other file stands alone.
export function pairExportFiles(files = []) {
  const keysOf = f => new Set((f.sheets || []).flatMap(sh => findTables(sh.name, reshapeKnownGrid(sh.grid || [])).tables
    .map(t => shapeOfTable(t.header, dataRows(t).map(b => b.raw || b.cells))).filter(Boolean).map(x => x.key)));
  const shapes = files.map(f => ({ f, keys: keysOf(f) }));
  const used = new Set(), out = [];
  const named = f => (f.sheets || []).map(sh => ({ ...sh, name: f.sheets.length === 1 ? String(f.name || "file").replace(/\.[a-z]+$/i, "") : `${String(f.name || "file").replace(/\.[a-z]+$/i, "")} · ${sh.name}` }));
  for (const a of shapes) {
    if (used.has(a.f)) continue;
    const want = EXPORT_SHAPES.filter(x => a.keys.has(x.key) && x.pairWith).map(x => x.pairWith);
    const b = want.length ? shapes.find(o => o !== a && !used.has(o.f) && want.some(k => o.keys.has(k))) : null;
    if (b) { used.add(a.f); used.add(b.f); out.push({ ids: [a.f.id, b.f.id], name: `${a.f.name} + ${b.f.name}`, sheets: [...named(a.f), ...named(b.f)], files: [a.f, b.f] }); }
    else { used.add(a.f); out.push({ ids: [a.f.id], name: a.f.name, sheets: a.f.sheets, files: [a.f] }); }
  }
  return out;
}

// ── 4. the plan ───────────────────────────────────────────────────────────
// understand({sheets:[{name, grid}], fileName, today, overrides, answers})
// → everything the review screen shows and everything the write does.
//
// IMPORT-4: the plan is read in layers, each on the one before.
//   1. People   everyone in the file once: sheets that list the same people
//               merge (a shared ID first, then an email, then the exact name
//               with no contact detail that disagrees); couples are a household.
//   2. Roles    what each person is, from the data: donor (gave), pledger,
//               event guest, prospect (invited, never gave), volunteer, board,
//               staff, or a contact when nothing else is true.
//   3. Money    every gift and pledge, on its person. A gift with a person and
//               an amount always lands; with no date it lands undated.
//   4. Engagement  the event (invited, RSVP, attended, table, party size,
//               logistics), and communication choices (opted out, do not
//               contact, do not mail, do not call) with where they came from.
//   5. Everything else  every remaining column with data is kept on the person
//               as a custom field under its own header. Nothing is lost.
//
// answers: { date: "YYYY-MM-DD" (every undated gift), eventName, eventDate,
//            linkEvent: bool, useEventDate: bool,
//            rows: { "<sheet>:<line>": "gift" | "pledge" | "skip" } }
export function understand({ sheets = [], fileName = "", today, overrides = {}, answers = {}, ownPhones = [], ownDates = [], peopleHere = [], timezone = null, holdNameless = false } = {}) {
  const T = today || new Date().toISOString().slice(0, 10);
  const all = [], notes = [], localeAsks = [], grids = new Map();
  const lists = new Map(sheets.map(sh => [sh.name, AM.emailList(sh, fileName, sheets.length === 1)]).filter(([, l]) => l));   // FIX-189: nothing but emails, called "Do not contact list"
  const listAsks = new Map([...lists].map(([name, l]) => [name, AM.emailListQuestion(l, name, answers, lists.size > 1)])), listed = c => (listAsks.get(c.sheet) || {}).answer === "yes";
  for (const sh0 of sheets) {
    const el = lists.get(sh0.name), m = el && AM.asMarked(sh0, el, listAsks.get(sh0.name).answer === "yes"), sh = m ? { ...sh0, grid: m.grid } : sh0;
    const lg = localiseGrid(sh.grid || [], answers, sh.name); localeAsks.push(...lg.questions);   // IMPORT-14: 1.234,56, asked once when a column reads both ways
    // IMPORT-5: a report that writes its customer above their lines (QuickBooks) gives each line its customer
    const f = findTables(sh.name, reshapeKnownGrid(lg.grid), { headerLine: headerLineFor(answers, sh.name) });
    grids.set(sh.name, lg.grid);
    if (m && m.shift) f.tables.forEach(t => { t.headerLine += m.shift; t.body.forEach(b => { b.line += m.shift; }); });
    f.tables.forEach((t, i) => { t.key = `${sh.name}#${i + 1}`; all.push(t); });
    notes.push(...f.notes);
  }
  const tables = all.map(t0 => {
    // IMPORT-5: another system's known export places its own columns; her answers still win
    const shape = shapeOfTable(t0.header, dataRows(t0).map(b => b.raw || b.cells));
    // FIX-112: a report whose line is more than one gift, or names its giver outside its columns, says its rows itself
    if (shape && shape.adaptive) markFootLines(t0.header, t0.body);   // only a report has lines of its own under its rows
    const t = shape && shape.rows ? shape.rows(t0, { answers, readName, moneyOf, cents, isLabel: v => isTotalLabel(v) || isColumnWord(v) }) : t0;
    t.lines = new Set(t.body.map(b => b.line));
    t.payCol = shape && shape.paymentId ? t.header.findIndex(h => hnorm(h) === shape.paymentId) : -1;
    const auto = mapColumns(t, { today: T, ownDates });
    if (shape) applyShape(t, auto, shape);
    for (const c of auto) if (t.unused && t.unused[c.index]) Object.assign(c, { role: "ignore", reason: t.unused[c.index] });
    const ov = {};
    for (const [k, v] of Object.entries(overrides || {})) { const [tk, idx] = String(k).split("|"); if (tk === t.key) ov[idx] = v; }
    const { cols, refused } = applyOverrides(auto, ov);
    return { ...t, cols, refused, shape, wholeName: wholeNameColumn(t, cols, shape) };
  });
  // what each table is
  for (const t of tables) {
    const has = r => t.cols.some(c => c.role === r);
    const named = has("name") || has("first") || has("last") || has("lastFirst") || has("org") || has("email");
    t.kind = named && has("amount") ? "gifts" : named ? "people" : has("amount") ? "summary" : "other";
    // A sheet of people's IDs: a bare "ID" is the person's, not a gift's.
    if (t.kind === "people") for (const c of t.cols) if (c.role === "giftId" && !has("externalId")) { c.role = "externalId"; c.reason = `the header "${c.header}" on a list of people`; }
    t.isVolunteer = /volunteer/i.test(t.sheet) || t.cols.some(c => c.volunteerSignal);
  }
  const roleOf = (t, r) => t.cols.find(c => c.role === r);
  const anyDate = t => roleOf(t, "date") || roleOf(t, "pledgedOn") || roleOf(t, "dueDate");   // FIX-91: the day a gift on this sheet was given
  const cellOf = (t, b, c) => (b.raw ? b.raw[c.index] : b.cells[c.index]);
  const sheetKindRefused = applySheetKinds(tables, answers, (t, r) => !!roleOf(t, r));   // IMPORT-11: her answer per sheet
  const isNamed = t => ["name", "first", "last", "lastFirst", "org", "email"].some(r => roleOf(t, r));
  for (const t of tables) if (!t.shape && isBankStatement(t.header)) t.kind = "bank";   // FIX-112: whatever its columns were called
  const join = linkGiftSheetsById(tables, { roleOf, dataRows, cellOf, isNamed }); markPledgeSheets(tables, answers);   // SAFE-2 item 5: a Pledges sheet's rows are promises
  // IMPORT-8 · A GIFT IS COUNTED ONCE (shared/sheetReadLines.js)
  const planAsks = readPlanSheets(tables, answers, { dataRows, cellOf }, fileName);   // FIX-292: what people give each month is never a gift
  demotePeopleSheetAmounts(tables, { cellOf, dataRows });
  // HARDEN-1: does a column hold more than one value for one person's rows?
  // The person is read off the table's own name, email and ID cells.
  const variesWithinPerson = (t, c) => {
    const who = ["name", "first", "last", "lastFirst", "org", "email", "externalId"].map(r => roleOf(t, r)).filter(Boolean);
    if (!who.length) return false;
    const seen = new Map();
    for (const b of dataRows(t)) {
      const k = who.map(x => s(cellOf(t, b, x)).toLowerCase()).join("|"), v = s(cellOf(t, b, c));
      if (k.replace(/\|/g, "") === "" || !v) continue;
      if (seen.has(k) && seen.get(k) !== v) return true;
      if (!seen.has(k)) seen.set(k, v);
    }
    return false;
  };
  // FIX-52 · A NOTES SHEET IS NOT PEOPLE. A table with a reviewer's columns
  // ("What to check", "How matched") and no money, whose rows mostly name
  // people another sheet already lists, is notes about those people: not read
  // as people, and its columns are not kept as fields, unless she says
  // "Import it anyway" (answers.notesSheets).
  const notesSheets = [];
  {
    const variants = name => {
      const w = readName({ full: name });
      const out = new Set([w.name, w.household, ...(w.people || []).map(x => x.name)].filter(Boolean).map(x => x.toLowerCase().replace(/[^a-z0-9& ]/g, "").replace(/\s+/g, " ").trim()));
      return out;
    };
    const rowName = (t, b) => {
      const g = r => { const c = roleOf(t, r); return c ? s(cellOf(t, b, c)) : ""; };
      if (g("first") || g("last")) return `${g("first")} ${g("last")}`.trim();
      return g("name") || g("lastFirst") || g("org");
    };
    const wanted = new Set((Array.isArray(answers.notesSheets) ? answers.notesSheets : []).map(String));
    for (const t of tables) {
      if (t.kind !== "people" && t.kind !== "other") continue;
      if (t.cols.some(c => c.role === "amount" || c.role === "pledgeTotal")) continue;
      const noteCols = t.cols.filter(c => NOTES_HDR_RE.test(hnorm(c.header)));
      if (!noteCols.length) continue;
      const nameCol = t.cols.find(c => ["name", "lastFirst", "first", "last", "org"].includes(c.role))
        || t.cols.find(c => /^(person|who|name|guest|donor)$/.test(hnorm(c.header)));
      if (!nameCol) continue;
      const others = tables.filter(o => o !== t && (o.kind === "people" || o.kind === "gifts"));
      if (!others.length) continue;
      const known = new Set(), ids = new Set(), emails = new Set();
      for (const o of others) for (const b of dataRows(o)) {
        for (const v of variants(rowName(o, b))) known.add(v);
        const ic = roleOf(o, "externalId"); if (ic) { const v = s(cellOf(o, b, ic)).toLowerCase(); if (v) ids.add(v); }
        const ec = roleOf(o, "email"); if (ec) { const v = s(cellOf(o, b, ec)).toLowerCase(); if (v) emails.add(v); }
      }
      const rows = dataRows(t);
      let hits = 0;
      for (const b of rows) {
        const nm = nameCol.role ? rowName(t, b) : s(cellOf(t, b, nameCol));
        const cells = b.cells.map(x => s(x).toLowerCase());
        if ([...variants(nm)].some(v => known.has(v)) || cells.some(v => v && (ids.has(v) || emails.has(v)))) hits++;
      }
      if (!rows.length || hits < rows.length * 0.6) continue;
      const entry = { sheet: t.sheet, key: t.key, rows: rows.length, matched: hits, columns: noteCols.map(c => c.header), imported: wanted.has(t.sheet),
        sentence: `Sheet '${t.sheet}' looks like notes about people already on the list. Not imported.` };
      notesSheets.push(entry);
      if (!entry.imported) t.kind = "notes";
    }
  }
  // A shared ID column links sheets: a gift sheet's ID whose values are the
  // people sheet's IDs is the person, never the gift (and gifts attach by it,
  // never by name, when it exists).
  const peopleIds = new Set();
  for (const t of tables) if (t.kind === "people") { const c = roleOf(t, "externalId"); if (c) for (const b of dataRows(t)) { const v = s(cellOf(t, b, c)); if (v) peopleIds.add(v.toLowerCase()); } }
  for (const t of tables) if (t.kind === "gifts" && peopleIds.size && !roleOf(t, "externalId")) {
    const c = roleOf(t, "giftId");
    if (!c) continue;
    const vals = dataRows(t).map(b => s(cellOf(t, b, c)).toLowerCase()).filter(Boolean);
    if (vals.length && vals.filter(v => peopleIds.has(v)).length >= vals.length * 0.5) {
      c.role = "externalId"; c.reason = `the same IDs as your list of people, so each gift attaches to its person by ID`; c.by = "rule"; c.links = true;
    }
  }
  const usable = tables.filter(t => t.kind === "gifts" || t.kind === "people");
  // people first, so a gift sheet finds the person its ID names
  const place = t => (t.kind !== "people" ? 2 : t.monthly ? 1 : 0);
  usable.sort((a, b) => place(a) - place(b));
  const giftTables = usable.filter(t => t.kind === "gifts");
  const fileKind = giftTables.length ? "gifts" : usable.length ? "people" : "unknown";
  const dateAnswer = answers.date && /^\d{4}-\d{2}-\d{2}$/.test(answers.date) ? answers.date : null;
  // "Date them all" with the event linked is the event's date too (the write reads it the same way)
  const eventDateAnswer = answers.eventDate && /^\d{4}-\d{2}-\d{2}$/.test(answers.eventDate) ? answers.eventDate : (answers.linkEvent && dateAnswer) || null;
  // IMPORT-5: a pledge with no date of its own is due from the event's date,
  // from a date she chose (that day, then yearly), or has no set due date.
  // Unanswered, it has none, and the question blocks. FIX-58 (Jonathan, 29
  // Oct): from the event's date means Dec 31 of the event's year, then yearly
  // on Dec 31, for one-year and multi-year pledges alike, so a pledge made at
  // a dinner is never overdue the week after it.
  const pledgeDueDate = answers.pledgeDueDate && /^\d{4}-\d{2}-\d{2}$/.test(answers.pledgeDueDate) ? answers.pledgeDueDate : null;
  const pledgeDueBase = answers.pledgeDue === "event" ? eventDateAnswer : answers.pledgeDue === "choose" ? pledgeDueDate : null;
  // MONEY-2 item 5 (fleet, 6 to 7 Dec): "The Pledges sheet import stored due 2027-03-31 and 2027-06-30 both as
  // Dec 31, 2027." A due date the FILE gave (`own`) is that day. Only a day Steward counted from (the event's
  // date) moves to Dec 31, and a date she chose stays her date.
  const singleDue = (base, own = false) => !base ? null : own || (answers.pledgeDue === "choose" && base === pledgeDueDate) ? base : yearEnd(base);
  const questions = planSheetQuestions(planAsks.filter(t => t.kind === "gifts"), dataRows);
  const dateGuesses = [], tidier = amountTidier();   // IMPORT-9
  const help = [];
  const hasEngagement = usable.some(t => t.cols.some(c => ENGAGE_ROLES.has(c.role)));

  // Every column's fate: mapped (a Steward field), kept (a custom field under
  // its own header), or skipped with the reason said out loud. A column with
  // data is never skipped by default; the one exception is a money-shaped
  // column on a table that has no amount yet, which may be the gift.
  for (const t of tables) for (const c of t.cols) {
    const usableT = t.kind === "gifts" || t.kind === "people";
    if (!usableT) {
      c.disposition = "skipped";
      c.skipReason = t.kind === "summary" ? "a summary of amounts with no names, so it is not people or gifts"
        : t.kind === "bank" ? "a bank statement: money arriving, not who gave it" : t.kind === "notes" ? "notes about people already on the list, not imported" : "a table with no names and no amounts";
      continue;
    }
    if (c.role === "ignore") { c.disposition = "skipped"; c.skipReason = c.reason || "you left it out"; continue; }
    if (c.role === "keep") { c.disposition = "kept"; continue; }
    if (c.role === "totalOf") { c.disposition = "skipped"; c.skipReason = "a total of the gifts in this file"; continue; }
    // FIX-257: anonymous is about a gift. A list of people has none to mark, so the column stays under its own name, never let go
    if (c.role === "anonymous" && t.kind === "people") { c.role = "keep"; c.disposition = "kept"; c.reason = "it is about a gift, and this is a list of people, so it is kept under its own name"; continue; }
    if (c.role) { c.disposition = "mapped"; continue; }
    const p = c.profile;
    // a list of people with a date and a column of numbers may be a list of gifts
    const maybeAmount = !roleOf(t, "amount") && p.money >= 0.8 && p.smallCount < 0.9
      && (t.kind === "gifts" || anyDate(t) || p.currency >= 0.2);
    if (maybeAmount || (c.mismatch && p.money >= 0.8 && !roleOf(t, "amount"))) {
      c.disposition = "question";
      help.push({ kind: "column", key: `${t.key}|${c.index}`, sheet: t.sheet, header: c.header || `(column ${c.index + 1})`,
                  sample: p.sample, reason: c.mismatch || "this may be the amount: Steward could not tell", options: SHEET_ROLES });
      continue;
    }
    // IMPORT-12: the column it duplicated may have been placed elsewhere since (a known shape); then it is no copy
    const twin = c.duplicateOf ? roleOf(t, c.duplicateOf) : null;
    if (twin && dataRows(t).every(b => s(cellOf(t, b, c)) === s(cellOf(t, b, twin)))) {
      c.disposition = "skipped"; c.skipReason = `the same values as "${twin.header}"`; continue;
    }
    // section labels in a headed column ("Month": January, February) are not data
    if (dataRows(t).every(b => isBlank(b.cells[c.index]) || b.cells.filter(x => !isBlank(x)).length === 1)) {
      c.disposition = "skipped"; c.skipReason = "section labels between the rows, not a column of data"; continue;
    }
    // HARDEN-1: on a table of gifts, a column that is about the gift belongs to
    // the gift, never the person. A category is read cell by cell: an event or
    // appeal label is the gift's campaign (gifts.campaign, which reports and an
    // event's fallback read), an accounting label stays on the gift's note as
    // its category. Any other column whose value differs between one person's
    // gifts goes on each gift's note under its header. Kept on the person it kept only one.
    if (t.kind === "gifts" && roleOf(t, "amount")) {
      if (GIFT_CATEGORY_HDR.test(hnorm(c.header)) && !roleOf(t, "category")) {
        c.role = "category"; c.disposition = "mapped"; c.by = "rule";
        c.reason = `the header "${c.header}" on a list of gifts: an event or appeal is the gift's campaign, any other label stays on the gift as its category`;
        continue;
      }
      // TYPES-1: a column of dates on a list of gifts with no date yet is the gift's date, never its note
      if (!anyDate(t) && p.count && (p.date >= 0.5 || p.dateLoose >= 0.5)) {
        c.role = "date"; c.disposition = "mapped"; c.by = "contents";
        c.reason = `${Math.round(Math.max(p.date, p.dateLoose) * 100)}% of its cells read as dates: the date each gift was given`;
        continue;
      }
      if (variesWithinPerson(t, c)) {
        c.role = "giftNote"; c.disposition = "mapped"; c.by = "rule";
        c.reason = "it differs between one person's gifts, so it is kept on each gift's note";
        continue;
      }
    }
    c.role = "keep"; c.disposition = "kept"; c.by = c.by || "rule";
    c.reason = c.mismatch ? `${c.mismatch}, so it is kept under its own name` : c.duplicateOf
      ? `another column is already the ${ROLE_LABELS[c.duplicateOf].toLowerCase()}, so this one is kept under its own name`
      : "kept on each person under its own name";
  }
  for (const t of tables) if (t.kind === "summary" || t.kind === "other") {
    help.push({ kind: "table", key: t.key, sheet: t.sheet, header: t.header.filter(Boolean).join(", "), line: t.headerLine,
                reason: t.kind === "summary" ? "a table of amounts with no names: read as a summary, not gifts" : "a table with no names and no amounts",
                informational: true });
  }

  // ── Placeholders: an email or phone on three or more people with different
  // last names is the organisation's own line, not theirs. It is never used to
  // tell people apart and never copied onto them.
  const contactLasts = { email: new Map(), phone: new Map() };
  const contactNames = { email: new Map(), phone: new Map() };
  const contactShown = { email: new Map(), phone: new Map() };   // the value as the file wrote it
  for (const t of usable) for (const b of dataRows(t)) {
    const who = readName({ first: roleOf(t, "first") && cellOf(t, b, roleOf(t, "first")), last: roleOf(t, "last") && cellOf(t, b, roleOf(t, "last")),
      full: roleOf(t, "name") && cellOf(t, b, roleOf(t, "name")), lastFirst: roleOf(t, "lastFirst") && cellOf(t, b, roleOf(t, "lastFirst")), org: roleOf(t, "org") && cellOf(t, b, roleOf(t, "org")) });
    const last = (who.name || "").split(/\s+/).pop().toLowerCase();
    for (const k of ["email", "phone"]) {
      const c = roleOf(t, k); if (!c) continue;
      const v = k === "email" ? s(cellOf(t, b, c)).toLowerCase() : s(cellOf(t, b, c)).replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
      if (!v) continue;
      if (!contactLasts[k].has(v)) { contactLasts[k].set(v, new Set()); contactNames[k].set(v, new Set()); contactShown[k].set(v, s(cellOf(t, b, c))); }
      if (last) { contactLasts[k].get(v).add(last); contactNames[k].get(v).add((who.name || "").toLowerCase()); }
    }
  }
  const placeholder = { email: new Set(), phone: new Set() };
  // IMPORT-8 · A HOUSEHOLD'S LANDLINE STAYS ON EACH PERSON. A phone is dropped
  // only when it is the organization's own (a signature's phone) or is on
  // more than 10 people; an email on 3 or more last names is still a shared inbox.
  const phoneKey = v => s(v).replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  const ownPhoneKeys = new Set((ownPhones || []).map(phoneKey).filter(x => x.length >= 7));
  const placeholderWhy = new Map();
  for (const [v, lasts] of contactLasts.email) if (lasts.size >= 3 || contactNames.email.get(v).size > 20) placeholder.email.add(v);   // FIX-152: over 20 names is an office's inbox, one last name or not
  for (const [v] of contactLasts.phone) {
    const many = contactNames.phone.get(v).size > SHARED_PHONE_MAX;
    if (ownPhoneKeys.has(v) || many) { placeholder.phone.add(v); placeholderWhy.set(v, ownPhoneKeys.has(v) ? "own" : "many"); }
  }

  const people = new Map();   // key → the record
  const byId = new Map(), byName = new Map();
  // FIX-152: who a row at an email is: the person there its name fits (oneEmail.js). Its name as the file wrote it, a title, middle
  // name or suffix from a column of its own beside it
  const here = new Map(peopleHere), byEmail = emailsOfFile(answers.sameEmail || {}, here);
  const readWho = (t, b, kept = () => {}) => {
    const cell = r => { const c = roleOf(t, r); return c ? cellOf(t, b, c) : null; };
    const clean = r => {
      const v = cell(r);
      if (isBlank(v) || isOrgName(v)) return v;
      const nn = nameAndNotes(v);
      if (!nn.changed || nn.isNote || !nn.name) return v;
      kept(s(v), nn);
      return nn.name;
    };
    const nameIn = { first: clean("first"), last: clean("last"), full: clean("name"), lastFirst: clean("lastFirst") };
    // FIX-281: a company has no First and Last, only the export's whole-name column
    if (t.wholeName && !Object.values(nameIn).some(v => !isBlank(v)) && isBlank(cell("org"))) nameIn.full = cellOf(t, b, t.wholeName);
    const who = readName({ ...nameIn, org: cell("org") });
    const rowName = s(nameIn.full) || s(nameIn.lastFirst) || [s(nameIn.first), s(nameIn.last)].filter(Boolean).join(" ") || who.name;
    // FIX-144: First and Last made the name when both are there, whatever a Preferred Name, a Household Name or a spouse's First and
    // Last beside them says
    return { who, rowName, madeOf: s(nameIn.first) && s(nameIn.last) ? `${s(nameIn.first)} ${s(nameIn.last)}` : rowName || who.name };
  };
  const writtenAs = (t, b, who, named) => ({ name: who.kind === "organization" ? who.name : named.shown || named.name || who.name, title: named.titleColumn || named.greeted, middle: named.middleName, suffix: named.suffix, sheet: t.sheet, line: b.line });
  // the people one email has in the whole file, for a row with nothing but that email: the row's place in the file never matters
  let rowsAtEmail = null; const sharing = new Map();
  const sharedInFile = email => {
    if (sharing.has(email)) return sharing.get(email);
    if (!rowsAtEmail) {
      rowsAtEmail = new Map();
      for (const t of usable) for (const b of roleOf(t, "email") ? dataRows(t) : []) { const e = s(cellOf(t, b, roleOf(t, "email"))).toLowerCase(); if (e) { if (!rowsAtEmail.has(e)) rowsAtEmail.set(e, []); rowsAtEmail.get(e).push([t, b]); } }
    }
    const all = emailsOfFile(answers.sameEmail || {}, here);
    for (const [t, b] of rowsAtEmail.get(email) || []) {
      const { who, madeOf } = readWho(t, b);
      if (!s(who.name) || s(who.name).toLowerCase() === email) continue;
      const row = writtenAs(t, b, who, namedOnRow({ who, rowName: madeOf, cells: t.cols.map(c => ({ header: c.header, value: s(cellOf(t, b, c)) })) })), at = all.find(email, row);
      all.add(email, at.key || `${t.sheet}:${b.line}`, row);
    }
    sharing.set(email, all.names(email));
    return sharing.get(email);
  };
  // the IDs on rows that name somebody: a row with only that ID and an email is theirs, wherever it stands (FIX-189)
  let namedIds = null;
  const namedById = id => {   // -> their names, or undefined
    if (!namedIds) { namedIds = new Map(); for (const t of usable) { const c = roleOf(t, "externalId"); for (const b of c ? dataRows(t) : []) { const v = s(cellOf(t, b, c)).toLowerCase(), n = v && s(readWho(t, b).who.name); if (n && !EMAIL_CELL_RE.test(n)) { if (!namedIds.has(v)) namedIds.set(v, new Set()); namedIds.get(v).add(n.toLowerCase()); } } } }
    return namedIds.get(id);
  };
  const rowFacts = new Map();   // MIGRATE-1
  const gifts = [], pledges = [], aside = [], totals = [], flags = [], totalChecks = [];   // IMPORT-10: totals that do not foot
  const refundCands = [], columnCredits = [], rowCredits = [];   // IMPORT-12: settled after every row is read
  let ownCreditRows = 0;   // FIX-73 item 5: rows whose Soft Credit column names only their own person
  const nearMisses = [];
  // FIX-59 · ONE PERSON, TWO SPELLINGS, ON TWO LISTS OF ONE EVENT. When an
  // event's file brings in more than one list (a guest list and a seating
  // chart), a name on a later list that nearNames.js reads as a spelling, a
  // nickname or a couple's form of someone on an earlier list is a question,
  // answered in one pass: Same person (the default, shown) reads the row into
  // the earlier list's person and keeps that spelling; Different makes a new
  // person. Never a silent new person, never a silent merge.
  const nearDupes = [];
  const nearAns = (answers && answers.nearDuplicates) || {};
  const multiList = usable.length >= 2 && hasEngagement;
  const nearWord = w => s(w).toLowerCase().replace(/[^a-z]/g, "");
  const nearIndex = { first: new Map(), last: new Map() };
  const nearAdd = (map, k, p) => { if (!k) return; if (!map.has(k)) map.set(k, []); map.get(k).push(p); };
  // IMPORT-7: people read so far, by last name (the near-miss check asked all of them: 25k rows, 67 s)
  const byLastName = new Map();
  // FIX-59 · NOTES ARE NOT PEOPLE. A row whose name cell is a note ("1 Celiac
  // Diet") is a note on the person on the row above it; a note in a name
  // ("Ivy (send with Harlan's) Brooks", "**Gideon Pratt") is moved off it.
  const noteRows = [], namesCleaned = [];
  const merged = [];   // IMPORT-5 (7c): rows read into a person already on the list
  const occ = new Map(), rowCk = rowChecks(answers), idOnce = GR.giftIdOnce(), emailOnlyUsed = [], matchRow = matchRowsOf(answers), book = AM.addressBook(listed); let amountColumnCents = 0;   // HONOR-1: the file's own Amount column, every row
  const sourceFile = s(fileName) || "your file";
  const nameKeyOf = w => w.kind + ":" + String(w.name || "").toLowerCase().replace(/[^a-z0-9& ]/g, "").replace(/\s+/g, " ");
  const monthly = monthlyMarks({ cellOf, moneyOf, cents, today: T, dayIn: (t, c, v) => (isBlank(v) ? null : dateOf(v, { serials: true, dayFirst: !!(c.guess && c.guess.dayFirst), today: T, year: answers.year || null }) || null) });
  const unreadMarks = [];   // FIX-153: the cells of a do-not column nobody could read, each with its row
  const personGiftCents = new Map();   // for "Gave at dinner" checks
  const keptHeaders = new Map();       // header → { header, sheet, count }
  for (const t of usable) {
    const role = r => roleOf(t, r);
    const get = (b, r) => { const c = role(r); return c ? cellOf(t, b, c) : null; };
    // FIX-91: a pledge is due on its due column. The day it was promised dates only a gift, on a sheet with no other date.
    const dueCol = role("dueDate"), pledgedCol = role("pledgedOn"), dateCol = anyDate(t);
    const dateCell = b => (dateCol ? cellOf(t, b, dateCol) : null);
    // the row's own key reads the date column it always read, the first one, so a file imported before is still known
    const keyDateCol = [role("date"), pledgedCol, dueCol].filter(Boolean).sort((a, b) => a.index - b.index)[0];
    const dg = dateCol ? guessDates({ t, dateCol, rows: dataRows(t), cellOf, dateOf, T, answers }) : null;   // IMPORT-9: never a silent guess
    if (dg) { if (dg.question) questions.push(dg.question); dateGuesses.push(dg.guess); }
    const dctx = dateCol ? { serials: true, dayFirst: dg.dayFirst, today: T } : null;
    const days = dayReader({ t, cellOf, timezone, dateCol: role("date") || null });   // FIX-210: a time in UTC is the organization's day
    const dayIn = (b, col) => v => { const r = days.read(normalizeDate(withoutZone(s(v))).value, v, col, b); return { value: r.day, fileDay: r.fileDay }; };
    const dueGuess = dueCol && dueCol !== dateCol ? guessDates({ t, dateCol: dueCol, rows: dataRows(t), cellOf, dateOf, T, answers }) : dg;
    if (dueGuess && dueGuess !== dg) { if (dueGuess.question) questions.push(dueGuess.question); dateGuesses.push(dueGuess.guess); }
    const nameCols = ["name", "first", "last", "lastFirst", "org", "email"].map(role).filter(Boolean);
    const moneyCols = t.cols.filter(c => c.role === "amount" || c.role === "pledgeTotal");
    // IMPORT-5 (7a): the whole address in one column, with no city, state or ZIP column beside it
    const oneColumnAddress = !!role("address") && !role("city") && !role("state") && !role("zip");
    const noteCols = t.cols.filter(c => c.role === "note" || c.role === "keep");
    if (t.monthly) {
      for (const c of [t.monthly.last, t.monthly.ends]) if (c) { c.guess = guessDates({ t, dateCol: c, rows: dataRows(t), cellOf, dateOf, T, answers }); if (c.guess.question) questions.push(c.guess.question); dateGuesses.push(c.guess.guess); }
      monthly.start(t, dataRows(t));
    }
    t.saysMore = 0; t.readCount = 0;   // rows that are people or gifts: not titles, labels or totals
    let lastPerson = null;   // FIX-59: the person on the row above, for a note typed as a row
    const nameRoleCols = ["name", "lastFirst", "first", "last"].map(role).filter(Boolean);
    const tableSums = Object.fromEntries(moneyCols.map(c => [c.index, 0]));
    const sinceSubtotal = Object.fromEntries(moneyCols.map(c => [c.index, 0]));
    // what one row says about being contacted, onto a person or (FIX-189) onto an address with no name
    const readMarks = (person, tt, bb, died) => {
      const src = (c, v) => ({ header: c.header, value: v, sheet: tt.sheet, file: sourceFile });
      for (const c of tt.cols.filter(c => COMMS_ROLES.has(c.role))) {   // FIX-153: every column that names a choice, two of the same included
        const r = c.role;
        const raw0 = s(cellOf(tt, bb, c)); if (!raw0) continue;
        const raw = c.values && c.values[raw0.toLowerCase()] ? c.values[raw0.toLowerCase()] : raw0;   // IMPORT-12: a system's own words
        // FIX-153: "DNC" in a mailing-list or opt-out column is still that no
        if (r === "mailingList" || r === "optOut") for (const k of marksNamed(raw)) if (k === "doNotContact" || k === "doNotSolicit") person.comms[k] = person.comms[k] || { ...src(c, raw), line: bb.line };
        if (r === "mailingList") {
          // IMPORT-8: the choice column's own cell ("Unsubscribed", "please remove
          // me"), never a note elsewhere on the row
          if (OPT_OUT_WORDS.test(raw) || MAILING_REMOVE_RE.test(raw)) person.comms.optOut = person.comms.optOut || src(c, raw);
          else if (truthy(raw) === true) person.comms.optIn = person.comms.optIn || src(c, raw);
          continue;
        }
        if (r === "commRestrictions") {
          for (const k of marksNamed(raw)) person.comms[k] = person.comms[k] || { ...src(c, raw), line: bb.line };
          continue;
        }
        if (r === "optOut") { if (truthy(raw) === true || OPT_OUT_WORDS.test(raw)) person.comms.optOut = person.comms.optOut || src(c, raw); continue; }
        if (r in DO_NOT_HEADERS) {   // FIX-153: a yes, or the cell's own words ("DNC"); one that is neither is shown to her
          const read = readDoNot(r, raw, truthy(raw) === true);
          for (const k of read.marks) person.comms[k] = person.comms[k] || { ...src(c, raw), line: bb.line };
          if (read.unread && !person.quiet) unreadMarks.push({ sheet: tt.sheet, line: bb.line, name: person.name, header: c.header, value: raw.slice(0, 120) });
          continue;
        }
        if (truthy(raw) !== true) continue;
        if (r === "deceased") died({ ...src(c, raw), line: bb.line });   // FIX-144: every row's own yes, with whom it names
      }
      // IMPORT-8: a note that reads like a preference is listed, nothing set
      notePreferences(person, tt.cols.filter(c => !COMMS_ROLES.has(c.role)).map(c => ({ header: c.header, role: c.role, value: s(cellOf(tt, bb, c)) })).filter(c => !(person.addressOnly && AM.notYet(c))), tt.sheet, bb.line, note => died({ ...note, file: sourceFile, fromNote: true }));
    };
    let part = null, from = aside.length;   // FIX-112: what a line's second gift sets aside says so
    const tag = next => { if (part) for (const a of aside.slice(from)) a.part = part; part = next || null; from = aside.length; };
    for (const b of t.body) {
      if (b.blank || b.repeatHeader) continue;
      tag(b.part);
      const cells = b.cells;
      const filled = cells.filter(c => !isBlank(c));
      if (b.report) { notes.push({ sheet: t.sheet, line: b.line, text: filled.join(" "), label: true, report: true }); continue; }
      const nameText = nameCols.filter(c => c.role !== "email").map(c => s(cells[c.index])).filter(Boolean).join(" ") || (t.wholeName && s(cells[t.wholeName.index])) || nameCols.map(c => s(cells[c.index])).filter(Boolean).join(" "), ac = t.kind === "gifts" && moneyCols.find(m => m.role === "amount"), acV = ac ? moneyOf(cellOf(t, b, ac)) : null; if (acV != null) amountColumnCents += cents(acV);
      if (b.hold) { t.readCount++; aside.push({ sheet: t.sheet, line: b.line, who: b.who || null, reason: b.hold, cells: filled.slice(0, 6), cents: acV != null ? cents(acV) : null }); continue; }   // FIX-112
      // FIX-59: a note typed as a row under its person ("2 Vegan") is that person's note, never a person
      {
        const noteText = nameRoleCols.map(c => s(cells[c.index])).filter(Boolean).join(" ");
        const emailCell = role("email") ? s(cellOf(t, b, role("email"))) : "";
        if (noteText && !emailCell && !moneyCols.some(m => moneyOf(cellOf(t, b, m)) != null) && !isOrgName(noteText) && nameAndNotes(noteText).isNote) {
          if (lastPerson) {
            lastPerson.personNotes.push({ text: noteText, sheet: t.sheet, line: b.line, asRow: true });
            noteRows.push({ sheet: t.sheet, line: b.line, text: noteText, attachedTo: lastPerson.name, personKey: lastPerson.key });
          } else {
            t.readCount++;
            aside.push({ sheet: t.sheet, line: b.line, reason: `a note ("${noteText}"), not a person, with no one on the row above it on this sheet to attach it to`, cells: filled.slice(0, 6), cents: null });
          }
          continue;
        }
      }
      // a section label ("October 2026") or a stray line inside the table.
      // IMPORT-6: on a list of people, a row holding only a name is a person
      // (1 Nov: the 317 name-only rows of a 1,697-row list were read as labels
      // and vanished from the preview without a line).
      if (filled.length === 1 && !moneyCols.some(m => !isBlank(cells[m.index]))) {
        const lbl = filled[0];
        const aName = t.kind === "people" && nameCols.some(c => s(cells[c.index]) === lbl) && !SECTION_LABEL_RE.test(lbl) && !NOTE_LINE(lbl);
        if (!aName && !NUMERIC_TOTAL_RE.test(lbl) && !EMAIL_CELL_RE.test(lbl)) { notes.push({ sheet: t.sheet, line: b.line, text: lbl, label: true, ...(NOTE_LINE(lbl) ? { noteLine: true } : {}) }); continue; }
      }
      const moneyHere = moneyCols.filter(m => moneyOf(cellOf(t, b, m)) != null);
      // IMPORT-10 (shared/totalRows.js): a total is a short label in a label's place, never a row
      // with a person on it; one that does not foot is listed for her to check, never dropped.
      const amtCol = moneyCols.find(m => m.role === "amount");
      // IMPORT-13: on gifts joined by ID, the ID names the person, so a $100 that equals the rows above is a gift, not a total
      const idNames = t.linkedById && byId.has(s(get(b, "externalId")).toLowerCase()) ? s(get(b, "externalId")) : "";
      // FIX-71: nothing on the row but a name and money, when every row above it (two with dates, or three) says more
      const plain = new Set([...nameCols.filter(c => c.role !== "email"), ...moneyCols].map(c => c.index)), more = cells.some((c, i) => !plain.has(i) && !isBlank(c));
      const loneAfterFull = !more && t.readCount >= (dateCol ? 2 : 3) && t.saysMore === t.readCount;
      // FIX-112: a line a report's own reader made, or one with the report's ID, day and giver, is a gift whatever its company is called ("Total Wares")
      const ownLine = b.part || b.match || (t.shape && t.shape.rows && nameText && s(get(b, "giftId")) && !isTotalLabel(s(get(b, "giftId"))) && !isBlank(get(b, "date")));
      if (!ownLine && readTotalRow({ t, b, cells, moneyHere, amtCol, nameText: nameText || idNames, loneAfterFull, sums: { table: tableSums, since: sinceSubtotal }, totals, checks: totalChecks, answers, cellOf, moneyOf, cents, fmt$ })) continue;
      if (!b.part) { t.readCount++; if (more) t.saysMore++; }
      if (!moneyHere.length && GR.isTotalPersonRow({ nameText, contact: ["email", "phone", "address"].map(r => get(b, r)) })) {   // IMPORT-13
        aside.push({ sheet: t.sheet, line: b.line, reason: `a total line ("${nameText.slice(0, 40)}"), not a person`, totalLine: true, cells: filled.slice(0, 6), cents: null }); continue; }
      if (!nameText && !(t.linkedById && byId.has(s(get(b, "externalId")).toLowerCase()))) {   // IMPORT-11: the ID names the person
        for (const m of moneyHere) { const v = cents(moneyOf(cellOf(t, b, m))); tableSums[m.index] += v; sinceSubtotal[m.index] += v; }
        const v = amtCol ? moneyOf(cellOf(t, b, amtCol)) : null;
        aside.push({ sheet: t.sheet, line: b.line, reason: t.noName || "no name, email or organization on this row", cells: filled.slice(0, 6), cents: v != null ? cents(v) : null });
        continue;
      }
      // ── layer 1: who
      // FIX-59: markup and parenthetical notes come off a person's name and onto their note
      const rowNotes = [];
      const read = readWho(t, b, (from, nn) => {
        rowNotes.push(...nn.notes);
        namesCleaned.push({ sheet: t.sheet, line: b.line, from, name: nn.name, note: nn.notes.length ? nn.notes.join("; ") : null });
      });
      let who = read.who;
      const { rowName, madeOf } = read;
      let email = s(get(b, "email")).toLowerCase();
      const inbox = email && placeholder.email.has(email) ? email : ""; if (inbox) email = s(who.name) || (b && byId.has(s(get(b, "externalId")).toLowerCase())) ? "" : inbox;   // FIX-189: with no name, the row is about the inbox itself
      const extId = s(get(b, "externalId"));
      let onlyEmail = null, lone = false, another = false, noName = false;   // FIX-212. another (FIX-269): a row further down names the person this ID is, so the ID says whose the row is and the email never does
      let emailNoGift = false; if (!EMAIL_CELL_RE.test(email) && EMAIL_CELL_RE.test(s(who.name)) && !placeholder.email.has(s(who.name).toLowerCase())) { email = s(who.name).toLowerCase(); who.name = ""; }   // HONOR-1: an email in the name column (or alone on the row) is a row with only an email, never a label
      if (!s(who.name) && email) {   // IMPORT-13: only an email asks once; set aside by default
        const amtV = amtCol ? moneyOf(cellOf(t, b, amtCol)) : null, row = { sheet: t.sheet, line: b.line, email, cents: amtV != null ? cents(amtV) : null };
        const sharing = extId && byId.has(extId.toLowerCase()) ? [] : sharedInFile(email);   // FIX-152: it could be either of theirs
        const shifted = b.width != null && b.width > t.header.length ? { cells: b.width, header: t.header.length } : null;   // HONOR-1: only a row wider than its header reads shifted
        const hold = holdNameless && amtV != null && t.kind !== "people" && !shifted;   // FIX-212: money with an email and no name is handed on, marked, for Steward to look for whose it is (namelessRows.js)
        const list = listAsks.get(t.sheet), named = !list && answers.emailOnly === "name";
        const known = !!extId && byId.has(extId.toLowerCase()), alone = !inbox && sharing.length < 2 && byEmail.has(email);   // alone: the row goes on to the one person who has it, or whose ID it has
        const idNames = extId && !known ? namedById(extId.toLowerCase()) : null;
        noName = true; another = !!idNames && !(sharing.length === 1 && idNames.has(sharing[0].toLowerCase()));
        const mark = known && (alone || hold || named) ? null : book.stub(email, t.sheet, b.line, hold || alone, extId.toLowerCase());   // FIX-189: what the row says about the address itself, or about whoever has its ID
        if (mark) { if (!shifted) readMarks(mark, t, b, () => {}); AM.anyCell(mark, t.cols.filter(c => shifted || !(COMMS_ROLES.has(c.role) || c.role === "email" || c.role === "deceased")).map(c => ({ header: c.header, role: c.role, value: s(cellOf(t, b, c)), sheet: t.sheet, file: sourceFile, line: b.line })), shifted); }
        const says = !!mark && book.has(mark);
        if (says && !hold && (!alone || idNames)) { const at = { ...row, who: email, cents: row.cents, reason: GR.EMAIL_ONLY_REASON(email, shifted) }; aside.push(at); book.add(mark, at); continue; }
        if (says) book.add(mark);
        if (inbox) { aside.push({ ...row, who: email, reason: `only an email, and it is on ${contactNames.email.get(email).size} different people in this file` }); continue; }
        if (hold) onlyEmail = email;
        if (another && !hold) { aside.push({ ...row, who: email, reason: GR.EMAIL_ONLY_REASON(email, shifted) }); continue; }
        if (hold && (another || sharing.length > 1 || !(byEmail.has(email) || (extId && byId.has(extId.toLowerCase()))))) lone = true;
        else if (sharing.length > 1) { aside.push({ ...row, who: email, reason: GR.EMAIL_SHARED_REASON(sharing), sharedEmail: email }); continue; }
        if (!lone && !byEmail.has(email) && !named) { aside.push({ ...row, who: email, ...(list && list.answer ? { reason: AM.LEFT_AS_IS } : list ? { reason: GR.EMAIL_ONLY_REASON(email, shifted) } : { reason: GR.EMAIL_ONLY_REASON(email, shifted), emailOnly: email }) }); continue; }
        if (!lone && !byEmail.has(email)) emailOnlyUsed.push(row);
        who.kind = "person"; who.name = email; who.people = [{ name: "" }]; emailNoGift = amtV == null;   // HONOR-1: no amount is a person with no gift, never "is not a number"
      }
      const rowCells = t.cols.map(c => ({ header: c.header, value: s(cellOf(t, b, c)) }));
      // FIX-144: whom this row names, before it is joined to anybody
      const named = namedOnRow({ who, rowName: madeOf, byId: !!extId, cells: rowCells });
      const nameKey = nameKeyOf(who);
      const written = who.name === email ? { name: "" } : writtenAs(t, b, who, named);
      let pkey = null, linkedBy = null, there = null;
      if (lone) pkey = nobodyAt(email, another ? extId : "");
      else if (extId && byId.has(extId.toLowerCase())) { pkey = byId.get(extId.toLowerCase()); linkedBy = "id"; }
      else if (email && (there = byEmail.find(email, written)).key) { pkey = there.key; linkedBy = "email"; }
      else if (byName.has(nameKey) && !byEmail.isAt(email, byName.get(nameKey))) {   // FIX-152: ruled out at the email is never let back in by the name
        const k = byName.get(nameKey), other = people.get(k);
        // the same name with a different email, or a different ID, is someone else
        const clash = (email && other.email && other.email !== email) || (extId && other.externalId && other.externalId.toLowerCase() !== extId.toLowerCase());
        if (!clash) { pkey = k; linkedBy = "name"; }
      }
      let nearAsked = false;
      if (!pkey && multiList && who.kind !== "organization" && who.kind !== "anonymous") {
        const w = rowName.split(/\s+/);
        const seen = new Set();
        for (const o of [...(nearIndex.first.get(nearWord(w[0])) || []), ...(nearIndex.last.get(nearWord(w[w.length - 1])) || [])]) {
          if (seen.has(o) || o.firstTable === t.key || o.kind === "organization") continue;
          seen.add(o);
          if (email && o.email) continue;   // another email is somebody else, and the same one has been settled above
          if (extId && o.externalId && o.externalId.toLowerCase() !== extId.toLowerCase()) continue;
          const nd = nearDuplicate(o.rawName, rowName);
          if (!nd) continue;
          const key = `${o.rawName.toLowerCase()}|${rowName.toLowerCase()}`;
          const said = nearAns[key];
          nearAsked = true;
          if (!nearDupes.some(x => x.key === key)) {
            nearDupes.push({ key, a: o.rawName, aSheet: o.firstSheet, aLine: o.firstLine, b: rowName, bSheet: t.sheet, bLine: b.line, why: nd.why, sentence: nd.sentence,
                             answer: said === "different" ? "different" : "same", chosen: said === "same" || said === "different",
                             text: `Is ${rowName} on the ${t.sheet} the same as ${o.rawName} on the ${o.firstSheet}?` });
          }
          if (said !== "different") { pkey = o.key; linkedBy = "near"; }
          break;
        }
      }
      if (!pkey) pkey = extId ? "id:" + extId.toLowerCase() : email ? byEmail.newKey(email, nameKey) : nameKey;
      // a linked row keeps the person's own name, whatever the clipboard said
      if (linkedBy === "near") { const p0 = people.get(pkey); who = { kind: p0.kind, name: p0.name, household: p0.household, people: p0.people }; }
      if (linkedBy === "id") { const p0 = people.get(pkey); who = { kind: p0.kind, name: p0.name, household: p0.household, people: p0.people }; }
      const phoneRaw = s(get(b, "phone"));
      const phonePlaceholder = phoneRaw && placeholder.phone.has(phoneKey(phoneRaw));
      const stateV = s(get(b, "state"));
      const fresh = { key: pkey, name: who.name, kind: who.kind, household: who.household || null, people: who.people,
                      email: email || null, phone: phonePlaceholder ? null : (phoneRaw || null), address: s(get(b, "address")) || null,
                      address2: s(get(b, "address2")) || null, city: s(get(b, "city")) || null, state: stateV || null,
                      zip: fixZip(s(get(b, "zip")), stateV) || null, country: s(get(b, "country")) || null, externalId: extId || null, lines: [],
                      roles: new Set(), attendance: null, comms: {}, kept: {}, flags: [],
                      personNotes: [], rawName: rowName, named, written, firstTable: t.key, firstSheet: t.sheet, firstLine: b.line, ...(lone ? { emailNamed: true, ids: [], ...(another ? { idOf: [...namedById(extId.toLowerCase())] } : {}) } : {}) };
      if (oneColumnAddress && fresh.address) {
        const sp = splitAddress(fresh.address);
        if (sp.split) {
          fresh.addressFrom = fresh.address;
          Object.assign(fresh, { address: sp.address, address2: sp.address2, city: sp.city, state: sp.state, zip: sp.zip });
        } else if (sp.check) { fresh.addressCheck = fresh.address; fresh.flags.push(`Check this address: "${fresh.address}" could not be split into street, city, state and ZIP for sure, so it is kept whole`); }
      }
      // IMPORT-5 (7d): a note that says the phone or the address is bad flags that field (the note itself is kept as before)
      for (const c of noteCols) {
        const v = s(cellOf(t, b, c)); if (!v) continue;
        const nf = contactNoteFlags(v);
        const src = { header: c.header, value: v, sheet: t.sheet, line: b.line };
        if (nf.phoneBad && fresh.phone && !fresh.phoneBad) fresh.phoneBad = src;
        if (nf.addressBad && fresh.address && !fresh.addressBad) fresh.addressBad = src;
      }
      const zipRaw = s(get(b, "zip"));
      if (zipRaw && fresh.zip && fresh.zip.replace(/\D/g, "").length > zipRaw.replace(/\D/g, "").length) fresh.flags.push(`ZIP ${zipRaw} read as ${fresh.zip} (the leading zero was lost)`);
      if (phonePlaceholder) fresh.flags.push(`the phone ${phoneRaw} is on ${contactNames.phone.get(phoneKey(phoneRaw)).size} different people in this file, so it was not copied`);
      if (s(get(b, "email")) && !email) fresh.flags.push(`the email ${s(get(b, "email"))} is on several different people in this file, so it was not copied`);
      // ── layers 2, 4, 5 on this row: roles, engagement, communication, kept
      const absorbRow = (person, tt, bb) => {
        const yes = r => { const c = role(r); return c ? truthy(cellOf(tt, bb, c)) : null; };
        if (tt.isVolunteer) person.roles.add("volunteer");
        if (yes("volunteer")) person.roles.add("volunteer");
        if (yes("board")) person.roles.add("board");
        if (yes("staff")) person.roles.add("staff");
        if (t.cols.some(c => ENGAGE_ROLES.has(c.role))) {
          const at = person.attendance || (person.attendance = { invited: false, rsvp: null, attended: false, table: null, party: null, logistics: [] });
          const inv = yes("invited"), rs = yes("rsvp"), att = yes("attended");
          if (inv) at.invited = true;
          // FIX-60: a "No" reply on a row the file itself marks not invited is no
          // decline (nobody asked her): a giver who was never on the guest list
          // stays off the event's list, never "Declined" or "Invited"
          if (rs === true) at.rsvp = true; else if (rs === false && at.rsvp == null && !(inv === false && !at.invited)) at.rsvp = false;
          if (att) at.attended = true;
          const tb = s(get(bb, "table")); if (tb && !at.table) at.table = /^\d+$/.test(tb) ? `Table ${tb}` : tb;
          const ps = s(get(bb, "partySize")); if (ps && /^\d{1,2}$/.test(ps) && !at.party) at.party = +ps;
          for (const c of tt.cols.filter(c => c.role === "logistics")) { const v = s(cellOf(tt, bb, c)); if (v) { const line = `${c.header}: ${v}`; if (!at.logistics.includes(line)) at.logistics.push(line); } }
          // anyone on a guest list was invited, even when no column says so;
          // FIX-59: a guest-list row with no reply and no mark is on the list too
          if (!roleOf(tt, "invited") && (at.rsvp != null || at.attended || (tt.kind === "people" && (roleOf(tt, "rsvp") || roleOf(tt, "attended"))))) at.invited = true;
          if (at.attended || at.rsvp) person.roles.add("guest");
        }
        readMarks(person, tt, bb, d => keepDeath(person, named, d));
        for (const c of tt.cols.filter(c => c.role === "keep")) {
          const v = s(cellOf(tt, bb, c)); if (!v) continue;
          const k = c.keepAs || c.header || `Column ${c.index + 1}`;
          if (!keptHeaders.has(k)) keptHeaders.set(k, { header: k, sheet: tt.sheet, count: 0 });
          const prev = person.kept[k];
          if (prev == null) { person.kept[k] = v; keptHeaders.get(k).count++; }
          else if (!String(prev).split("; ").includes(v)) person.kept[k] = `${prev}; ${v}`;
        }
      };
      const ensure = () => {
        if (!people.has(pkey)) {
          people.set(pkey, fresh);
          if (multiList && !lone) { const w = rowName.split(/\s+/); nearAdd(nearIndex.first, nearWord(w[0]), fresh); nearAdd(nearIndex.last, nearWord(w[w.length - 1]), fresh); }
          if (!linkedBy && !nearAsked && !lone) {
            // a near miss: the same last name, a first name one or two letters off, nothing to confirm it
            const last = (who.name || "").split(/\s+/).pop().toLowerCase(), first = (who.name || "").split(/\s+/)[0].toLowerCase();
            for (const o of (who.kind === "person" && byLastName.get(last)) || []) {
              if (o === fresh || o.kind !== "person" || (email && o.email === email)) continue;
              const ol = o.name.split(/\s+/).pop().toLowerCase(), of = o.name.split(/\s+/)[0].toLowerCase();
              if (ol === last && of !== first && editDistance(of, first) <= 2 && Math.min(of.length, first.length) >= 4) {
                nearMisses.push({ a: o.name, b: who.name, line: b.line, sheet: t.sheet, reason: "the same last name and a first name a letter or two apart, with no email or ID to confirm it, so they are kept as two people" });
                break;
              }
            }
          }
          if (fresh.kind === "person" && !lone) nearAdd(byLastName, String(fresh.name || "").split(/\s+/).pop().toLowerCase(), fresh);
        }
        const person = people.get(pkey);
        // IMPORT-5 (7c): a row read into someone already on this list of people is accounted for, never silently gone
        if (person !== fresh && t.kind === "people") merged.push({ sheet: t.sheet, line: b.line, name: who.name, into: person.name, intoLine: person.lines[0], by: linkedBy || "name", ...(t.monthly ? { monthly: true } : {}) });
        // the address is one block: it comes from one row, never a street from one and a city from another
        if (!person.address && fresh.address) for (const f of ["address", "address2", "city", "state", "zip", "country", "addressFrom", "addressCheck", "addressBad"]) person[f] = fresh[f];
        for (const f of ["email", "phone", "address", "address2", "city", "state", "zip", "country", "externalId"]) if (!person[f] && fresh[f]) person[f] = fresh[f];
        // a bad-number note is about the number on its own row
        if (fresh.phoneBad && person.phone && phoneKey(person.phone) === phoneKey(fresh.phone) && !person.phoneBad) person.phoneBad = fresh.phoneBad;
        if (fresh.addressBad && person.address === fresh.address && !person.addressBad) person.addressBad = fresh.addressBad;
        for (const fl of fresh.flags) if (!person.flags.includes(fl)) person.flags.push(fl);
        personFields(person, r => s(get(b, r)));   // IMPORT-8: tags, About them, a partner, a household
        // PEOPLE-1: a column headed Partner (not Spouse) links the pair as partners.
        if (person.spouseName && !person.spouseWord) { const h = String((role("spouse") || {}).header || ""); person.spouseWord = /partner/i.test(h) && !/spouse/i.test(h) ? "partner" : "spouse"; }
        person.lines.push(`${t.sheet}:${b.line}`);
        if (lone) {   // FIX-212: known by nothing until a row names them, so a later row with a name starts its own person
          if (extId && !person.ids.includes(extId)) person.ids.push(extId);
          absorbRow(person, t, b);
          return person;
        }
        // an ID that came with an email and no name is theirs only if nobody else in Steward has it (namelessRows.js, lentIds)
        if (noName && extId && !byId.has(extId.toLowerCase())) (person.lentIds = person.lentIds || []).push(extId);
        if (person.externalId) byId.set(person.externalId.toLowerCase(), pkey);
        // IMPORT-12: a person exported twice under two IDs keeps both, so the second ID's gifts still find them
        if (extId && !byId.has(extId.toLowerCase())) { byId.set(extId.toLowerCase(), pkey); (person.otherIds = person.otherIds || []).push(extId); }
        if (person.email) byEmail.add(person.email, pkey, written);
        if (email && written.name) book.at(email, person);
        if (there && there.ask) byEmail.asked(there.ask);
        if (!byName.has(nameKey)) byName.set(nameKey, pkey);
        absorbRow(person, t, b);
        if (person.spouseNote && !person.spouseNoted) { person.spouseNoted = true; person.personNotes.push({ text: `Spouse or partner: ${person.spouseNote}`, sheet: t.sheet, line: b.line }); }   // FIX-316
        if (rowNotes.length) person.personNotes.push({ text: rowNotes.join("; "), sheet: t.sheet, line: b.line });
        lastPerson = person;
        return person;
      };
      // FIX-292: a monthly row with only a name two people have marks neither, and touches neither
      if (t.monthly && linkedBy === "name" && !extId && !email) {
        if (!t.monthly.names) { t.monthly.names = new Map(); for (const p of people.values()) { const k = nameKeyOf(p); t.monthly.names.set(k, (t.monthly.names.get(k) || 0) + 1); } }
        const same = t.monthly.names.get(nameKey) || 0;
        if (same > 1) { const why = `${same} people in this file have this name`; monthly.nobody(t, b, who.name, why); aside.push({ sheet: t.sheet, line: b.line, who: who.name, reason: `${why}, so nobody was marked as a monthly giver`, cells: filled.slice(0, 6), cents: null }); continue; }
      }
      if (t.kind === "people" || emailNoGift) { const p = ensure(); if (t.monthly) monthly.note(t, b, p); continue; }

      // ── layer 3: money
      const amtRaw = get(b, "amount");
      let amt = moneyOf(amtRaw);
      // MONEY-2 item 5 (fleet): "a $0 Amount row with pledge_total 1200 is set aside and pledge_total is ignored."
      // When Amount is $0 or blank and the row states a pledge total above $0, the total is the pledge.
      const totalOnRow = role("pledgeTotal") ? moneyOf(get(b, "pledgeTotal")) : null;
      const fromTotal = (amt === 0 || (amt == null && isBlank(amtRaw))) && totalOnRow != null && totalOnRow > 0;
      if (fromTotal) amt = totalOnRow;
      tidier.note(t.sheet, b.line, amtRaw, amt);
      // MIGRATE-1: what this row said beside its amount, kept for the row's ledger line even when the row is set aside
      rowFacts.set(`${t.sheet}:${b.line}`, { date: dateCol && !isBlank(dateCell(b)) ? days.read(dateOf(dateCell(b), { ...dctx, year: answers.year || null }) || null, dateCell(b), dateCol, b).day : null,
        fund: s(get(b, "fund")) || null, campaign: s(get(b, "campaign")) || null, oldId: s(get(b, "externalId")) || null, personKey: pkey });
      for (const m of moneyCols) { const v = moneyOf(cellOf(t, b, m)); if (v != null) { tableSums[m.index] += cents(v); sinceSubtotal[m.index] += cents(v); } }
      if (amt == null) { aside.push({ sheet: t.sheet, line: b.line, who: who.name, reason: isBlank(amtRaw) ? "no amount on this row" : `the amount "${s(amtRaw)}" is not a number` }); continue; }
      if (amt === 0) { aside.push({ sheet: t.sheet, line: b.line, who: who.name, reason: "the amount is $0", cents: 0 }); continue; }
      // HARDEN-1: money paid out is not a refund. IMPORT-12: in a known system's export a negative row is a refund, netted later
      const isRefund = amt < 0 && !PAID_OUT_RE.test(s(get(b, "note")) || s(get(b, "type")));   // IMPORT-13: on every sheet, matched to its gift or set aside
      if (amt < 0 && !isRefund) {
        const said = s(get(b, "note")) || s(get(b, "type"));
        aside.push({ sheet: t.sheet, line: b.line, who: who.name, cents: cents(amt), reason: PAID_OUT_RE.test(said) ? `money paid out (${fmt$(cents(amt))}, "${said.slice(0, 60)}"), an expense, not a gift` : `a refund or reversal (${fmt$(cents(amt))}), not a gift` });
        continue;
      }
      const statusCol = role("status");
      const statusWord = s(get(b, "status")).toLowerCase();
      // a known export's own codes (DonorPerfect's G and P) read as the words they stand for
      let status = statusCol && statusCol.values && statusCol.values[statusWord] ? statusCol.values[statusWord] : statusWord;
      const type = s(get(b, "type"));
      if (!isRefund && type && TYPE_ASIDE.test(type) && !TYPE_GIFT.test(type)) { aside.push({ sheet: t.sheet, line: b.line, who: who.name, reason: `a ${type.toLowerCase()}, not a gift`, cents: cents(amt) }); continue; }
      const anon = anonymousCells(t.cols.filter(x => x.role === "anonymous").map(c => ({ header: c.header, value: cellOf(t, b, c) })));   // FIX-257
      const creditRow = () => { ensure(); rowCredits.push(softCreditRow({ t, b, pkey, who, cents: cents(amt), get: r => s(get(b, r)), normalizeDate: dayIn(b, dateCol), says: [...anon.said, ...anon.unclear] })); };
      // IMPORT-12, TYPES-1: a soft-credit row (Status, Type or Method, however spelled) is recognition, never money
      // FIX-76 item 4: and a row the file itself calls a credit: "Credit Type: Soft", or an amount headed "Soft Credit Amount"
      if (status === SOFT_CREDIT_STATUS || saysSoftCredit(status) || saysSoftCredit(type) || saysSoftCredit(get(b, "method")) || kindCells(t).some(c => creditCell(c, cellOf(t, b, c))) || softByHeader(role, type)
        || (!isRefund && !(t.shape && t.shape.creditRole) && creditsOnlyItself({ get: r => get(b, r), has: r => !!role(r), who: who.name, ids: [s(get(b, "externalId"))] }) && ++ownCreditRows)) { if (lone && answers.emailOnly !== "name") { aside.push({ sheet: t.sheet, line: b.line, who: email, cents: cents(amt), reason: GR.EMAIL_ONLY_REASON(email), emailOnly: email }); continue; } creditRow(); continue; }
      // FIX-268: "Matching Gift" on a person's own row is the company's money or the person's credit for it: only she knows
      const said = isRefund || b.match || (t.shape && t.shape.creditRole) ? null : [[status, s(get(b, "status"))], [type, type], [s(get(b, "method")), s(get(b, "method"))], ...kindCells(t).map(c => [s(cellOf(t, b, c)), s(cellOf(t, b, c))])];
      const mr = said && matchRow.read({ words: said.map(x => x[0]), raw: said.map(x => x[1]), onOrg: who.kind === "organization", row: { sheet: t.sheet, line: b.line, who: who.name, cents: cents(amt), date: dateCol ? days.read(dateOf(dateCell(b), { ...dctx, year: answers.year || null }) || null, dateCell(b), dateCol, b).day || null : null } });
      if (mr && mr.aside) { aside.push({ sheet: t.sheet, line: b.line, who: who.name, cents: cents(amt), reason: mr.aside }); continue; }
      if (mr && mr.wait) { aside.push({ sheet: t.sheet, line: b.line, who: who.name, cents: cents(amt), reason: mr.wait, asks: true }); if (!lone) ensure(); continue; }   // counted as waiting, never as a person with no gift
      if (mr === "credit" && lone && answers.emailOnly !== "name") { aside.push({ sheet: t.sheet, line: b.line, who: email, cents: cents(amt), reason: GR.EMAIL_ONLY_REASON(email), emailOnly: email }); continue; }
      if (mr === "credit") { creditRow(); continue; }
      // FIX-112: part of it given back is the gift with a refund on it, when the file says how much
      const mb = isRefund ? {} : moneyBack({ get: r => get(b, r), has: r => !!role(r), status, cents: cents(amt), centsOf: v => { const m = moneyOf(v); return m == null ? null : cents(m); } });
      if (mb.partly) status = "paid";
      if (mb.aside && !(STATUS_ASIDE.has(status) && !/^partial/.test(status))) { aside.push({ sheet: t.sheet, line: b.line, who: who.name, reason: mb.aside, cents: cents(amt) }); continue; }
      if (!isRefund && status && STATUS_ASIDE.has(status)) { aside.push({ sheet: t.sheet, line: b.line, who: who.name, reason: `marked "${s(get(b, "status"))}" in your file`, cents: cents(amt), ...(status === "split main" ? { splitTotal: true } : {}) }); continue; }
      const rk = isRefund ? { mark: {} } : rowCk.check({ t, b, cents: cents(amt), rowKey: `${t.sheet}:${b.line}`, hasId: !!(s(get(b, "giftId")) || s(get(b, "externalId"))) });   // IMPORT-11, IMPORT-13
      if (rk.aside) { aside.push({ sheet: t.sheet, line: b.line, who: who.name, cents: cents(amt), ...rk.aside }); continue; }
      const ownId = role("giftId") && GR.isGiftIdHeader(role("giftId").header) ? get(b, "giftId") : null;   // a check number is not the gift
      const rep = !isRefund && idOnce.check({ giftId: ownId, key: giftIdOf(t.shape, s(ownId), who.name).externalId, sheet: t.sheet, line: b.line, cents: cents(amt), date: s(dateCell(b)), who: pkey, email, fund: s(get(b, "fund")) });   // IMPORT-13: a gift ID is one gift
      if (rep && !rep.split) { aside.push({ sheet: t.sheet, line: b.line, who: who.name, cents: cents(amt), ...rep }); continue; }
      let unreadable = null;
      // when: a gift with a person and an amount always lands. No date, or a
      // date Steward cannot place in a day, is a gift with no date, flagged.
      let date = null, dateNote = null, when = {};
      if (dateCol) {
        const raw = dateCell(b);
        if (!isBlank(raw)) {
          const t0 = s(raw);
          if (FISCAL_RE.test(t0)) dateNote = `Date in your file: ${t0}`;
          else {
            when = days.read(dateOf(raw, { ...dctx, year: answers.year || null }), raw, dateCol, b);
            date = when.day;
            if (date && MONTH_YEAR_RE.test(t0)) dateNote = `Date in your file: ${t0}`;
            if (!date) {   // IMPORT-13: an unreadable date is set aside unless she says import them undated
              if (answers.unreadableDates !== "undated") { aside.push({ sheet: t.sheet, line: b.line, who: who.name, cents: cents(amt), reason: GR.unreadableDateReason(t0), unreadableDate: t0 }); continue; }
              dateNote = `Date in your file: ${t0}`; unreadable = t0;
            }
          }
          // TRUTH-6 (W-1109-Finance-15): a gift dated after today comes in as a
          // scheduled gift (shared/numbers/scheduled.js), never set aside, so the file foots.
        }
      }
      if (!date && dateAnswer) date = dateAnswer;
      let datedBy = date ? (dateCol && !isBlank(dateCell(b)) ? "file" : "you") : null;
      if (!date && answers.useEventDate && eventDateAnswer) { date = eventDateAnswer; datedBy = "event"; }
      // paid or promised
      const rowKey = `${t.sheet}:${b.line}`;
      const pledgeList = !!t.pledgeSheet || /\bpledge/i.test(hnorm(t.header[(role("amount") || {}).index] || ""));
      let paid = !pledgeList, paidSource = pledgeList ? "file" : "default";
      const paidCol = role("paid");
      const methodRaw = s(get(b, "method"));
      if (/^pledge$/i.test(methodRaw)) { paid = false; paidSource = "file"; }
      // IMPORT-14: a Type, Gift type or Kind that says pledge, commitment or promise is a pledge, not cash
      const typePledge = !pledgeList && !t.shape && typeSaysPledge(type);   // a known system's export keeps its own pledge rules (IMPORT-12)
      if (typePledge) { paid = false; paidSource = "file"; }
      if (fromTotal) { paid = false; paidSource = "file"; }   // MONEY-2 item 5: a pledge total on a $0 row is a promise
      if (paidCol && !fromTotal) {
        const yn = yesNo(get(b, "paid"));
        if (yn === true) { paid = true; paidSource = "file"; }
        else if (yn === false) { paid = false; paidSource = "file"; }
        else {
          const a = answers.rows && answers.rows[rowKey];
          if (a === "gift") { paid = true; paidSource = "you"; }
          else if (a === "pledge") { paid = false; paidSource = "you"; }
          else if (a === "skip") { aside.push({ sheet: t.sheet, line: b.line, who: who.name, reason: "you left it out", cents: cents(amt) }); continue; }
          else {
            questions.push({ id: `row:${rowKey}`, kind: "row", key: rowKey, line: b.line, sheet: t.sheet, who: who.name, cents: cents(amt),
                             text: `Row ${b.line}: ${who.name}, ${fmt$(cents(amt))}. "${t.header[paidCol.index]}" is blank. Was it paid?`,
                             options: [{ key: "gift", label: "Paid, a gift" }, { key: "pledge", label: "Not yet, a pledge" }, { key: "skip", label: "Leave it out" }] });
            if (!lone) ensure();
            continue;
          }
        }
      } else if (status && !fromTotal) {
        if (STATUS_PLEDGE.has(status)) { paid = false; paidSource = "file"; }
        else if (STATUS_PAID.has(status)) { paid = true; paidSource = "file"; }
        else if (yesNo(status) === false) { paid = false; paidSource = "file"; }
        else if (yesNo(status) !== true) {
          const a = answers.rows && answers.rows[rowKey];
          if (a === "gift") paid = true; else if (a === "pledge") paid = false;
          else if (a === "skip") { aside.push({ sheet: t.sheet, line: b.line, who: who.name, reason: "you left it out", cents: cents(amt) }); continue; }
          else {
            questions.push({ id: `row:${rowKey}`, kind: "row", key: rowKey, line: b.line, sheet: t.sheet, who: who.name, cents: cents(amt),
                             text: `Row ${b.line}: ${who.name}, ${fmt$(cents(amt))}, status "${s(get(b, "status"))}". Was it paid?`,
                             options: [{ key: "gift", label: "Paid, a gift" }, { key: "pledge", label: "Not yet, a pledge" }, { key: "skip", label: "Leave it out" }] });
            if (!lone) ensure();
            continue;
          }
        }
      }
      // FIX-210: a promise keeps the day the file writes. Only money that moved has a moment to find the day of.
      const asWritten = when.fileDay || date;
      if (paid || isRefund) days.count(when); else { date = asWritten; rowFacts.get(rowKey).date = date; }
      const methodCol = role("method");
      const inKind = /^(in[- ]?kind|ik)\b/i.test(s(amtRaw));
      const m = inKind ? { method: "In-kind", original: s(amtRaw), known: true }
        : methodCol ? methodOf(methodRaw) : (type && METHOD_MAP.some(([re]) => re.test(type)) ? methodOf(type) : { method: null, original: "", known: false });
      const freq = frequencyOf(get(b, "frequency"));
      const totalCol = role("pledgeTotal");
      const multiTotal = totalCol ? moneyOf(get(b, "pledgeTotal")) : null;
      const noteParts = [];
      if (fromTotal) noteParts.push(`Amount in your file: ${isBlank(amtRaw) ? "blank" : s(amtRaw)}. The pledge total, ${fmt$(cents(totalOnRow))}, is the pledge`);   // MONEY-2 item 5
      if (s(get(b, "note"))) noteParts.push(s(get(b, "note")));
      for (const c of t.cols.filter(x => x.role === "giftNote")) { const v = s(cellOf(t, b, c)); if (v) noteParts.push(`${c.header || `Column ${c.index + 1}`}: ${v}`); }
      noteParts.push(...anon.unclear);
      const catCell = s(get(b, "category"));
      const catCampaign = catCell && EVENT_APPEAL_WORDS.test(catCell) ? catCell : null;
      if (catCell && !catCampaign) noteParts.push(`${role("category").header || "Category"}: ${catCell}`);
      // IMPORT-15: goods or stock, said in a column other than the method's, is kept on the gift, or the saved gift looks like money
      for (const c of [role("type"), ...kindCells(t)]) { const v = c && c !== methodCol && s(cellOf(t, b, c)); if (v && GOODS_CELL.test(v) && !noteParts.some(n => n.startsWith(`${c.header}: `))) noteParts.push(`${c.header}: ${v}`); }
      if (methodCol && !m.known && m.original && !/^pledge$/i.test(m.original)) noteParts.push(`Method in your file: ${m.original}`);
      if (methodCol && !m.original && !inKind) noteParts.push("Method in your file: blank");
      if (methodCol && m.known && /pledge|dist|stock|transfer/i.test(m.original) && m.original.toLowerCase() !== m.method.toLowerCase()) noteParts.push(`Method in your file: ${m.original}`);
      if (freq.kind === "unknown" && freq.original) noteParts.push(`Frequency in your file: ${freq.original}`);
      // HARDEN-1: a monthly word ("Reccuring") is kept on the gift as written; no plan is made from it
      if (freq.kind === "monthly" && freq.original) noteParts.push(`Frequency in your file: ${freq.original}`);
      if (dateNote) noteParts.push(dateNote);
      // FIX-91: the due date the file gave, and the day it was promised, which stays on the note
      const dueRaw = dueCol ? get(b, "dueDate") : null, pledgedRaw = pledgedCol ? get(b, "pledgedOn") : null;
      const dueRead = isBlank(dueRaw) || FISCAL_RE.test(s(dueRaw)) ? null : dateOf(dueRaw, { serials: true, dayFirst: dueGuess.dayFirst, today: T, year: answers.year || null }) || null;
      if (!isBlank(pledgedRaw) && !dateNote && (!paid || dateCol !== pledgedCol)) { const on = dateCol === pledgedCol ? date : dateOf(pledgedRaw, { serials: true, today: T, year: answers.year || null }); noteParts.push(on ? `Promised ${longIso(on)}` : `Pledge date in your file: ${s(pledgedRaw)}`); }
      if (!isBlank(dueRaw) && dateCol !== dueCol && (paid || !dueRead)) noteParts.push(`Due date in your file: ${s(dueRaw)}`);
      { const cw = currencyWord(amtRaw); if (cw && !t.cols.some(x => x.role === "giftNote" && CURRENCY_HEADER_RE.test(hnorm(x.header)))) noteParts.push(`Currency in your file: ${cw}`); }   // IMPORT-14
      // a stable key for this row, so a second import adds nothing
      const sig = [hnorm(t.header.join("|")), who.name.toLowerCase(), email, cents(amt), methodRaw.toLowerCase(), freq.original.toLowerCase(),
                   s(get(b, "paid")).toLowerCase(), keyDateCol ? s(cellOf(t, b, keyDateCol)) : "", s(get(b, "giftId")), extId.toLowerCase(),
                   ...(role("item") ? [s(get(b, "item")).toLowerCase()] : [])].join("|");
      const n = (occ.get(sig) || 0) + 1; occ.set(sig, n);
      const rowId = hash(sig + "#" + n);
      const giftFlags = [];
      if (!date) giftFlags.push("no_date");
      if (methodCol && (!m.known || !m.original) && !inKind && !/^pledge$/i.test(m.original)) giftFlags.push("method_unknown");
      const base = { rowId, sheet: t.sheet, line: b.line, ...(said && said.some(x => kindOfWords(x[0]).matching) ? { companyMatch: true } : {}), ...(said && said.some(x => kindOfWords(x[0]).kind === "in_kind") ? { inKind: true } : {}), ...(onlyEmail ? { onlyEmail, ...(extId ? { oldId: extId } : {}), said: customerWords(t, cellOf, b) || null } : {}), personKey: pkey, who: who.name, cents: cents(amt), date, ...writtenDay({ date, fileDay: when.fileDay }), datedBy, undated: !date,
                     method: m.method || (methodCol ? "Other" : null), methodOriginal: m.original || null,
                     fund: s(get(b, "fund")) || null, campaign: s(get(b, "campaign")) || catCampaign, ...giftIdOf(t.shape, rep && rep.split ? "" : s(ownId), who.name), ...(t.payCol >= 0 && s(b.cells[t.payCol]) ? { paymentId: s(b.cells[t.payCol]) } : {}), ...(b.part ? { part: b.part } : {}), ...(b.match ? { match: true } : {}),
                     note: noteParts.join(". ") || null, frequency: freq.kind, frequencyOriginal: freq.original || null, flags: giftFlags, ...rk.mark, ...(unreadable ? { unreadableDate: unreadable } : {}),
                     // ASKS-1: an auction purchase: the item and what it was worth
                     auction: role("item") ? auctionFactsOf({ itemRaw: get(b, "item"), fmvRaw: get(b, "fmv"), hasFmvColumn: !!role("fmv"), answers, moneyOf }) : null };
      // IMPORT-12: what the old system knew about this gift; a refund row waits for its gift
      if (takeGiftExtras({ base, isRefund, back: mb.back || 0, creditRole: t.shape && t.shape.creditRole, credit: b.credit, get: r => (r === "anonymous" ? (anon.yes ? "yes" : "") : get(b, r)), has: r => !!role(r), refundCands, columnCredits, normalizeDate: dayIn(b, role("refundDate")), headOf: r => (role(r) || {}).header })) continue;
      const person = ensure();
      if (freq.kind === "monthly" && !monthly.has(pkey) && !monthly.ruledOut(pkey)) flags.push({ personKey: pkey, who: who.name, flag: "monthly", cents: cents(amt), line: b.line, sheet: t.sheet });
      // IMPORT-5: a pledge's due dates come from the file, or from her answer
      // (the event's date, a date she chose, or "No set due date"). Never from
      // the day of the import: Steward does not make up a day.
      // FIX-91: from the due column when the sheet has one, and never from the day it was promised
      const ownDate = dueCol ? dueRead : pledgedCol && dateCol === pledgedCol ? null : datedBy === "file" || datedBy === "you" ? asWritten : null;
      const dueBy = dueCol ? "file" : datedBy;
      // FIX-58: due from the event's day (her answer, never the file's own
      // date) counts from Dec 31 of that year
      // FIX-91: a sheet that gives only the day it was promised gave no due date. The check page says so (pledgeDates.js) and
      // she can set one after; the import isn't held for it, and an answer about other pledges never dates this one.
      const promisedOnly = !!pledgedCol && !dueCol;
      const fromEvent = !ownDate && !promisedOnly && answers.pledgeDue === "event" && !!pledgeDueBase;
      const dueBase = ownDate || (promisedOnly ? null : fromEvent ? yearEnd(pledgeDueBase) : pledgeDueBase);
      if (!ownDate) noteParts.push(dueBase ? `Your file gave no ${dueCol ? "due date" : "date"}. Due dates count from ${dueBase}, ${answers.pledgeDue === "choose" ? "the date you chose" : `the end of the event's year (the event was ${pledgeDueBase})`}` : "No set due date");
      noteParts.push(...anon.said);   // FIX-257: a promise has no mark of its own, so its note says it (the gift's note is already made)
      if (freq.kind === "multiYear" && freq.years > 1) {
        const total0 = multiTotal != null && cents(multiTotal) > 0 ? cents(multiTotal) : null;
        // MONEY-2 item 5: when the total stood in for a $0 Amount, a year is the total over the years
        const yearly = fromTotal && total0 ? Math.round(total0 / freq.years) : cents(amt);
        const total = total0 != null ? total0 : yearly * freq.years;
        const installments = [];
        let remaining = total;
        for (let k = 0; k < freq.years; k++) {
          const amtK = k === freq.years - 1 ? remaining : Math.min(yearly, remaining);
          remaining -= amtK;
          installments.push({ seq: k + 1, dueDate: dueBase ? addYears(dueBase, k) : null, cents: amtK, paid: k === 0 && paid });
        }
        pledges.push({ ...base, promisedOnly, datedBy: ownDate ? dueBy : (dueBase ? answers.pledgeDue : "none"), note: noteParts.join(". ") || null, kind: "pledge", pledgeCents: total, years: freq.years, installments, firstPaid: paid,
                       paidCents: paid ? yearly : 0, openCents: total - (paid ? yearly : 0),
                       thisYearCents: yearly, dueDate: dueBase, why: `"${freq.original}": ${fmt$(total)} over ${freq.years} years, ${fmt$(yearly)} a year` + (paid ? ", the first year paid" : "") });
        person.roles.add("pledger");
        if (paid) { gifts.push({ ...base, kind: "installment", installmentOf: rowId }); person.roles.add("donor"); personGiftCents.set(pkey, (personGiftCents.get(pkey) || 0) + yearly); }
        continue;
      }
      if (!paid) {
        pledges.push({ ...base, note: noteParts.join(". ") || null, kind: "pledge", pledgeCents: cents(amt), years: 1, thisYearCents: cents(amt), paidCents: 0, openCents: cents(amt),
                       installments: [{ seq: 1, dueDate: singleDue(dueBase, !!ownDate), cents: cents(amt), paid: false }],   // MONEY-2 item 5: the file's own day
                       dueDate: singleDue(dueBase, !!ownDate), promisedOnly, datedBy: ownDate ? dueBy : (dueBase ? answers.pledgeDue : "none"), why: fromTotal ? `Amount ${isBlank(amtRaw) ? "blank" : "$0"}, pledge total ${fmt$(cents(amt))}: a promise, not yet paid` : paidSource === "you" ? "you said not yet paid" : /^pledge$/i.test(methodRaw) ? `Method "Pledge": a promise, not yet paid`
                         : typePledge && !paidCol && !(status && (STATUS_PAID.has(status) || STATUS_PLEDGE.has(status))) ? `${role("type").header || "Type"} "${type}": a promise, not yet paid`
                         : pledgeList && !paidCol ? (t.pledgeSheet ? `Sheet "${t.sheet}": a promise, not yet paid` : `"${t.header[role("amount").index]}": a promise, not yet paid`) : `"${t.header[(paidCol || role("status") || {}).index] || "Status"}" says not yet paid` });
        person.roles.add("pledger");
        continue;
      }
      gifts.push({ ...base, kind: "gift", ...(!t.shape && typeSaysPayment(type) ? { typePayment: true } : {}) });   // IMPORT-14: a payment finds its pledge
      person.roles.add("donor");
      personGiftCents.set(pkey, (personGiftCents.get(pkey) || 0) + cents(amt));
    }
    tag(null);
    if (dg && timezone && dateCol === role("date")) dg.guess.sentence = [dg.guess.sentence, momentSentence({ days, dateCol, timezone, rows: dataRows(t), t, cellOf })].filter(Boolean).join(" ") || null;   // FIX-210
  }
  if (holdNameless) joinNobody({ people, byId, byEmail, sharedInFile, lists: [gifts, pledges, refundCands, flags, rowFacts.values()], personGiftCents });   // FIX-212
  // IMPORT-12: a refund nets against its gift; soft credits find their gift and person; payments their pledge
  // IMPORT-14: a soft-credit name nobody in the file carries is a person of their own (matched or created), never text
  // FIX-112: a grant recommended by a couple is on both, as one household (the import's couple rule)
  const joint = (name, c) => { const w = c.role === "recommender" ? readName({ full: name }) : null; return w && w.household ? { name: w.name, kind: w.kind, household: w.household, people: w.people } : { name, kind: isOrgName(name) ? "organization" : "person", household: null, people: [] }; };
  // FIX-152: at an email somebody in the file has, the credit is for the person it names
  const creditedAt = (email, name, c) => { const f = byEmail.find(email, { name, sheet: c.sheet, line: c.line }); if (f.ask) byEmail.asked(f.ask); return f.key || null; };
  softCreditPeople(columnCredits, people, (name, c, email) => { const p = { key: email ? byEmail.newKey(email, "person:" + name.toLowerCase()) : `soft:${name.toLowerCase()}`, ...joint(name, c),
    email, phone: null, address: null, address2: null, city: null, state: null, zip: null, country: null, externalId: null, lines: [`${c.sheet}:${c.line}`],
    roles: new Set(), attendance: null, comms: {}, kept: {}, flags: [], personNotes: [], rawName: name, firstTable: null, firstSheet: c.sheet, firstLine: c.line, softCredited: true }; if (email) byEmail.add(email, p.key, { name, sheet: c.sheet, line: c.line }); return p; }, creditedAt);
  const { refunds, soft } = settleGiftExtras({ refundCands, columnCredits, rowCredits, gifts, pledges, people: [...people.values()], aside, fmt$ });
  linkTypePayments(gifts, pledges);   // IMPORT-14: "Payment" rows pay the person's pledge in this file
  // "Gave at dinner" beside a gift sheet: skipped only when it foots, person by
  // person, against the gifts this file gives them; otherwise kept, never lost.
  // "Gave at dinner", Lifetime, Last gift beside a gift sheet: checked person by
  // person against the gifts this file gives them (shared/sheetReadLines.js)
  const totalOfChecks = amountChecks({ usable, people, gifts, giftTables, personGiftCents, keptHeaders, cellOf, dataRows, moneyOf, cents });
  const peopleSheetGifts = peopleSheetGiftsOf(tables, giftTables);   // IMPORT-8: a people-only file says so

  // ── the event: named by a title row, the file name, or her answer.
  // IMPORT-5 · DATES ARE ASKED, NEVER INVENTED. When the file names an event
  // (a guest list, a title row, or a file name with an event word) and holds
  // no dates, the event's date is a question that blocks: without it, every
  // gift would land "No date" and every pledge be due from a made-up day.
  const undatedCount = gifts.filter(g => !g.date && !g.unreadableDate).length;   // IMPORT-13: blank dates; unreadable ones are their own question
  // IMPORT-8 · A FILE NAME NEVER BECOMES AN EVENT. "Spring Gala Donors.xlsx"
  // with undated gifts asked "What was this event called?" and offered to date
  // them by the file. An event comes from the file's contents (who was invited
  // or came, a title row naming it) or her answer; the file's name may only
  // fill in the name of an event those contents already show.
  const titleEventName = eventNameFromTitles(tables);
  const suggestedEventName = titleEventName || (hasEngagement ? eventNameFromFile(fileName) : null);
  const evName = s(answers.eventName) || suggestedEventName || "";
  const fileHasDates = usable.some(t => t.cols.some(c => ["date", "pledgedOn", "dueDate"].includes(c.role)));
  // a title row or a file name names the event only for a file with no dates:
  // a dated gift export called "Gala gifts" is gifts, not an event to create.
  // NUMBERS-5: a file name alone never makes an event ("walk-people.csv" was an
  // event called Walk People); it speaks only beside money with no dates (the dinner's).
  const eventNamed = !answers.notEvent && (hasEngagement || !!(answers.linkEvent && answers.eventName)
    || (!fileHasDates && !!titleEventName));
  const eventWanted = eventNamed || (answers.linkEvent && answers.eventName);
  // the gifts that would take the event's date: no date of their own
  const eventGiftCount = gifts.filter(g => !g.date || g.datedBy === "event").length;
  const undatedPledges = pledges.filter(p => p.datedBy !== "file" && p.datedBy !== "you" && !p.promisedOnly);
  const rowsInFile = usable.reduce((a, t) => a + (t.readCount != null ? t.readCount : dataRows(t).length), 0);
  const eventNeedsDate = eventNamed && !eventDateAnswer && (eventGiftCount + undatedPledges.length > 0 || (hasEngagement && !fileHasDates));
  const peopleWithAttendance = [...people.values()].filter(p => p.attendance && (p.attendance.invited || p.attendance.attended || p.attendance.rsvp != null)).length;
  if (eventNamed) {
    // SWEEP-2: "the Dinner", "the Spring Gala", but "Finding Joy", never "the Finding Joy"
    const named = !evName ? "this event" : new RegExp(EVENT_WORD_RE.source + "\\s*$", "i").test(evName) ? `the ${evName}` : evName;
    questions.push({ id: "event", kind: "event", optional: !!evName && !eventNeedsDate, required: eventNeedsDate,
                     text: eventNeedsDate ? `When was ${named}?` : "What was this event called, and when?",
                     holds: fileHasDates ? null : `${rowsInFile.toLocaleString("en-US")} ${rowsInFile === 1 ? "row" : "rows"}, no dates`,
                     hint: eventNeedsDate ? `Your file names ${named} but gives no date, so Steward asks rather than make one up. Import waits for it.`
                       : hasEngagement && peopleWithAttendance > 0 ? "Steward found who was invited and who came."
                       : `Your file names ${named}.`,
                     canSayNotEvent: !hasEngagement,
                     suggestedEventName: evName || null, suggestedDate: eventDateAnswer || answers.suggestedDate || null });
  }
  if (eventNamed && eventDateAnswer && eventGiftCount && typeof answers.useEventDate !== "boolean") {
    questions.push({ id: "eventGifts", kind: "useEventDate", count: eventGiftCount, eventName: evName || null, eventDate: eventDateAnswer,
                     text: `Use ${evName ? (new RegExp(EVENT_WORD_RE.source + "\\s*$", "i").test(evName) ? `the ${evName}` : evName) + "'s" : "the event's"} date for ${eventGiftCount === 1 ? "this gift" : `these ${eventGiftCount.toLocaleString("en-US")} gifts`}?`,
                     hint: "Yes dates them on the event's day. No leaves them No date: they count in Lifetime and the event's total, not in This year, a goal or retention.",
                     options: [{ key: "yes", label: "Yes" }, { key: "no", label: "No, leave them No date" }] });
  }
  // pledges: each needs a due date or an explicit "No set due date", asked once
  const pledgeDueAnswered = answers.pledgeDue === "none" || (answers.pledgeDue === "event" && !!eventDateAnswer) || (answers.pledgeDue === "choose" && !!pledgeDueDate);
  if (undatedPledges.length && !pledgeDueAnswered) {
    const multi = undatedPledges.filter(p => p.years > 1).length;
    questions.push({ id: "pledgeDue", kind: "pledgeDue", count: undatedPledges.length, multiYear: multi,
                     text: undatedPledges.length === 1 ? "When is this pledge due?" : `When are these ${undatedPledges.length.toLocaleString("en-US")} pledges due?`,
                     hint: (eventDateAnswer ? `Same as the event date: the first installment is due ${longIso(yearEnd(eventDateAnswer))}, the end of the event's year` : undatedPledges.length < pledges.length && pledges.some(p => p.datedBy === "file") ? `Your file gives a due date for the others, and none for ${undatedPledges.length === 1 ? "this one" : "these"}` : "Your file gives no due dates")
                       + (multi ? `; ${plural(multi, "multi-year pledge")} ${multi === 1 ? "gets" : "get"} a yearly installment from the first date${eventDateAnswer ? ", each on Dec 31" : ""}.` : ".")
                       + " Steward never counts from the day of the import.",
                     options: [...(eventNamed ? [{ key: "event", label: "Same as the event date", needs: eventDateAnswer ? null : "the event's date" }] : []),
                               { key: "choose", label: "A date I choose" }, { key: "none", label: "No set due date" }] });
  }
  if (byEmail.asks.length) questions.push(sameEmailQuestion(byEmail.asks));   // FIX-152
  // FIX-59: the near-duplicates across the event's lists, one grouped question.
  // Defaulted (Same person), so it never holds Import; the default is shown.
  if (nearDupes.length) {
    const one = nearDupes[0];
    const sheetsB = [...new Set(nearDupes.map(x => x.bSheet))].join(" and "), sheetsA = [...new Set(nearDupes.map(x => x.aSheet))].join(" and ");
    questions.push({ id: "nearDuplicates", kind: "nearDuplicates", optional: true, defaulted: true, default: "same", count: nearDupes.length,
                     text: nearDupes.length === 1 ? one.text : `${nearDupes.length} names on the ${sheetsB} look like people on the ${sheetsA}. Same people?`,
                     hint: `Steward reads each as the same person unless you say Different. Same keeps the spelling on the ${sheetsA}; Different adds a new person.`,
                     pairs: nearDupes, options: [{ key: "same", label: "Same person" }, { key: "different", label: "Different" }] });
  }
  // FIX-59: gifts from a file were almost always banked already. Asked once,
  // Yes by default (shown, never holding Import): Yes marks them deposited on
  // their own dates, so Finance never lists them as Not yet on a deposit.
  const receivedGifts = gifts.length;
  if (receivedGifts) {
    const said = answers.giftsDeposited === "no" ? "no" : answers.giftsDeposited === "yes" ? "yes" : null;
    questions.push({ id: "giftsDeposited", kind: "giftsDeposited", optional: true, defaulted: true, default: "yes", answer: said || "yes", chosen: !!said,
                     count: receivedGifts, cents: gifts.reduce((a, g) => a + g.cents, 0),
                     text: `Were ${receivedGifts === 1 ? "this gift" : `these ${receivedGifts.toLocaleString("en-US")} gifts`} already deposited?`,
                     hint: "Yes marks them deposited on their own dates, so Finance does not list them as Not yet on a deposit. Pledges are not gifts yet and are not marked.",
                     options: [{ key: "yes", label: "Yes" }, { key: "no", label: "No, I still need to deposit them" }] });
  }
  questions.push(...localeAsks);   // IMPORT-14: the number format, once for the file
  for (const q of [matchRow.question(gifts), GR.unreadableDateQuestion({ aside, gifts, answers }), GR.emailOnlyQuestion({ aside, answers, emailOnlyUsed })]) if (q) questions.push(q);   // IMPORT-13
  const auctionQ = auctionValueQuestion(gifts, answers);   // ASKS-1: never assume what an item was worth
  if (auctionQ) questions.push(auctionQ);
  // undated gifts with no event are one optional question, never a block
  if (!eventNamed && undatedCount && !dateAnswer) {
    questions.unshift({ id: "date", kind: "date", optional: true, count: undatedCount,
                        text: undatedCount === 1 ? "1 gift has no date." : `${undatedCount.toLocaleString("en-US")} gifts have no date.`,
                        hint: "They import either way, each marked No date. They count in Lifetime and the event's total, never in This year, a goal or retention, until they have a date.",
                        suggestedEventName, suggestedDate: answers.suggestedDate || null, canUseEventDate: !!eventWanted });
  }
  // nothing readable at all is a question too, never "0 donors + 0 gift rows"
  const refused = !usable.length && tables.some(t => t.kind === "bank") ? { sentence: BANK_STATEMENT, bank: true } : !usable.length && !hasReadableColumn(tables, profileColumn, { today }) ? { sentence: NOT_PEOPLE_OR_GIFTS } : null;   // HONOR-1: nothing readable as people or gifts is one sentence, no mapping screen
  if (!usable.length && !refused) {
    questions.push({ id: "nothing", kind: "nothing", text: "Steward could not find names or amounts in this file. Which sheet holds your people or gifts, and which columns are the names and amounts?" });
  }
  // FIX-112: which line has the column names, and who sent a list of grants, each asked once
  { const hq = headerQuestion(tables, people, sh => grids.get(sh), answers.headerLine), gq = tables.map(t => t.question).find(Boolean); for (const x of [hq, gq]) if (x) questions.push(x); }
  // help on columns blocks the import; informational help does not
  for (const h of help) if (!h.informational) questions.push({ id: `col:${h.key}`, kind: "column", ...h });

  // ── layer 2, finished: what each person is
  const monthlyGivers = monthly.result();
  if (monthlyGivers) for (const m of monthlyGivers.marks) { const p = people.get(m.personKey); if (p) p.roles.add("donor"); }
  const peopleList = [...people.values()];
  for (const p of peopleList) p.writtenNames = p.email ? byEmail.namesOf(p.email, p.key) : [];   // FIX-152
  for (const p of peopleList) {
    if (p.attendance && !p.roles.has("donor") && !p.roles.has("pledger") && (p.attendance.invited || p.attendance.rsvp != null)) p.roles.add("prospect");
    if (!p.roles.size) p.roles.add("contact");
    p.roles = [...p.roles];
    p.personTypes = personTypesFor(p.roles);
  }
  const said = [...peopleList, ...book.settle(peopleList, id => people.get(byId.get(id)))];   // FIX-189
  questions.unshift(...listAsks.values());
  const giftCents = gifts.reduce((a, g) => a + g.cents, 0);
  const pledgeCents = pledges.reduce((a, p) => a + p.pledgeCents, 0);
  const pledgeOpenCents = pledges.reduce((a, p) => a + p.openCents, 0);
  const pledgeThisYear = pledges.reduce((a, p) => a + p.thisYearCents, 0);
  // FIX-55: what is still to come this calendar year (unpaid installments due
  // by Dec 31), and the longest pledge in years, so money says which it is
  const yearEndT = `${T.slice(0, 4)}-12-31`;
  const pledgeDueThisYear = pledges.reduce((a, p) => a + (p.installments || []).filter(i => !i.paid && i.dueDate && i.dueDate <= yearEndT).reduce((x, i) => x + i.cents, 0), 0);
  const pledgeYears = pledges.reduce((a, p) => Math.max(a, p.years || 1), 0);
  const pledgeUndatedCents = pledges.reduce((a, p) => a + (p.installments || []).filter(i => !i.paid && !i.dueDate).reduce((x, i) => x + i.cents, 0), 0);
  const paidInstallments = gifts.filter(g => g.kind === "installment").reduce((a, g) => a + g.cents, 0);
  const unpaidRowCents = pledges.filter(p => !p.firstPaid).reduce((a, p) => a + p.thisYearCents, 0);
  // "raised" in the file's own terms: this year's amount on every row read
  const rowCents = gifts.filter(g => g.kind === "gift").reduce((a, g) => a + g.cents, 0) + pledgeThisYear;
  const asideCents = aside.reduce((a, x) => a + (x.cents || 0), 0);
  const ready = questions.filter(q => q.kind !== "info" && !q.optional).length === 0;
  const totalsSentence = totals.filter(t => !t.subtotal && t.role === "amount").map(t => {
    if (!t.matches) return `Your total row says ${fmt$(t.statedCents)}, but the rows above it add up to ${fmt$(t.sumCents)}.`;
    const parts = [`${plural(gifts.length, "gift")} (${fmt$(giftCents)})`];
    if (unpaidRowCents) parts.push(`${fmt$(unpaidRowCents)} promised and not yet received (${plural(pledges.filter(p => !p.firstPaid).length, "row")})`);
    if (asideCents) parts.push(`${fmt$(asideCents)} set aside`);
    return `Your total row says ${fmt$(t.statedCents)}, and the ${plural(t.rowsAbove, "row")} above it add up to ${fmt$(t.sumCents)}: ${parts.join(", ")}.`;
  }).concat(reportSentences({ tables, gifts, refunds, aside, moneyOf, cents, fmt$ }));   // FIX-112
  // the column account: every column is mapped, kept, or skipped with a reason
  const columnList = [];
  for (const t of tables) for (const c of t.cols) columnList.push({ table: t.key, sheet: t.sheet, index: c.index, header: c.header || `(column ${c.index + 1})`,
    disposition: c.disposition, role: c.role, roleLabel: c.role ? ROLE_LABELS[c.role] : null, reason: c.disposition === "skipped" ? c.skipReason : c.reason,
    links: !!c.links, sample: c.profile.sample.slice(0, 3) });
  const columnAccount = { total: columnList.length, mapped: 0, kept: 0, skipped: 0, question: 0 };
  for (const c of columnList) columnAccount[c.disposition] = (columnAccount[c.disposition] || 0) + 1;
  const att = peopleList.filter(p => p.attendance);
  // counted in people, as they land: a couple's row is two attendances
  const members = p => Math.max(1, p.people.length);
  const comm = k => said.filter(p => p.comms[k]).length;
  // IMPORT-8: the rows combined, partners and households, the choices with
  // their columns and the notes that read like one (shared/sheetReadLines.js)
  const joined = merged.filter(m => !m.monthly), mergedLines = mergedLinesOf(joined);   // FIX-292: a monthly row about somebody above isn't a second copy of them
  const { spouseLinks, householdGroups, householdLine } = partnersAndHouseholds(peopleList, answers);
  if (spouseLinks.length) questions.push(spouseQuestion(spouseLinks, answers));
  questions.push(...personFlagQuestions(said, answers, sourceFile, { settled: listed }));   // HONOR-1: a column's or a note's flag is asked, ticked by default
  const addressMarks = book.reasons(aside);
  const { commsLines, prefNotes, prefNotePeople } = choiceLines(said);
  const persons = peopleList.reduce((a, p) => a + Math.max(1, p.people.length), 0);
  // IMPORT-6 · EVERY ROW ACCOUNTED FOR (shared/importRows.js)
  const rowLedger = ledgerOf({ tables, usable, aside, totals, totalChecks, notes, people, gifts: [...gifts, ...refunds], pledges, noteRows, fmt$ });
  // IMPORT-5 (7c): every row of a list of people is a person, a row merged into
  // one, or a row set aside, and the line says so: "656 rows · 650 people · 6 merged"
  const rowAccount = (() => {
    const pt = usable.filter(t => t.kind === "people");
    if (!pt.length || giftTables.length) return null;
    const keys = new Set(pt.map(t => t.sheet));
    const rows = pt.reduce((a, t) => a + (t.readCount || 0), 0);
    const asideRows = aside.filter(x => keys.has(x.sheet)).length;
    // IMPORT-6: the lines that are not rows of people (a label, a footer, the header again) are counted too
    const otherLines = rowLedger.setAside.filter(x => keys.has(x.sheet) && !aside.some(a => a.sheet === x.sheet && a.line === x.line)).length;
    const parts = [plural(rows, "row"), plural(peopleList.length, "person", "people")];
    if (joined.length) parts.push(`${joined.length.toLocaleString("en-US")} merged with a near-duplicate`);
    if (merged.length > joined.length) parts.push(`${plural(merged.length - joined.length, "row")} of what they give each month`);
    const byMark = aside.filter(x => keys.has(x.sheet) && x.marked && x.cents == null).length;   // FIX-189
    if (byMark) parts.push(`${byMark.toLocaleString("en-US")} marked by email only`);
    if (asideRows - byMark) parts.push(`${(asideRows - byMark).toLocaleString("en-US")} set aside`);
    if (otherLines) parts.push(`${plural(otherLines, "other line")} set aside (not people)`);
    return { rows, people: peopleList.length, merged: joined.length, aside: asideRows, otherLines, balanced: rows === peopleList.length + merged.length + asideRows, sentence: parts.join(" · ") };
  })();
  // FIX-52 · THE SHEET'S OWN FIGURES. Counts written above a header ("People
  // 443", "Invited 422") are notes, never people, and the preview's counts are
  // checked against them. A sheet counts rows; a couple's row is one row and
  // two people, so either reading agrees, and a difference is said plainly.
  const recordCounts = {
    people: peopleList.length,
    invited: att.filter(p => p.attendance.invited).length,
    rsvp: att.filter(p => p.attendance.rsvp === true).length,
    attended: att.filter(p => p.attendance.attended).length,
  };
  const personCounts = {
    people: persons,
    invited: att.filter(p => p.attendance.invited).reduce((a, p) => a + members(p), 0),
    rsvp: att.filter(p => p.attendance.rsvp === true).reduce((a, p) => a + members(p), 0),
    attended: att.filter(p => p.attendance.attended).reduce((a, p) => a + members(p), 0),
  };
  const WORD = { people: "people", invited: "invited", rsvp: "RSVP'd", attended: "attended" };
  const figureChecks = [];
  for (const t of tables) if (t.kind === "people") for (const ti of t.titles || []) {
    const m = s(ti.text).match(SHEET_FIGURE_RE);
    const kind = m && figureKind(m[1]);
    if (!kind || figureChecks.some(f => f.kind === kind)) continue;
    const stated = Number(m[2].replace(/,/g, ""));
    notes.push({ sheet: t.sheet, line: ti.line, text: s(ti.text), figure: true });
    const rows = recordCounts[kind], ppl = personCounts[kind];
    const agrees = stated === rows || stated === ppl;
    figureChecks.push({ sheet: t.sheet, line: ti.line, label: m[1].trim(), kind, stated, steward: rows, persons: ppl, agrees,
      sentence: agrees
        ? (rows !== ppl ? `${t.sheet} says ${m[1].trim()} ${stated}: Steward reads ${rows.toLocaleString("en-US")} rows, ${ppl.toLocaleString("en-US")} people (a couple's row is two).` : `${t.sheet} says ${m[1].trim()} ${stated}, and Steward reads the same.`)
        : `${t.sheet} says ${m[1].trim()} ${stated}, but Steward reads ${rows.toLocaleString("en-US")} ${WORD[kind] === "people" ? "rows" : WORD[kind]}${rows !== ppl ? ` (${ppl.toLocaleString("en-US")} people)` : ""}. Check before importing.` });
  }
  const result = {
    fileKind, ready, knownShape: knownShapeSentence(tables.filter(t => t.kind === "gifts" || t.kind === "people").map(t => t.shape)),
    tables: tables.map(t => ({ key: t.key, sheet: t.sheet, headerLine: t.headerLine, kind: t.kind, titles: t.titles, isVolunteer: !!t.isVolunteer, linkedById: !!t.linkedById, pledgeSheet: !!t.pledgeSheet, ...(t.monthly ? { monthly: true } : {}), ...(t.shape && t.shape.adaptive ? { report: t.shape.key } : {}),
      rows: t.readCount != null ? t.readCount : dataRows(t).length,
      columns: t.cols.map(c => ({ index: c.index, header: c.header, role: c.role, roleLabel: c.role ? ROLE_LABELS[c.role] : null, by: c.by,
        reason: c.disposition === "skipped" ? c.skipReason : c.reason, disposition: c.disposition, links: !!c.links, sample: c.profile.sample })),
      refused: t.refused })),
    dateLines: dateColumnLines(tables, new Set(pledges.map(p => p.sheet))),   // FIX-89 item 4
    addressMarks, ownCreditRows, refused, amountColumnCents: giftTables.length ? amountColumnCents : null, emailOnlyNoAmount: [...aside.filter(a => a.emailOnly), ...emailOnlyUsed].filter(r => r.cents == null).length, people: peopleList, gifts, pledges, aside, refunds, softCredits: soft.credits, totals, flags, notes, questions, help, nearMisses, totalOfChecks, totalChecks, checkLine: checkHeadline(usable.reduce((a, t) => a + (t.readCount || 0), 0), totalChecks), peopleSheetGifts, merged: joined, monthlyGivers, rowAccount, rowLedger, rowFacts, commsLines, unreadMarks: unreadMarksOf(unreadMarks), prefNotes, mergedLines, countLines: null, householdGroups: [...householdGroups].map(([k, g]) => ({ key: k, ...g })), householdLine,
    nearDuplicates: nearDupes, noteRows, namesCleaned, giftsDeposited: answers.giftsDeposited === "no" ? "no" : "yes",
    addressExample: (() => { const p = peopleList.find(x => x.addressFrom); return p ? { from: p.addressFrom, address: p.address, address2: p.address2, city: p.city, state: p.state, zip: p.zip } : null; })(),
    columns: columnList, columnAccount, keptHeaders: [...keptHeaders.values()], notesSheets, figureChecks, sheetKindRefused,
    joinSentence: join.linked.some(t => !t.monthly) ? joinSentence({ persons, gifts: gifts.length, giftCents: gifts.reduce((a, g) => a + (g.cents || 0), 0), joinHeader: join.joinHeader }) : null,
    sheetsSetAside: sheets.length > 1 ? sheetsSetAside(sheets.map(sh => sh.name), tables) : [],
    placeholders: [...[...placeholder.email].map(v => ({ kind: "email", value: v, people: contactNames.email.get(v).size })),
                   ...[...placeholder.phone].map(v => ({ kind: "phone", value: contactShown.phone.get(v) || v, people: contactNames.phone.get(v).size, why: placeholderWhy.get(v) }))],
    event: eventWanted ? { name: answers.eventName || suggestedEventName || null, date: eventDateAnswer, fromEngagement: hasEngagement, named: eventNamed } : null,
    counts: {
      people: persons, persons, records: peopleList.length,
      households: peopleList.filter(p => p.household).length,
      organizations: peopleList.filter(p => p.kind === "organization").length,
      donors: peopleList.filter(p => p.roles.includes("donor")).length,
      pledgers: peopleList.filter(p => p.roles.includes("pledger")).length,
      volunteers: peopleList.filter(p => p.roles.includes("volunteer")).length,
      board: peopleList.filter(p => p.roles.includes("board")).length,
      staff: peopleList.filter(p => p.roles.includes("staff")).length,
      guests: peopleList.filter(p => p.roles.includes("guest")).reduce((a, p) => a + Math.max(1, p.people.length), 0),
      prospects: peopleList.filter(p => p.roles.includes("prospect")).length,
      contacts: peopleList.filter(p => p.roles.includes("contact")).length,
      gifts: gifts.length, giftCents, undatedGifts: gifts.filter(g => !g.date).length, undatedGiftCents: gifts.filter(g => !g.date).reduce((a, g) => a + g.cents, 0),
      pledges: pledges.length, pledgeCents, pledgeOpenCents, pledgeThisYearCents: pledgeThisYear, pledgeDueThisYearCents: pledgeDueThisYear, pledgeYears, pledgeUndatedCents,
      paidInstallmentCents: paidInstallments, rowCents, aside: aside.length + totals.length + totalChecks.length, asideCents, monthly: flags.length,
      invited: att.filter(p => p.attendance.invited).reduce((a, p) => a + members(p), 0),
      rsvp: att.filter(p => p.attendance.rsvp === true).reduce((a, p) => a + members(p), 0),
      attended: att.filter(p => p.attendance.attended).reduce((a, p) => a + members(p), 0),
      optOuts: comm("optOut"), doNotContact: comm("doNotContact"), doNotSolicit: comm("doNotSolicit"), doNotMail: comm("doNotMail"), doNotCall: comm("doNotCall"),
      doNotEmail: comm("doNotEmail"), deceased: comm("deceased"), optIns: comm("optIn"), prefNotes: prefNotePeople.length,
      markedAside: aside.filter(a => a.marked && a.cents == null).length, kept: keptHeaders.size, nearMisses: nearMisses.length, merged: joined.length, ...(monthlyGivers ? { monthlyGivers: monthlyGivers.people, monthlyCents: monthlyGivers.cents } : {}),
      nearDuplicates: nearDupes.length, nearDuplicatesSame: nearDupes.filter(x => x.answer === "same").length, noteRows: noteRows.length, namesCleaned: namesCleaned.length,
      addressesSplit: peopleList.filter(p => p.addressFrom).length, addressesToCheck: peopleList.filter(p => p.addressCheck).length,
      phonesMarkedWrong: peopleList.filter(p => p.phoneBad).length, addressesMarkedReturned: peopleList.filter(p => p.addressBad).length,
      invitedRecords: recordCounts.invited, rsvpRecords: recordCounts.rsvp, attendedRecords: recordCounts.attended,
    },
    totalsSentence, needsDate: undatedCount > 0,
    dateGuesses, tidiedAmounts: tidier.result(new Set([...gifts, ...pledges].map(g => `${g.sheet}:${g.line}`))),
  };
  result.countLines = countLines(result);
  result.rowChecks = rowCheckLists({ gifts, aside, today: T });   // IMPORT-11
  result.rowChecks.unreadable = GR.unreadableList({ aside, gifts });   // IMPORT-13: their own line on the receipt and the check page
  result.counts.unreadableDates = result.rowChecks.unreadable ? result.rowChecks.unreadable.count : 0;
  return result;
}

// FIX-112: a known report's gift ID carries whose it is ("stripe:ch_…"); the ID as the file wrote it stays beside it
function giftIdOf(shape, id, giver) {
  if (!id || !shape || !shape.giftKey) return { externalId: id || null };
  return { externalId: shape.giftKey(id, giver), fileGiftId: id };
}

// person_types (BUILD-94) from the roles: a pledger is a donor too; a person
// who only came, was invited, or is listed is a contact ("other"), never a donor.
function personTypesFor(roles) {
  const out = [];
  if (roles.includes("donor") || roles.includes("pledger")) out.push("donor");
  if (roles.includes("volunteer")) out.push("volunteer");
  if (roles.includes("board") || roles.includes("staff")) out.push("staff_board");
  return out.length ? out : ["other"];
}
// yes / x / a date → true; no → false; anything else → null
export function truthy(v) {
  if (v == null || v === "") return null;
  const yn = yesNo(v);
  if (yn === true || yn === false) return yn;
  const t = s(v).toLowerCase();
  if (/^(attended|came|checked in|here|present|rsvp'?d|registered|coming|going|accepted|invited|sent|y\b)/.test(t)) return true;
  if (/^(declined|not coming|regrets|absent|no show|no-show)/.test(t)) return false;
  if (looksDate(v, { serials: true })) return true;
  return null;
}
function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

// The one line the Import button says: what will exist afterwards (rule C).
// More than 5% of the people or the dollars set aside, and it asks for a
// review first instead.

function addYears(iso, k) {
  const [y, m, d] = iso.split("-").map(Number);
  const dd = (m === 2 && d === 29 && k % 4) ? 28 : d;
  return `${y + k}-${String(m).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}
function yearEnd(iso) { return `${iso.slice(0, 4)}-12-31`; }
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function longIso(iso) { return `${MONTH_NAMES[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}`; }
// FNV-1a, 32-bit, twice with different seeds → 16 hex. Stable across Node and browsers.
function hash(str) {
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c; h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c; h2 = Math.imul(h2, 0x5bd1e995) >>> 0; h2 ^= h2 >>> 13;
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}
