// shared/importShape/ledger.js · the ledger builders: every row a gift, a person, or set aside with its reason.
//
// SPLIT-5: moved VERBATIM from shared/importShape.js, which stays as the index. Nothing in it changed.
import { parseBirthday } from "../birthday.js";
import { countLabel } from "../countWords.js";
import { normalizeName } from "./headers.js";
import { isDueHeader, isPledgedOnHeader } from "../pledgeDates.js";
import {
  normalizeDate, inferDateConvention, normalizeMoney, inferAmountConvention, moneyOptsFor, normalizeEmail,
  matchNameKey, matchNamesCompatible,
} from "./cells.js";
import { wealthScoreOf, wealthScreenOf } from "./flags.js";
import {
  detectNoteMarkers, detectDonorKind, localCivilToday, DONOR_KIND_ORGANISATION, resolveDonorIdentity,
  resolveIdentities,
} from "./people.js";
import { fundNameFromCell, classifyGiftStage, classifyGiftType, parseAttributionNote, giftCreditFromRow } from "./giftWords.js";
import { donorIdKey } from "./workbookCells.js";
import { isOrgName } from "../sheetRead/orgName.js";

// ── BUILD-58 Part 2 — the ONE gift-ledger row builder (used by Import-both) ─
// Extracted from Donors.jsx's buildBothPayload so it is pure and testable.
// Carries externalId (the F-4 cross-run idempotency key — previously DROPPED
// on this surface) and returns a row REPORT so skipped rows always have a
// stated reason: negative amounts are refunds (not imported — Steward has no
// negative-gift model), unparsable amounts are named, zero-amount rows
// counted. tx = { donorEmail, donorName, amount, date, type, campaign,
// notes, externalId, phone } (header names or "").
export function buildGiftItemsFromLedger(rows = [], tx = {}, idCol = "") {
  const report = { giftRows: rows.length, builtGifts: 0, negativeRows: 0, unparsableAmountRows: 0, unparsableDateRows: 0, zeroAmountRows: 0, noAmountColumn: !tx.amount };
  // BUILD-80 Part 2 — the gift sheet's date column has a convention too.
  const ledgerDateConv = tx.date ? inferDateConvention(rows.map(r => r[tx.date])) : null;
  const ledgerDayFirst = !!(ledgerDateConv && ledgerDateConv.convention === "dmy");
  const ledgerMoneyOpts = tx.amount ? moneyOptsFor(rows.map(r => r[tx.amount])) : {};
  const items = rows.map(row => {
    const rawEmail = tx.donorEmail ? String(row[tx.donorEmail] || "").trim() : "";
    const name = tx.donorName ? String(row[tx.donorName] || "").trim() : "";
    const donorId = idCol ? String(row[idCol] || "").trim() : "";
    let gift = null;
    if (tx.amount) {
      const rawAmount = row[tx.amount];
      const { value: amtVal, warn } = normalizeMoney(rawAmount, ledgerMoneyOpts);
      if (amtVal == null) {
        if (String(rawAmount ?? "").trim() !== "") { report.unparsableAmountRows++; }
      } else if (amtVal < 0) {
        report.negativeRows++;
      } else {
        // MONEY-1: to the cent. This was Math.round(amtVal), so a workbook's gift
        // sheet landed $6,345.50 as $6,346.
        const amt = amtVal;
        if (amt > 0) {
          const { value: parsedDate } = normalizeDate(tx.date ? row[tx.date] : "", { dayFirst: ledgerDayFirst });
          // BUILD-79 Part 4 — no date defaults to today, on ANY path. A gift
          // whose date does not parse rides with date:null; the server's
          // ledger errors it as unparseable_or_missing_date with its row,
          // which is an accounted refusal instead of a silent un-drift.
          if (!parsedDate) report.unparsableDateRows = (report.unparsableDateRows || 0) + 1;
          gift = {
            amount: amt,
            date: parsedDate,
            type: tx.type ? (String(row[tx.type] || "").toLowerCase() || "cash") : "cash",
            campaign: tx.campaign ? String(row[tx.campaign] || "") : "",
            notes: tx.notes ? String(row[tx.notes] || "") : "",
            externalId: tx.externalId ? (String(row[tx.externalId] || "").trim() || undefined) : undefined,
          };
          report.builtGifts++;
        } else {
          report.zeroAmountRows++;
        }
      }
      void warn;
    }
    const { value: email } = normalizeEmail(rawEmail);
    return { email: email || "", name, donorId, gift };
  });
  return { items, report };
}

// ── BUILD-99 (major gifts) Part 6 — THE PROPOSAL ROWS ──────────────────────
// A row with an ask amount mapped is an OPEN ASK, not a gift, and it leaves this
// builder on its own list so nothing downstream can mistake it for money. It is
// a SECOND read of the same rows rather than a branch inside
// `buildTransactionRows`, and that is deliberate: a file can legitimately carry
// both (a gift last year and an open ask this year, same person, same row set),
// and folding them into one pass would make one of them win.
//
// A row leaves with a `donorIndex` when the caller can supply one (the API can,
// and tests/build99-import.test.js drives that path) and with a `donorName`
// otherwise. The CSV mapper sends names: `buildTransactionRows` keeps BUILD-80's
// identity pass and its key→index map internal, and widening that builder's
// contract for this one caller would be the larger change. A name resolves
// server-side to the oldest matching record, which is the rule `importGiftExtras`
// already uses for an imported soft credit.
export function buildProposalRows(parsed, txMap, opts = {}) {
  const out = { proposals: [], rowsSeen: 0, rowsSkipped: 0, reasons: {} };
  if (!txMap || !txMap.proposalAmount) return out;      // nothing mapped, nothing to read
  const rows = (parsed && parsed.rows) || [];
  const indexFor = typeof opts.donorIndexForRow === "function" ? opts.donorIndexForRow : (() => null);
  const note = (why) => { out.rowsSkipped++; out.reasons[why] = (out.reasons[why] || 0) + 1; };
  const cell = (row, k) => (txMap[k] ? String(row[txMap[k]] ?? "").trim() : "");

  rows.forEach((row, i) => {
    const rawAmount = cell(row, "proposalAmount");
    if (!rawAmount) return;                              // not a proposal row at all
    out.rowsSeen++;
    const money = normalizeMoney(rawAmount, { convention: opts.amountConvention });
    if (money.blank || !(Number(money.value) > 0)) { note("no ask amount that could be read"); return; }
    const donorIndex = indexFor(i);
    const donorName = cell(row, "donorName") || null;
    if (donorIndex == null && !donorName) { note("no person to put it on"); return; }
    // The stage word is CLASSIFIED, never trusted: a file says "Negotiation" or
    // "Ask Made" or nothing at all, and the server defaults an unreadable one to
    // Identified and counts that it did.
    const stageRaw = cell(row, "proposalStage");
    const probRaw = cell(row, "proposalProbability").replace(/[%\s]/g, "");
    const prob = probRaw === "" ? null : Number(probRaw);
    const closeRaw = cell(row, "proposalCloseDate");
    // `normalizeDate` returns `{value, warn}`, not a string — reading it as one
    // silently dropped every expected close date on the builder's first run.
    const close = closeRaw ? (normalizeDate(closeRaw, { dayFirst: opts.dateConvention === "dmy" }).value || null) : null;
    out.proposals.push({
      ...(donorIndex != null ? { donorIndex } : { donorName }),
      purpose: cell(row, "proposalPurpose") || "Ask",
      askAmount: money.value,
      stage: stageRaw || null,
      expectedClose: close && /^\d{4}-\d{2}-\d{2}$/.test(close) ? close : null,
      probability: prob != null && Number.isFinite(prob) ? prob : null,
      fund: cell(row, "fund") || null,
      owner: cell(row, "owner") || null,
      notes: cell(row, "notes") || null,
    });
  });
  return out;
}

export function buildTransactionRows(parsed, txMap, opts = {}) {
  // FIX (2026-09-10) — `new Date().toISOString()` is a UTC CALENDAR DATE, and
  // this comparison decides whether a gift is refused as future-dated or a
  // pledge installment is posted as cash instead of routed to the schedule.
  // For a US org between 8pm Eastern and midnight, UTC is already tomorrow, so
  // a gift dated TOMORROW imported at 9pm imported as an ordinary gift. That is
  // BUILD-72 Part 0's bug — "never compare a civil date to a JavaScript
  // `new Date()`" — living on in the import layer.
  //
  // The default is now the caller's own CIVIL date (read from the local clock's
  // Y/M/D, never round-tripped through an instant), matching client/src/lib/
  // taskDue.js's rule. `opts.today` still wins, and it is what the org's real
  // timezone rides in on — see the caller in Donors.jsx.
  const today = opts.today || localCivilToday();
  const currentYear = Number(String(today).slice(0, 4));
  const rows = parsed && parsed.rows ? parsed.rows : [];
  const items = [];
  const dispositions = [];   // { line, disposition, reason?, dollars, name, raw }
  const flaggedRows = [];    // { line, name, matched, flags }
  let fileDollars = 0;
  const flagCols = opts.flagColumns || {};
  const cfCols = opts.cfColumns || [];
  const coerceCf = opts.coerceCustomValue || null;
  const parseBool = opts.parseBoolValue || null;

  const headerText = c => String(txMap[c] || "");
  const keyFirstLine = new Map();   // donor key → first physical line (for "Unnamed donor (line N)")
  // BUILD-80 Part 1.2 — the amount column's convention, inferred ONCE from all
  // its values before any cell parses; per-cell tallies feed the summary lines.
  const amountConv = txMap.amount ? inferAmountConvention(rows.map(r => r[txMap.amount])) : null;
  const moneyOpts = amountConv && amountConv.columnConvention === "eu" ? { convention: "eu" } : {};
  const conventionCounts = { commaDecimal: 0, spaceThousands: 0 };
  // BUILD-80 Part 2.2 — the date column's convention, decided ONCE from
  // impossible-month evidence across the whole column. A mixed column parses
  // as US (each impossible cell refuses, which is the honest outcome) and the
  // mapper is expected to have asked; the caller can override via
  // opts.dateConvention ("dmy"|"mdy") after asking a human.
  // BUILD-80 Part 6 — WHO IS WHO, decided once for the whole file: external
  // donor ID → real email → matching name, unions logged for review.
  const identity = resolveIdentities(rows, txMap, opts);
  const dateConv = txMap.date ? inferDateConvention(rows.map(r => r[txMap.date])) : null;
  const dateConvApplied = opts.dateConvention || (dateConv ? dateConv.convention : "default-mdy");
  const dayFirst = dateConvApplied === "dmy";
  // BUILD-80 Part 2.4 — a refused row is not a neutral event: any donor with
  // a refused row gets no high-confidence drift call until it is resolved.
  const refusedByKey = new Map();
  const bumpRefused = k => { if (k) refusedByKey.set(k, (refusedByKey.get(k) || 0) + 1); };
  const freqCol = rows.length ? Object.keys(rows[0]).find(h => /^frequency$/i.test(String(h).trim())) : null;
  // BUILD-88a A.7 — the file's own appeal vocabulary, read ONCE off the campaign
  // column. A value that the file itself uses as an appeal ("Spring Appeal") is
  // an appeal wherever it turns up: landing in a Type or Payment Method column
  // is a shifted cell, not a new kind of gift. It routes to Campaign and leaves
  // the type and the method blank rather than inventing either.
  const campaignVocabulary = txMap.campaign
    ? new Set(rows.map(r => String(r[txMap.campaign] ?? "").trim().toLowerCase()).filter(Boolean))
    : new Set();
  // BUILD-80 Part 5 — the rows that are NOT gifts, collected for their own
  // surfaces: pledges (commitments), in-kind (FMV records), soft credits and
  // matching/DAF attributions (relationship links), plus the review-queue
  // twins and the unrecognized types the mapper must show.
  // FIX-91: a commitment row is due on the file's due column, and the day it was promised is not a due date
  const dueHdr = ((parsed && parsed.headers) || []).find(isDueHeader) || "", datePromised = isPledgedOnHeader(txMap.date);
  const pledgeDays = (row, dayFirst, dateVal) => (!dueHdr && !datePromised ? {} : { dueStated: true, ...(datePromised && dateVal ? { pledgedOn: dateVal } : {}),
    dueDate: (dueHdr && normalizeDate(row[dueHdr], { currentYear, dayFirst }).value) || undefined });
  const semantics = { pledges: [], inKind: [], links: [], reviewTwins: [], unrecognizedTypes: new Map() };
  const semanticTally = { softCredits: { rows: 0, dollars: 0 }, pledges: { rows: 0, dollars: 0 },
    inKind: { rows: 0, dollars: 0 }, matching: { rows: 0, dollars: 0 }, pledgeScheduled: { rows: 0, dollars: 0 },
    anonymous: { rows: 0, dollars: 0 },
    // BUILD-97 Part 1 -- rows a STAGE column says never arrived. Counted, with
    // dollars, because "a third of this file is not money" is the single most
    // load-bearing sentence an NPSP import can say, and a bucket with no
    // dollars in it cannot say it.
    notReceived: { rows: 0, dollars: 0 } };
  // The stages this file used that Steward does not recognise, with counts and
  // examples -- the same shape as unrecognizedTypes, and read by the review
  // step to ask a human rather than to guess.
  const unknownStages = new Map();
  rows.forEach((row, i) => {
    // BUILD-79 Part 1/5 — real physical lines when the caller has them (chrome
    // removal makes "index + 2" wrong on report exports).
    const line = (opts.rowLines && opts.rowLines[i]) || (opts.firstLine || 2) + i;
    const rawName = txMap.donorName ? String(row[txMap.donorName] || "").trim() : "";
    const first = txMap.firstName ? String(row[txMap.firstName] || "").trim() : "";
    const last = txMap.lastName ? String(row[txMap.lastName] || "").trim() : "";
    const orgName = txMap.orgName ? String(row[txMap.orgName] || "").trim() : "";
    const rawEmail = txMap.donorEmail ? String(row[txMap.donorEmail] || "").trim() : "";
    const rawAmount = txMap.amount ? row[txMap.amount] : "";
    const rawDate = txMap.date ? row[txMap.date] : "";
    const record = (disposition, reason, dollars, name) => {
      dispositions.push({ line, disposition, reason: reason || null, dollars: dollars || 0, name: name || rawName || rawEmail || "(no name)", raw: row });
    };

    // A stray header row echoed into the body (real exports do this at page
    // breaks): its cells literally equal the column names.
    if (rawName && rawName === headerText("donorName") && String(rawAmount || "").trim() === headerText("amount")) {
      record("errored", "stray_header_row", 0);
      return;
    }

    // BUILD-84 P0-2 — ONE nameability test, shared with the CSV donor path and
    // the workbook. An organization name is a name. When a row carries both,
    // the organization is the donor and the person is the CONTACT on it —
    // never folded into the donor's name (the old `rawName || … || orgName`
    // dropped the organization entirely whenever a contact person existed).
    const personName = normalizeName(rawName || [first, last].filter(Boolean).join(" ")) || "";
    const { value: emailVal } = normalizeEmail(rawEmail);
    const email = emailVal || "";
    const ident = resolveDonorIdentity({ name: personName, organization: orgName, email });
    const name = ident.displayName;
    if (!ident.nameable) {
      // BUILD-80 Part 1 — the row is refused, but its DOLLARS are still in the
      // file: parse the amount cell so the equation's left and right sides
      // agree with the independent scan instead of losing this row's money.
      const m0 = txMap.amount ? normalizeMoney(row[txMap.amount], moneyOpts) : { blank: true };
      const dol = (!m0.blank && m0.value != null) ? m0.value : 0;
      record("errored", "no_donor_identity", dol);
      fileDollars += dol;
      return;
    }

    // BUILD-79 Part 5 — a display name NEVER falls back to email (or the
    // phone number living in an email-mapped column). Blank stays blank here;
    // grouping may fill it from a later row of the same donor, and whatever
    // is still blank after grouping becomes "Unnamed donor (line N)" +
    // a needs-name tag, excluded from actionable surfaces until named.
    const donor = { name, email, stage: "prospect" };
    // BUILD-84 — the person on an organization's row is the contact, kept.
    if (ident.contactName) donor.contactName = ident.contactName;
    // BUILD-80 Part 7 — organisations and the anonymous holding record.
    // BUILD-84 — an explicitly-mapped organization column is the strongest
    // evidence there is; detectDonorKind still reads a name that looks like
    // an organisation when no such column exists.
    const kind = ident.kind === DONOR_KIND_ORGANISATION ? "organisation"
               : ident.kind === "anonymous" ? "anonymous"
               : detectDonorKind(name);
    if (kind) donor.kind = kind;
    if (kind === "anonymous") { donor.name = "Anonymous"; donor.email = ""; }
    if (/^estate of\s+/i.test(name)) {
      donor.deceased = true;               // the estate itself is never a living record
      donor.doNotSolicit = true;           // and is never solicited
      const estOf = name.replace(/^estate of\s+/i, "").trim();
      if (estOf) donor._estateOf = estOf;
    }
    // BUILD-80 Part 6 — the identity resolver's verdict for this row (ID →
    // real email → matching name; damaged and shared IDs never group).
    const idv = identity.rowInfo[i];
    const dkey = kind === "anonymous" ? "__anonymous__"
      : idv ? identity.keys[i] : ((email && email.includes("@")) ? email.toLowerCase() : (name || `__line_${line}`).toLowerCase());
    if (kind === "anonymous") { semanticTally.anonymous.rows++; }
    if (idv) {
      if (idv.idRaw) {
        donor.externalDonorId = idv.idRaw;   // TEXT, leading zeros kept, stored as given
        if (idv.damaged) donor.tags = [...new Set([...(donor.tags || []), "id-damaged"])];
        if (idv.conflicted) donor.tags = [...new Set([...(donor.tags || []), `shares-id:${idv.idRaw}`])];
      }
      if (idv.nameConflict) donor.tags = [...new Set([...(donor.tags || []), "name-conflict"])];
      // an invalid email never becomes the donor's stored address either
      if (donor.email && !idv.vem) donor.email = "";
    }
    if (!keyFirstLine.has(dkey)) keyFirstLine.set(dkey, line);
    if (txMap.phone && row[txMap.phone]) donor.phone = String(row[txMap.phone]).trim() || null;
    if (txMap.city && row[txMap.city]) donor.city = String(row[txMap.city]).trim() || null;
    if (txMap.state && row[txMap.state]) donor.state = String(row[txMap.state]).trim() || null;
    if (txMap.address && row[txMap.address]) donor.address = String(row[txMap.address]).trim() || null;
    if (txMap.zip && row[txMap.zip]) donor.zip = String(row[txMap.zip]).trim() || null;
    if (txMap.owner && row[txMap.owner]) donor.owner = String(row[txMap.owner]).trim() || undefined;
    // BUILD-88a A.7 — Donor Type is a STANDARD donor field (donors.donor_type,
    // the column BUILD-82's workbook path has written since it existed); it
    // does not become a custom field on the CSV path either.
    if (txMap.donorType && row[txMap.donorType]) donor.donorType = String(row[txMap.donorType]).trim().slice(0, 64) || undefined;
    // BUILD-98 Part 6 — the vendor's own figures, kept as the vendor wrote them.
    const _ws = wealthScreenOf({ rating: txMap.wealthRating && row[txMap.wealthRating], capacity: txMap.wealthCapacity && row[txMap.wealthCapacity],
      date: txMap.wealthDate && row[txMap.wealthDate], headers: [txMap.wealthRating, txMap.wealthCapacity, txMap.wealthDate] });
    if (_ws && !donor.wealthScreen) donor.wealthScreen = _ws;
    // WEALTH-1: the Wealth Score she set in her own spreadsheet, 1 to 5.
    if (txMap.wealthScore && donor.wealthScore == null) { const _w = wealthScoreOf(row[txMap.wealthScore]); if (_w) donor.wealthScore = _w; }
    if (txMap.birthday && row[txMap.birthday] && !donor.birthday) {
      const _bd = parseBirthday(row[txMap.birthday]);
      if (_bd) donor.birthday = _bd;
    }
    // DATES-1 — "About them", 500 characters at most (the profile's own limit).
    if (txMap.aboutThem && row[txMap.aboutThem] && !donor.aboutThem) donor.aboutThem = String(row[txMap.aboutThem]).trim().slice(0, 500) || undefined;

    const noteText = txMap.notes ? String(row[txMap.notes] || "") : "";
    const markers = detectNoteMarkers(noteText);
    // IMPORT-8: listed below (flaggedRows); set only when she said so
    if (opts.noteFlags === "apply") {
      if (markers.deceased) { donor.deceased = true; if (markers.deceasedDate) donor.deceasedDate = markers.deceasedDate; }
      if (markers.doNotSolicit) donor.doNotSolicit = true;
      if (markers.doNotContact) donor.doNotContact = true;
      if (markers.doNotMail) donor.doNotMail = true;
      if (markers.doNotEmail) donor.doNotEmail = true;
    }
    if (markers.matched.length) flaggedRows.push({ line, name: donor.name, matched: markers.matched, note: noteText,
      flags: { deceased: !!markers.deceased, doNotSolicit: !!markers.doNotSolicit, doNotContact: !!markers.doNotContact, doNotMail: !!markers.doNotMail, doNotEmail: !!markers.doNotEmail } });

    // ── BUILD-78 Part 2 — exclusion-shaped COLUMNS route to the flag family ──
    let flagRefusal = null;
    const colMatched = [];
    for (const [flag, fieldName] of Object.entries(flagCols)) {
      if (!fieldName) continue;
      const rawV = String(row[fieldName] ?? "").trim();
      if (!rawV) continue;
      if (flag === "deceasedDate") {
        const dd = normalizeDate(rawV, { currentYear, dayFirst });
        if (dd.value) { donor.deceased = true; donor.deceasedDate = donor.deceasedDate || dd.value; colMatched.push(`${fieldName}: ${rawV}`); }
        else { flagRefusal = `unreadable_${flag}`; break; }
        continue;
      }
      const b = parseBool ? parseBool(rawV) : null;
      if (b === true) {
        if (flag === "deceased") donor.deceased = true;
        else donor[flag] = true;
        colMatched.push(`${fieldName}: ${rawV}`);
      } else if (b === null) { flagRefusal = `unrecognized_${flag}_value`; break; }
    }
    if (flagRefusal) {
      // The whole ROW is refused (its dollars still land in the equation);
      // no donor and no values are built from a row a human must look at.
      const m0 = txMap.amount ? normalizeMoney(row[txMap.amount], moneyOpts) : { blank: true };
      const dol = (!m0.blank && m0.value != null) ? m0.value : 0;
      record("errored", flagRefusal, dol, donor.name);
      fileDollars += dol;
      bumpRefused(dkey);
      return;
    }
    if (colMatched.length) flaggedRows.push({ line, name: donor.name, matched: colMatched, note: noteText,
      flags: { deceased: !!donor.deceased, doNotSolicit: !!donor.doNotSolicit, doNotContact: !!donor.doNotContact, doNotMail: !!donor.doNotMail, doNotEmail: !!donor.doNotEmail } });

    // ── BUILD-80 Part 4 — exclusion-shaped columns, VALUE-routed ───────────
    // opts.exclusionColumns: fields whose VALUES carry the exclusion family
    // (a Solicit Code / Status column). Each cell parses through the injected
    // opts.parseExclusionValue; flags land on the donor (a flag on any row
    // sets the donor — grouping ORs them), "Newsletter only" sets
    // do-not-solicit and leaves mail ON, Inactive/Lost/Moved are shown as the
    // donor's status and never acted on, and an unrecognized value refuses
    // the row — a stray in an exclusion column is a question for a human.
    const exclCols = opts.exclusionColumns || [];
    const parseExcl = opts.parseExclusionValue || null;
    let exclRefusal = null;
    const exclMatched = [];
    let rowSaysActive = false;
    if (exclCols.length && parseExcl) {
      for (const f of exclCols) {
        const rawV = String(row[f] ?? "").trim();
        if (!rawV) continue;
        const p = parseExcl(rawV);
        if (p.unrecognized && p.unrecognized.length) { exclRefusal = "unrecognized_exclusion_value"; break; }
        const flagKeys = Object.keys(p.flags).filter(k => p.flags[k]);
        for (const k of flagKeys) donor[k] = true;
        if (flagKeys.length) exclMatched.push(`${f}: ${rawV}`);
        if (p.status) donor.status = p.status;
        if (p.neutral) rowSaysActive = true;
      }
    }
    if (exclRefusal) {
      const m0 = txMap.amount ? normalizeMoney(row[txMap.amount], moneyOpts) : { blank: true };
      const dol = (!m0.blank && m0.value != null) ? m0.value : 0;
      record("errored", exclRefusal, dol, donor.name);
      fileDollars += dol;
      bumpRefused(dkey);
      return;
    }
    if (exclMatched.length) flaggedRows.push({ line, name: donor.name, matched: exclMatched, note: noteText,
      flags: { deceased: !!donor.deceased, doNotSolicit: !!donor.doNotSolicit, doNotContact: !!donor.doNotContact, doNotMail: !!donor.doNotMail, doNotEmail: !!donor.doNotEmail } });
    // Part 4.3 — most restrictive wins ACROSS homes, and the conflict is
    // SHOWN: a row whose column says Active while its note says deceased.
    if (rowSaysActive && markers.deceased) donor._activeColumnConflict = true;
    if (rowSaysActive) donor._sawActiveColumn = true;

    // ── BUILD-78 Part 4.2 — custom-field values; a failed coercion refuses the row ──
    if (cfCols.length && coerceCf) {
      const donorCf = {}, giftCf = {};
      let cfRefusal = null;
      for (const c of cfCols) {
        const rawV = row[c.field];
        if (String(rawV ?? "").trim() === "") continue;
        const r = coerceCf(c.def, rawV, { delimiter: c.delimiter, currentYear });
        if (!r.ok) { cfRefusal = `${c.key}_invalid`; break; }
        if (r.blank) continue;
        // RAW travels to the server; the ONE seam re-coerces and stores. The
        // client-side coercion here exists only to refuse the row pre-write.
        if (c.entity === "gift") giftCf[c.key] = String(rawV).trim();
        else donorCf[c.key] = String(rawV).trim();
      }
      if (cfRefusal) {
        const m0 = txMap.amount ? normalizeMoney(row[txMap.amount], moneyOpts) : { blank: true };
        const dol = (!m0.blank && m0.value != null) ? m0.value : 0;
        record("errored", cfRefusal, dol, donor.name);
        fileDollars += dol;
        bumpRefused(dkey);
        return;
      }
      if (Object.keys(donorCf).length) donor.customFields = donorCf;
      if (Object.keys(giftCf).length) donor._giftCustomFields = giftCf; // picked up by mkGift below
    }

    const rowGiftCf = donor._giftCustomFields || undefined;
    delete donor._giftCustomFields;
    const key = dkey;
    // ── BUILD-88a A.7 — THREE COLUMNS, THREE FIELDS ──────────────────────
    // The gift type is what KIND of gift this is; the payment method is how
    // the money moved; the fund is where it is restricted to. They were one
    // field ("type") and two of them were thrown away.
    const rawTypeCell = txMap.type ? String(row[txMap.type] || "").trim() : "";
    const rawPayCell = txMap.paymentMethod ? String(row[txMap.paymentMethod] || "").trim() : "";
    // An appeal name in either column is a shifted cell — route it, don't store it.
    const typeSays = classifyGiftType(rawTypeCell), plainMatch = /^(matching( gift)?|corporate match)$/.test(rawTypeCell.toLowerCase().replace(/[_\-./\s]+/g, " "));
    const appealInTypeCol = rawTypeCell && (typeSays.kind === "unrecognized" || typeSays.campaign || (typeSays.kind === "gift" && typeSays.matching && !plainMatch))   // FIX-268: "Matching Challenge" can still be an appeal's name
      && campaignVocabulary.has(rawTypeCell.toLowerCase()) ? rawTypeCell : "";
    const appealInPayCol = rawPayCell && campaignVocabulary.has(rawPayCell.toLowerCase()) ? rawPayCell : "";
    const typeCell = appealInTypeCol ? "" : rawTypeCell;
    const payCell = appealInPayCol ? "" : rawPayCell;
    // Routed, never overwritten: if the row already states an appeal, the
    // stray cell is simply NOT a payment method or a gift type; it does not
    // get to replace an appeal the file actually named.
    const campaignCell = txMap.campaign ? String(row[txMap.campaign] || "").trim() : "";
    const routedAppeal = campaignCell ? "" : (appealInTypeCol || appealInPayCol || "");
    // No Gift Type column → the BUILD-80 NOTES VOCABULARY says what kind of
    // gift this is. "Pledge payment 8 of 12" is a pledge payment whether or
    // not the export carried a type column, and "monthly EFT" is recurring.
    const typeFromNote = markers.pledgePayment ? "pledge payment"
      : markers.sustainerNote ? "recurring" : "";
    const giftTypeValue = (typeCell || typeFromNote || "cash").toLowerCase();
    const fundValue = txMap.fund ? fundNameFromCell(row[txMap.fund]) : "";
    const mkGift = (amount) => ({
      amount,
      date: null, // filled below
      type: giftTypeValue,
      campaign: routedAppeal || (txMap.campaign ? String(row[txMap.campaign] || "") : ""),
      fund: fundValue || undefined,
      paymentMethod: payCell || undefined,
      notes: noteText,
      externalId: txMap.externalId ? (String(row[txMap.externalId] || "").trim() || undefined) : undefined,
      customFields: rowGiftCf,   // BUILD-78: raw, re-validated by the server seam
      ...giftCreditFromRow(row, txMap),
    });

    // ── BUILD-80 Part 8 — the Frequency column is a CLAIM about cadence,
    // weighed against the gift pattern (the pattern wins), never a custom
    // select. Monthly-ish spellings: Monthly, monthly, M, Every month, 12.
    if (freqCol) {
      const fv = String(row[freqCol] ?? "").trim().toLowerCase();
      if (fv && /^(monthly|m|every month|12|mo)$/.test(fv)) donor._freqMonthlyClaim = true;
    }
    // ── BUILD-80 Part 5 — the row's MEANING comes before its money ────────
    const typeRaw = typeCell || typeFromNote;
    const typed = classifyGiftType(typeRaw, { onOrg: !!orgName || isOrgName(name) });
    if (typed.kind === "unrecognized") {
      const e = semantics.unrecognizedTypes.get(typeRaw) || { count: 0, examples: [] };
      e.count++; if (e.examples.length < 3) e.examples.push({ line, name: donor.name });
      semantics.unrecognizedTypes.set(typeRaw, e);
    }
    if (typed.neverSolicit) donor.doNotSolicit = true;   // a bequest's donor is never solicited
    const attribution = parseAttributionNote(noteText);
    // The legacy-migration twins: imported, FLAGGED for a human, never
    // decided by the machine.
    if (/migrated from legacy id/i.test(noteText) && /may duplicate/i.test(noteText)) {
      semantics.reviewTwins.push({ line, name: donor.name, note: noteText.slice(0, 160) });
    }

    if (!txMap.amount) { items.push({ key, donor, gift: null }); record("donor_only", null, 0, donor.name); return; }
    const money = normalizeMoney(rawAmount, moneyOpts);
    if (money.convention === "comma-decimal") conventionCounts.commaDecimal++;
    else if (money.convention === "space-thousands") conventionCounts.spaceThousands++;
    if (money.value == null && !money.blank) {
      items.push({ key, donor, gift: null }); record("errored", "unparseable_amount", 0, donor.name); bumpRefused(key); return;
    }
    const dollars = money.blank ? 0 : money.value;
    const externalIdVal = txMap.externalId ? String(row[txMap.externalId] || "").trim() : "";
    const dateParse = normalizeDate(rawDate, { currentYear, dayFirst });
    const dateVal = dateParse.value;

    // ── BUILD-97 Part 1 — THE STAGE DECIDES WHETHER THIS IS MONEY ────────
    // Placed ABOVE every type branch on purpose. A Salesforce Opportunity at
    // "Closed Lost" carries a Payment Method of Check and an Amount of $75;
    // read as a type it is a cash gift, and it is a gift that never happened.
    // Whether money ARRIVED outranks what kind of money it would have been.
    //
    // A row set aside here is SKIPPED with its reason and its dollars, never
    // dropped: rows_in_file = gifts + skipped + errored is the BUILD-72
    // invariant, and a stage filter that quietly shrank the file would break
    // it in exactly the way that invariant exists to catch.
    // AN IN-KIND MARKER IS NOT A GIFT TYPE, AND IT OUTRANKS THE STAGE.
    // NPSP records an in-kind gift by filling `npsp__In_Kind_Type__c` ("Auction
    // item", "Professional services") — the column's PRESENCE is the fact, and
    // its value is a free-text description nobody enumerated. Mapping it to
    // `type` therefore sent it through classifyGiftType, which does not know
    // "Auction item", called it unrecognized and let it fall through to CASH:
    // a signed print counted as $300 of money received. `txMap.inKind` names
    // the column whose non-blank value means "this was never money", which is
    // the same rule the preset's own row decision applies.
    if (txMap.inKind) {
      const marker = String(row[txMap.inKind] ?? "").trim();
      if (marker) {
        items.push({ key, donor, gift: null });
        semanticTally.inKind.rows++; semanticTally.inKind.dollars += dollars;
        semantics.inKind.push({ donorKey: key, donorName: donor.name, donorEmail: donor.email || "",
          fmv: dollars || null, date: dateVal || null,
          description: marker + (noteText ? " — " + noteText.slice(0, 260) : ""), line });
        record("skipped", "in_kind", dollars, donor.name);
        fileDollars += dollars;
        return;
      }
    }
    if (txMap.stage) {
      const staged = classifyGiftStage(row[txMap.stage]);
      if (!staged.known) {
        // `stageKey`, never `key` -- `key` is the DONOR key in this scope and
        // is read three lines below. Shadowing it here would work and would be
        // the next person's twenty minutes.
        const stageKey = String(row[txMap.stage] ?? "").trim() || "(blank)";
        const e = unknownStages.get(stageKey) || { count: 0, examples: [] };
        e.count++; if (e.examples.length < 3) e.examples.push({ line, name: donor.name });
        unknownStages.set(stageKey, e);
      }
      if (staged.kind === "not_received") {
        items.push({ key, donor, gift: null });
        semanticTally.notReceived.rows++; semanticTally.notReceived.dollars += dollars;
        record("skipped", "not_received:" + staged.label, dollars, donor.name);
        fileDollars += dollars;
        return;
      }
      if (staged.kind === "pledge" && typed.kind !== "pledge") {
        // The stage says commitment and the type column did not. Routed the
        // same way an explicit "Pledge" type routes, so there is ONE pledge
        // path and not a second one that behaves slightly differently.
        items.push({ key, donor, gift: null });
        semanticTally.pledges.rows++; semanticTally.pledges.dollars += dollars;
        semantics.pledges.push({ donorKey: key, donorName: donor.name, donorEmail: donor.email || "",
          amount: dollars, date: dateVal || null, notes: noteText.slice(0, 500),
          externalId: externalIdVal || undefined, line, ...pledgeDays(row, dayFirst, dateVal) });
        record("skipped", "pledge_commitment", dollars, donor.name);
        fileDollars += dollars;
        return;
      }
    }
    if (typed.kind === "soft_credit") {
      // Not money. A link from the credited person to the base gift (same
      // Gift ID or a -SC suffix); the person is created if new.
      items.push({ key, donor, gift: null });
      semanticTally.softCredits.rows++; semanticTally.softCredits.dollars += dollars;
      const baseGiftId = externalIdVal.replace(/-SC$/i, "");
      semantics.links.push({ type: "soft_credit", personKey: key, personName: donor.name, personEmail: donor.email || "",
        baseGiftExternalId: baseGiftId || undefined, dollars, date: dateVal || null, line });
      record("skipped", "soft_credit", dollars, donor.name);
      fileDollars += dollars;
      return;
    }
    if (typed.kind === "match_unpaid") {   // FIX-268: nobody has paid it, so it is not money and not a promise of theirs
      items.push({ key, donor, gift: null }); record("skipped", "match_unpaid", dollars, donor.name); fileDollars += dollars; return;
    }
    if (typed.kind === "pledge") {
      // A commitment with an amount and a schedule — shown on the record,
      // never in totals.
      items.push({ key, donor, gift: null });
      semanticTally.pledges.rows++; semanticTally.pledges.dollars += dollars;
      semantics.pledges.push({ donorKey: key, donorName: donor.name, donorEmail: donor.email || "",
        amount: dollars, date: dateVal || null, notes: noteText.slice(0, 500), externalId: externalIdVal || undefined, line, ...pledgeDays(row, dayFirst, dateVal) });
      record("skipped", "pledge_commitment", dollars, donor.name);
      fileDollars += dollars;
      return;
    }
    if (typed.kind === "in_kind") {
      // FMV where present, description from Notes — never cash, never $0.
      items.push({ key, donor, gift: null });
      semanticTally.inKind.rows++; semanticTally.inKind.dollars += dollars;
      semantics.inKind.push({ donorKey: key, donorName: donor.name, donorEmail: donor.email || "",
        fmv: dollars || null, date: dateVal || null, description: noteText.slice(0, 300), line });
      record("skipped", "in_kind", dollars, donor.name);
      fileDollars += dollars;
      return;
    }
    if (money.blank) { items.push({ key, donor, gift: null }); record("skipped", "no_amount", 0, donor.name); return; }
    if (money.value === 0) { items.push({ key, donor, gift: null }); record("skipped", "zero_amount", 0, donor.name); return; }
    if (typed.kind === "reversal" && money.value > 0) {
      // The type says money left; the sign says it arrived. A human decides.
      items.push({ key, donor, gift: null });
      record("errored", "positive_reversal", money.value, donor.name);
      fileDollars += money.value; bumpRefused(key);
      return;
    }

    if (!dateVal) { items.push({ key, donor, gift: null }); record("errored", "unparseable_date", money.value, donor.name); fileDollars += money.value; bumpRefused(key); return; }
    if (dateVal > today) {
      if (typed.kind === "pledge_payment") {
        // A future-dated pledge payment is the pledge's SCHEDULE, not a
        // failed row: routed to the pledge surface, never an error.
        items.push({ key, donor, gift: null });
        semanticTally.pledgeScheduled.rows++; semanticTally.pledgeScheduled.dollars += money.value;
        record("skipped", "pledge_scheduled", money.value, donor.name);
        fileDollars += money.value;
        return;
      }
      // TRUTH-6 (W-1109-Finance-15): any other gift dated after today comes in,
      // and the server stores it SCHEDULED (shared/numbers/scheduled.js), the
      // same rule as a gift typed by hand, so the file foots.
    }

    const gift = mkGift(money.value);   // cents preserved — the money seam owns rounding, and it doesn't
    gift.date = dateVal;
    if (typed.kind === "pledge_payment") {
      const pm = noteText.match(/\bon pledge (G-[\w-]+)/i);
      if (pm) gift.pledgeExternalRef = pm[1];
      gift._pledgePayment = true;
    }
    if (typed.kind === "gift" && typed.matching && plainMatch) {
      donor.kind = donor.kind || "organisation";   // the donor of record on a corporate match IS the corporation
      semanticTally.matching.rows++; semanticTally.matching.dollars += money.value;
      if (attribution && attribution.person) {
        semantics.links.push({ type: "matching_gift", personName: attribution.person,
          corpKey: key, corpName: donor.name, giftExternalId: externalIdVal || undefined,
          dollars: money.value, date: dateVal, line });
      }
    } else if (attribution && attribution.kind === "daf" && attribution.person) {
      // BUILD-80 Part 7 — a DAF grant's recommending donor: the money stays
      // on the institution, the person gets the relationship.
      semantics.links.push({ type: "daf_recommendation", personName: attribution.person,
        corpKey: key, corpName: donor.name, giftExternalId: externalIdVal || undefined,
        dollars: money.value, date: dateVal, line });
    }
    items.push({ key, donor, gift });
    fileDollars += money.value;
    if (donor.kind === "anonymous") semanticTally.anonymous.dollars += money.value;
    record("gift", null, money.value, donor.name);
  });

  const { donors, gifts, idxByKey } = groupTransactions(items);
  for (const [k, count] of refusedByKey) {
    const di = idxByKey.get(k);
    if (di === undefined) continue;
    const d = donors[di];
    d.tags = [...new Set([...(Array.isArray(d.tags) ? d.tags : []), `has-refused-rows:${count}`])];
  }
  // BUILD-79 Part 5 — name the nameless honestly, and flag them for review.
  // (BUILD-80 Part 6 changed the group keys, so the first line is looked up
  // through idxByKey — the donor's own key — not by email.)
  const keyByIndex = new Map([...idxByKey.entries()].map(([k, di]) => [di, k]));
  donors.forEach((d, di) => {
    if (!d.name || !String(d.name).trim()) {
      const k = keyByIndex.get(di);
      const ln = (k && keyFirstLine.get(k)) || "?";
      d.name = `Unnamed donor (line ${ln})`;
      d.tags = [...new Set([...(Array.isArray(d.tags) ? d.tags : []), "needs-name"])];
    }
  });
  const exclusionConflictsPre = [];
  detectImportedSustainers(donors, gifts);
  for (const d of donors) if (d.kind) { delete d.importedSustainer; delete d.importedSustainerAmount; delete d.importedSustainerLastGift; }
  // BUILD-80 Part 7 — an estate must not un-decease (or leave un-deceased)
  // its person: if a person named X exists in this file and is NOT marked
  // deceased, that is a contradiction for a human — never an auto-mark.
  for (const d of donors) {
    if (!d._estateOf) continue;
    const estMk = matchNameKey(d._estateOf);
    const person = donors.find(p => p !== d && !p.kind && matchNamesCompatible(matchNameKey(p.name), estMk));
    if (person && !person.deceased) {
      exclusionConflictsPre.push({ name: person.name, message: `"${d.name}" is in this file, but ${person.name} is not marked deceased. Flagging for review — we never auto-mark a death.` });
    }
    delete d._estateOf;
  }
  // BUILD-80 Part 5 — pledge status from its own payments: linked by the
  // "on pledge G-xxxx" note first, by donor otherwise. Fully-paid (and
  // over-paid) pledges arrive FULFILLED so no reminder ever chases a pledge
  // the donor already finished; a pledge with payments still owed stays open
  // (the two active pledgers keep their contractual-cadence drift exclusion).
  {
    const paidByRef = new Map(), paidByDonor = new Map();
    const schedByRef = new Map(), schedByDonor = new Map(), schedDateByRef = new Map(), schedDateByDonor = new Map();
    for (const d of dispositions) {
      if (d.reason !== "pledge_scheduled") continue;
      const note = String(d.raw?.[txMap.notes] ?? "");
      const pm = note.match(/\bon pledge (G-[\w-]+)/i);
      const nm = String(d.name || "").toLowerCase();
      if (pm) {
        schedByRef.set(pm[1], (schedByRef.get(pm[1]) || 0) + (d.dollars || 0));
      } else if (nm) {
        schedByDonor.set(nm, (schedByDonor.get(nm) || 0) + (d.dollars || 0));
      }
      const dRaw = txMap.date ? String(d.raw?.[txMap.date] ?? "") : "";
      const dv = normalizeDate(dRaw, { currentYear, dayFirst }).value;
      if (dv) {
        const key2 = pm ? pm[1] : nm;
        const box = pm ? schedDateByRef : schedDateByDonor;
        if (!box.get(key2) || dv > box.get(key2)) box.set(key2, dv);
      }
    }
    for (const g of gifts) {
      if (!g._pledgePayment) continue;
      if (g.pledgeExternalRef) paidByRef.set(g.pledgeExternalRef, (paidByRef.get(g.pledgeExternalRef) || 0) + g.amount);
      else {
        const dk = donors[g.donorIndex] ? (donors[g.donorIndex].email || donors[g.donorIndex].name || "").toLowerCase() : "";
        if (dk) paidByDonor.set(dk, (paidByDonor.get(dk) || 0) + g.amount);
      }
    }
    for (const p of semantics.pledges) {
      const byRef = p.externalId ? (paidByRef.get(p.externalId) || 0) : 0;
      const byDonor = paidByDonor.get(p.donorKey) || 0;
      const paid = byRef || byDonor;
      const nmKey = String(p.donorName || "").toLowerCase();
      const scheduled = (p.externalId ? schedByRef.get(p.externalId) : 0) || schedByDonor.get(nmKey) || 0;
      const lastSched = (p.externalId ? schedDateByRef.get(p.externalId) : null) || schedDateByDonor.get(nmKey) || null;
      p.status = paid >= p.amount && p.amount > 0 ? "fulfilled" : "open";
      p.paidObserved = Math.round(paid * 100) / 100;
      p.scheduledObserved = Math.round(scheduled * 100) / 100;
      // An open pledge whose remaining installments are SCHEDULED in the
      // future is on schedule — due when the last installment is, so no
      // reminder chases a donor who is paying as agreed.
      if (p.status === "open" && lastSched && !p.dueDate && (!p.date || lastSched > p.date)) p.dueDate = lastSched;
    }

    // ── BUILD-88a A.7 — A PLEDGE PAYMENT IMPLIES A PLEDGE ────────────────
    // "Pledge payment 8 of 12 — Capital Campaign" is a payment against a
    // commitment the export never wrote a row for. Seven payments used to
    // land as seven unrelated gifts and the pledge simply did not exist, so
    // nothing on the record said this donor had promised twelve. We create a
    // SHELL — the commitment the payments already prove — and link them to
    // it. The shell is never counted as money (a pledge never is); its
    // amount is the schedule the notes state (installment × the stated
    // total), or the sum of what actually arrived when the notes state no
    // schedule. Shells are marked so the receipt can say one was inferred.
    const claimed = new Set(semantics.pledges.map(p => String(p.donorKey || "")));
    const claimedRefs = new Set(semantics.pledges.map(p => String(p.externalId || "")).filter(Boolean));
    const shellByKey = new Map();
    for (const g of gifts) {
      if (!g._pledgePayment) continue;
      if (g.pledgeExternalRef && claimedRefs.has(g.pledgeExternalRef)) continue;
      const d = donors[g.donorIndex];
      if (!d) continue;
      const gkey = keyByIndex.get(g.donorIndex) || String(d.email || d.name || "").toLowerCase();
      if (claimed.has(gkey)) continue;
      if (!shellByKey.has(gkey)) shellByKey.set(gkey, { key: gkey, donor: d, payments: [], installments: 0 });
      const sh = shellByKey.get(gkey);
      sh.payments.push(g);
      const m = String(g.notes || "").match(/pledge\s+(?:payment|installment)\s+(\d+)\s+of\s+(\d+)/i);
      if (m) sh.installments = Math.max(sh.installments, Number(m[2]) || 0);
    }
    for (const sh of shellByKey.values()) {
      const paid = Math.round(sh.payments.reduce((t, g) => t + g.amount, 0) * 100) / 100;
      const perInstallment = sh.payments.map(g => g.amount).sort((a, b) => b - a)[0] || 0;
      const amount = sh.installments > 0
        ? Math.round(perInstallment * sh.installments * 100) / 100
        : paid;
      const dates = sh.payments.map(g => g.date).filter(Boolean).sort();
      semantics.pledges.push({
        donorKey: sh.key, donorName: sh.donor.name, donorEmail: sh.donor.email || "",
        amount, date: dates[0] || null,
        notes: sh.installments > 0
          ? `Pledge of ${sh.installments} installments, recorded from ${countLabel(sh.payments.length, "payment")} in the imported file.`
          : `Pledge recorded from ${countLabel(sh.payments.length, "payment")} in the imported file.`,
        externalId: undefined, shell: true,
        status: amount > 0 && paid >= amount ? "fulfilled" : "open",
        paidObserved: paid, scheduledObserved: 0,
        installments: sh.installments || null,
        paymentLines: sh.payments.map(g => g.externalId).filter(Boolean),
      });
    }
  }
  // BUILD-80 Part 4.3 — the conflicts, shown: "Status says Active, Notes say
  // deceased. We set deceased." Most restrictive already won (flags OR); this
  // is the sentence a human reads before trusting the record.
  const frequencyConflicts = donors.filter(d => d.staleFrequency)
    .map(d => ({ name: d.name, message: "file says monthly, gifts say yearly" }));
  for (const d of donors) delete d.staleFrequency;
  const exclusionConflicts = [...exclusionConflictsPre];
  for (const d of donors) {
    if (d.deceased && d._activeColumnConflict) {
      exclusionConflicts.push({ name: d.name, message: "Status says Active, Notes say deceased. We set deceased." });
    } else if (d.deceased && d._sawActiveColumn) {
      exclusionConflicts.push({ name: d.name, message: "One column says Active while another marks deceased. We set deceased." });
    }
    delete d._activeColumnConflict;
    delete d._sawActiveColumn;
  }
  // BUILD-80 Part 1.4 — the largest-gifts panel: the five biggest imported
  // gifts with donor, date and line. A $200,000 row next to $2,500 rows is a
  // question a human answers in one second; no suite caught the hundredfold
  // parse, this panel would have.
  const largestGifts = dispositions
    .filter(d => d.disposition === "gift" && d.dollars > 0)
    .sort((a, b) => b.dollars - a.dollars)
    .slice(0, 5)
    .map(d => ({ line: d.line, name: d.name, dollars: d.dollars,
                 date: (txMap.date && d.raw && d.raw[txMap.date]) ? String(d.raw[txMap.date]) : "" }));
  return {
    donors, gifts, dispositions, flaggedRows, largestGifts, exclusionConflicts, frequencyConflicts,
    semantics: {
      pledges: semantics.pledges,
      inKind: semantics.inKind,
      links: semantics.links,
      reviewTwins: semantics.reviewTwins,
      unrecognizedTypes: [...semantics.unrecognizedTypes.entries()].map(([type, e]) => ({ type, count: e.count, examples: e.examples })),
      unknownStages: [...unknownStages.entries()].map(([stage, e]) => ({ stage, count: e.count, examples: e.examples })),
      tally: Object.fromEntries(Object.entries(semanticTally).map(([k, v]) => [k, { rows: v.rows, dollars: Math.round(v.dollars * 100) / 100 }])),
    },
    amountConventions: { ...conventionCounts, column: amountConv ? amountConv.columnConvention : "us" },
    dateConvention: dateConv ? { ...dateConv, applied: dateConvApplied } : null,
    identity: {
      donorIdColumn: identity.donorIdCol || "",
      mergeReview: identity.mergeReview,
      householdCandidates: identity.householdCandidates,
      conflictedIds: identity.conflictedIds,
    },
    file: {
      rows: rows.length,                       // physical non-blank rows, counted ONCE at parse entry
      dollars: Math.round(fileDollars * 100) / 100,
      imported: dispositions.filter(d => d.disposition === "gift").length,
      donorOnly: dispositions.filter(d => d.disposition === "donor_only").length,
      skipped: dispositions.filter(d => d.disposition === "skipped").length,
      errored: dispositions.filter(d => d.disposition === "errored").length,
    },
  };
}

// ── BUILD-77 Part 5 — imported sustainers (the third state) ────────────────
// A sustainer who arrives by import has no Stripe subscription and never
// can (card credentials do not move between processors), so "recurring ==
// has a subscription object" made every one of them invisible. Detect the
// HISTORY: interval evidence (gifts clustered near 30 days at a stable
// amount) outranks the note; a note alone counts unless the intervals
// contradict it. Marks the donor `importedSustainer` with the historical
// amount + last gift so the reconnect flow can prefill both.
export function detectImportedSustainers(donors = [], gifts = []) {
  const byDonor = new Map();
  for (const g of gifts) {
    if (!byDonor.has(g.donorIndex)) byDonor.set(g.donorIndex, []);
    byDonor.get(g.donorIndex).push(g);
  }
  donors.forEach((d, i) => {
    // Pledge installments are CONTRACTUAL cadence — twelve monthly payments
    // of a capital pledge look exactly like a sustainer to interval math and
    // are nothing of the kind (a "reconnect your monthly gift" email to a
    // completed pledge would be wrong twice). The pledge marker outranks
    // sustainer inference.
    const raw = (byDonor.get(i) || []).filter(g => g.amount > 0);
    const gs = raw.filter(g => !detectNoteMarkers(g.notes).pledgePayment).sort((a, b) => a.date < b.date ? -1 : 1);
    const noteHits = gs.filter(g => detectNoteMarkers(g.notes).sustainerNote).length;
    let intervalMonthly = false, intervalContradicts = false;
    if (gs.length >= 4) {
      const iv = [];
      for (let k = 1; k < gs.length; k++) {
        const a = new Date(gs[k - 1].date + "T12:00:00Z"), b = new Date(gs[k].date + "T12:00:00Z");
        iv.push(Math.round((b - a) / 86400000));
      }
      const sorted = [...iv].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)];
      const amts = gs.map(g => g.amount).sort((a, b) => a - b);
      const amtMedian = amts[Math.floor(amts.length / 2)];
      const amtStable = gs.every(g => amtMedian > 0 && Math.abs(g.amount - amtMedian) / amtMedian <= 0.15);
      intervalMonthly = median >= 20 && median <= 40 && amtStable;
      intervalContradicts = median > 60;
    }
    // BUILD-80 Part 8 — a real sustainer often gives one-off gifts BESIDE
    // the monthly one; requiring every amount stable missed ten of them.
    // The MODAL amount's own gifts decide: 12+ occurrences of one amount at
    // a monthly cadence is a sustainer whether or not Frequency says so.
    let modalMonthly = false, modalAmount = null, modalLast = null;
    if (gs.length >= 12) {
      const byAmt = new Map();
      for (const g of gs) byAmt.set(g.amount, (byAmt.get(g.amount) || 0) + 1);
      const [amt, count] = [...byAmt.entries()].sort((x, y) => y[1] - x[1])[0];
      if (count >= 12) {
        const mg = gs.filter(g => g.amount === amt);
        const miv = [];
        for (let k = 1; k < mg.length; k++) {
          const a2 = new Date(mg[k - 1].date + "T12:00:00Z"), b2 = new Date(mg[k].date + "T12:00:00Z");
          miv.push(Math.round((b2 - a2) / 86400000));
        }
        const ms = [...miv].sort((x, y) => x - y);
        const mMed = ms[Math.floor(ms.length / 2)];
        if (mMed >= 20 && mMed <= 40) { modalMonthly = true; modalAmount = amt; modalLast = mg[mg.length - 1].date; }
      }
    }
    // The Frequency column's monthly claim counts like a note — unless the
    // pattern contradicts it, in which case the PATTERN wins and the stale
    // flag is shown ("file says monthly, gifts say yearly").
    const claim = d._freqMonthlyClaim, freqClaim = !!claim;
    delete d._freqMonthlyClaim;
    if (freqClaim && intervalContradicts && !modalMonthly && !intervalMonthly) {
      d.tags = [...new Set([...(Array.isArray(d.tags) ? d.tags : []), "stale-frequency"])];
      d.staleFrequency = true;
    }
    if (intervalMonthly || modalMonthly || ((noteHits >= 2 || (freqClaim && !d.staleFrequency)) && !intervalContradicts)) {
      const amts = gs.map(g => g.amount).sort((a, b) => a - b);
      d.importedSustainer = true;
      d.importedSustainerAmount = modalAmount != null ? modalAmount : (amts.length ? amts[Math.floor(amts.length / 2)] : null);
      d.importedSustainerLastGift = modalLast || (gs.length ? gs[gs.length - 1].date : null);
      // FIX-292: one gift of $1,000 is not $1,000 a month. With no monthly pattern in the gifts, a Recurring sheet's own amount and last charge win.
      if (!intervalMonthly && !modalMonthly && claim && claim.amount != null) { d.importedSustainerAmount = claim.amount; if (claim.lastCharge) d.importedSustainerLastGift = claim.lastCharge; }
    }
  });
  return donors;
}

export function groupTransactions(items = []) {
  const donors = [];
  const gifts = [];
  const idxByKey = new Map();
  for (const { key, donor, gift } of items) {
    let di = idxByKey.get(key);
    if (di === undefined) {
      di = donors.length;
      idxByKey.set(key, di);
      donors.push({ ...donor });
    } else {
      const canon = donors[di];
      if ((!canon.name || !String(canon.name).trim()) && donor.name) canon.name = donor.name;
      // BUILD-80 Part 6 — a person-form name outranks a household form for
      // display ("Janice Tran" over "The Tran Family"); ALL-CAPS/lower rows
      // never displace a mixed-case one (normalizeName already re-cased).
      else if (canon.name && donor.name) {
        const ck = matchNameKey(canon.name), dk2 = matchNameKey(donor.name);
        if (ck.household && !dk2.household && matchNamesCompatible(ck, dk2)) canon.name = donor.name;
      }
      if (donor.externalDonorId && !canon.externalDonorId) canon.externalDonorId = donor.externalDonorId;
      // IMPORT-2: A FOLDED ROW'S ID IS STILL AN ID THIS PERSON ANSWERS TO. Two
      // old ids folded into one person kept only the first, so a notes file
      // naming the second matched nobody. Every id is kept on the record.
      else if (donor.externalDonorId && canon.externalDonorId
               && donorIdKey(donor.externalDonorId) !== donorIdKey(canon.externalDonorId)) {
        const ids = Array.isArray(canon.externalDonorIds) && canon.externalDonorIds.length
          ? canon.externalDonorIds : [String(canon.externalDonorId)];
        if (!ids.some(x => donorIdKey(x) === donorIdKey(donor.externalDonorId))) ids.push(String(donor.externalDonorId));
        canon.externalDonorIds = ids;
      }
      if (Array.isArray(donor.tags) && donor.tags.length)
        canon.tags = [...new Set([...(canon.tags || []), ...donor.tags])];
      for (const k of ["email", "phone", "city", "state", "address", "zip", "notes", "owner"]) {
        if ((canon[k] == null || canon[k] === "") && donor[k]) canon[k] = donor[k];
      }
      // BUILD-77 Part 1 — safety flags OR across a donor's rows: one row
      // saying deceased makes the DONOR deceased, whichever row said it.
      if (donor.kind && !canon.kind) canon.kind = donor.kind;
      if (donor._estateOf && !canon._estateOf) canon._estateOf = donor._estateOf;
      for (const k of ["deceased", "doNotContact", "doNotSolicit", "doNotMail", "doNotEmail", "_activeColumnConflict", "_sawActiveColumn", "_freqMonthlyClaim"]) {
        if (donor[k]) canon[k] = true;
      }
      if (donor.status && !canon.status) canon.status = donor.status;
      if (donor.deceasedDate && !canon.deceasedDate) canon.deceasedDate = donor.deceasedDate;
      // BUILD-78 — donor custom values: first non-blank per key wins across
      // the donor's rows (a donor-level column is constant per donor; when a
      // messy file disagrees with itself, the earliest row is kept).
      if (donor.customFields) canon.customFields = { ...donor.customFields, ...(canon.customFields || {}) };
    }
    if (gift) gifts.push({ ...gift, donorIndex: di });
  }
  return { donors, gifts, idxByKey };
}
