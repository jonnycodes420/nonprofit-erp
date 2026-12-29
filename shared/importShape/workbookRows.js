// shared/importShape/workbookRows.js · a workbook's rows: gifts linked to donors, duplicates, pledges, recurring, reconciliation.
//
// SPLIT-5: moved VERBATIM from shared/importShape.js, which stays as the index. Nothing in it changed.
import { parseExclusionValue } from "../customFieldShape.js";
import { readDoNot } from "../doNotWords.js";
import { parseBirthday } from "../birthday.js";
import { normalizeName } from "./headers.js";
import { isDueHeader, isPledgedOnHeader, pledgedOnLine } from "../pledgeDates.js";
import { whoAtEmail, atOneEmail } from "../sheetRead/oneEmail.js";   // FIX-152
import { normalizeEmail, emailIdentity, matchNameKey, matchNamesCompatible, surelySamePerson } from "./cells.js";
import { wealthScoreOf, wealthScreenOf, parseBoolFlag } from "./flags.js";
import { detectNoteMarkers, noteSaysDonorDied, resolveDonorIdentity } from "./people.js";
import { fundNameFromCell, classifyGiftType } from "./giftWords.js";
import { donorIdKey, normalizeIdCell, normalizeMoneyCell, normalizeDateCell, inferDateConventionCells } from "./workbookCells.js";
import { buildStandardMapping } from "./workbookFields.js";

// ── Part 2 — THE JOIN ──────────────────────────────────────────────────────
// linkWorkbookGifts(donors, giftItems, opts) — the workbook-wide link.
//  * The donors sheet is the source of record: EVERY donor row is a donor,
//    gifts or none (prospects get records).
//  * Donor ID first, then email, then name — per GIFT ROW, so a legacy sheet
//    with only an ID column still links, and a gift sheet with emails links
//    the rows an ID typo orphaned.
//  * An orphan (matches nothing, and the row carries no name/email of its
//    own) is REFUSED with its sheet, row and id — never a donor named after
//    an ID, never silently dropped.
export function linkWorkbookGifts(donors = [], giftItems = [], opts = {}) {
  const byId = new Map(), byEmail = new Map(), byName = new Map();
  donors.forEach((d, i) => {
    // a folded duplicate's id must land its gifts on the SURVIVING record —
    // index every id the row carries (externalDonorIds after a dedup pass).
    const ids = Array.isArray(d.externalDonorIds) && d.externalDonorIds.length
      ? d.externalDonorIds : [d.externalDonorId ?? d._donorId];
    for (const one of ids) {
      const idk = donorIdKey(one);
      if (idk && !byId.has(idk)) byId.set(idk, i);
    }
    const em = String(d.email || "").toLowerCase().trim();
    if (em) { if (!byEmail.has(em)) byEmail.set(em, []); byEmail.get(em).push({ names: [nameAt(d)], i }); }
    const nk = matchNameKey(d.name || "");
    if (nk.key && !byName.has(nk.key)) byName.set(nk.key, i);
  });
  const outDonors = donors.slice();
  const gifts = [];
  const refusedOrphans = [];
  const minimalByKey = new Map(), madeAt = new Map();   // madeAt: the people made from gift rows, by email
  let matchedById = 0, matchedByEmail = 0, matchedByName = 0, newDonors = 0, skippedNoGift = 0;
  for (const item of giftItems) {
    if (!item || !item.gift) { skippedNoGift++; continue; }
    let di;
    const idk = donorIdKey(item.donorId);
    if (idk !== "" && byId.has(idk)) { di = byId.get(idk); matchedById++; }
    if (di === undefined) {
      // FIX-152: the person at the email the row's name fits. A close name is theirs too: this screen asks nothing
      const em = String(item.email || "").toLowerCase().trim(), at = byEmail.get(em), w = at && whoAtEmail(at, item.name || "");
      if (w && w.who) { di = w.who.i; matchedByEmail++; }
      else if (w && w.is === "nobody") {
        refusedOrphans.push({ sheet: item.sheet || "", line: item.line || null, id: item.donorId || "",
          dollars: item.gift.amount, reason: `only an email, and ${at.length} people in this file share it: ${at.map(x => donors[x.i].name).join(" and ")}` });
        continue;
      }
    }
    if (di === undefined) {
      const nk = matchNameKey(item.name || ""), em = String(item.email || "").toLowerCase().trim(), i = nk.key ? byName.get(nk.key) : undefined;
      // ruled out at the email ("Mr. John Vale" beside "Mrs. John Vale") is never let back in by the name
      if (i !== undefined && !(em && String(donors[i].email || "").toLowerCase().trim() === em)) { di = i; matchedByName++; }
    }
    if (di === undefined) {
      const em = String(item.email || "").toLowerCase().trim(), alone = em && madeAt.get(em) ? whoAtEmail(madeAt.get(em), item.name || "") : null;
      const minKey = alone && alone.who ? alone.who.key : em ? `${em}|${gifts.length}` : matchNameKey(item.name || "").key;
      if (alone && alone.is === "nobody") {
        refusedOrphans.push({ sheet: item.sheet || "", line: item.line || null, id: item.donorId || "",
          dollars: item.gift.amount, reason: `only an email, and ${madeAt.get(em).length} people in this file share it: ${madeAt.get(em).map(x => x.names[0]).join(" and ")}` });
        continue;
      }
      if (!minKey) {
        refusedOrphans.push({ sheet: item.sheet || "", line: item.line || null, id: item.donorId || "",
          dollars: item.gift.amount, reason: "no matching donor — the id matches nothing on any sheet and the row carries no name or email" });
        continue;
      }
      if (minimalByKey.has(minKey)) di = minimalByKey.get(minKey);
      else {
        di = outDonors.length;
        const md = { name: item.name || "", email: item.email || "", stage: "prospect" };
        if (!md.name) { md.name = `Unnamed donor (${item.sheet || "gifts"} line ${item.line || "?"})`; md.tags = ["needs-name"]; }
        outDonors.push(md);
        minimalByKey.set(minKey, di);
        if (em) madeAt.set(em, [...(madeAt.get(em) || []), { names: [item.name || ""], key: minKey }]);
        newDonors++;
      }
    }
    gifts.push({ ...item.gift, donorIndex: di });
  }
  return { donors: outDonors, gifts, refusedOrphans,
           matchedById, matchedByEmail, matchedByName, newDonors, skippedNoGift,
           matchedGifts: matchedById + matchedByEmail + matchedByName };
}

// ── Part 2 / verification 3 — duplicate PEOPLE on the donors sheet fold
// through a review list. BUILD-80's identity order, applied to one-row-per-
// donor data: distinct IDs stay distinct people UNLESS a stronger key (same
// email with compatible names, same phone with compatible names) says they
// are one person twice. Never name-only across distinct IDs. Returns the
// surviving donor list, an index map (original → surviving), and the review
// list with every fold's reason — the UNDO surface.
// a person's name here, its title, middle name and suffix from columns of their own beside it; and FIX-152's rule that Mr. and Mrs. are two
const nameAt = d => ({ name: d.name || "", title: d.salutation, middle: d.middleName, suffix: d.suffix });
// (Mr. and Mrs. as the names are written: a Title column that contradicts itself beside one full name is far more often one person typed twice)
const twoAt = (a, b) => atOneEmail({ ...nameAt(a), title: null }, { ...nameAt(b), title: null }) === "different";
const NO_MARKS = ["doNotContact", "doNotSolicit", "doNotMail", "doNotEmail"];
export function resolveDonorSheetDuplicates(donors = []) {
  const parent = donors.map((_, i) => i);
  const find = x => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const folds = [];
  const union = (a, b, reason) => {
    const ra = find(a), rb = find(b);
    if (ra === rb) return;
    const keep = Math.min(ra, rb), fold = Math.max(ra, rb);
    parent[fold] = keep;
    folds.push({ surviving: keep, folded: fold, reason });
  };
  const phoneKey = v => { const d = String(v || "").replace(/\D/g, ""); return d.length >= 7 ? d.slice(-10) : ""; };
  const byEmail = new Map(), byPhone = new Map();
  donors.forEach((d, i) => {
    const mk = matchNameKey(d.name || "");
    const em = emailIdentity(d.email);
    if (em) {
      const list = byEmail.get(em) || [];
      const hit = list.find(e => !mk.key || !e.mk.key || (matchNamesCompatible(e.mk, mk) && !twoAt(donors[e.i], d)));   // FIX-152: Mr. and Mrs. are two
      if (hit) union(hit.i, i, `same email ${em}`);
      else { list.push({ i, mk }); byEmail.set(em, list); }
    }
    for (const p of [phoneKey(d.phone), phoneKey(d.mobile)]) {
      if (!p) continue;
      const list = byPhone.get(p) || [];
      const hit = list.find(e => mk.key && e.mk.key && matchNamesCompatible(e.mk, mk) && !twoAt(donors[e.i], d));
      if (hit) union(hit.i, i, `same phone …${p.slice(-4)} and a compatible name`);
      else { list.push({ i, mk }); byPhone.set(p, list); }
    }
  });
  // assemble: surviving donor absorbs the folded rows' ids/emails; gifts
  // posted to EITHER external id land on the survivor.
  const rootSet = new Map();  // root → surviving output index
  const out = [], indexMap = new Array(donors.length), review = [], notMarked = [];
  donors.forEach((d, i) => {
    const r = find(i);
    if (!rootSet.has(r)) { rootSet.set(r, out.length); out.push({ ...donors[r], externalDonorIds: [] }); }
    const oi = rootSet.get(r);
    indexMap[i] = oi;
    const surv = out[oi];
    const xid = d.externalDonorId ?? d._donorId;
    if (xid && !surv.externalDonorIds.includes(String(xid))) surv.externalDonorIds.push(String(xid));
    if (i !== r) {
      if (!surv.email && d.email) surv.email = d.email;
      if (!surv.phone && d.phone) surv.phone = d.phone;
      // FIX-138: the kept row takes the folded row's marks (ledger.js does the same for a file with no sheets). A no is always kept.
      // "Deceased" only when the two rows are surely one person; if not, it's named to check (exclusionSummary.toCheck).
      for (const k of NO_MARKS) if (d[k]) surv[k] = true;
      if (d.deceased && !surv.deceased) {
        if (surelySamePerson(surv, d)) { surv.deceased = true; if (d.deceasedDate) surv.deceasedDate = d.deceasedDate; }
        else notMarked.push({ inFile: String(d.name || ""), here: String(surv.name || "") });
      }
    }
  });
  // BUILD-83 FIX — the review list is written in the shape the PERSIST path
  // takes (BUILD-80 Part 6.2): one row per surviving donor, `folded` an ARRAY
  // of the identities that folded into them, each carrying the source id and
  // (filled in by the submission builder) the gift ids that came with it — the
  // undo creates the split donor and moves exactly those gifts back. The
  // BUILD-82 shape sent `folded` as a bare STRING, which the server's
  // `Array.isArray(m.folded)` guard skipped with a `continue`, so 266 folds
  // were performed with no undo record and the screen said "0 merges logged".
  const byRoot = new Map();
  for (const f of folds) {
    const survivingIdx = f.surviving;
    if (!byRoot.has(survivingIdx)) byRoot.set(survivingIdx, []);
    byRoot.get(survivingIdx).push({
      label: donors[f.folded].name || donors[f.folded].email || `row ${f.folded}`,
      via: f.reason,
      rows: 1,
      externalDonorId: String(donors[f.folded].externalDonorId ?? donors[f.folded]._donorId ?? ""),
      giftIds: [],                       // filled by buildWorkbookSubmission
    });
  }
  for (const [survivingIdx, foldedList] of byRoot) {
    review.push({
      surviving: donors[survivingIdx].name || donors[survivingIdx].email || `row ${survivingIdx}`,
      survivingEmail: donors[survivingIdx].email || "",
      survivingId: String(donors[survivingIdx].externalDonorId ?? donors[survivingIdx]._donorId ?? ""),
      folded: foldedList,
      // kept flat for the screen, which shows one line per folded identity
      foldedId: foldedList[0].externalDonorId,
      reason: foldedList[0].via,
    });
  }
  return { donors: out, indexMap, review, notMarked, foldedRows: donors.length - out.length };
}

// ── THE GIFT-ROW BUILDER FOR A WORKBOOK SHEET — every cell through the
// typed seams, every row exactly one disposition, cents preserved. Returns
// { items, refusals, routed, flags, convention, report } where items feed
// linkWorkbookGifts and refusals/routed are itemised by sheet+line for the
// Part 6 skip-reason download.
export function buildWorkbookGiftRows(sheet, opts = {}) {
  const { headers = [], rows = [], typedRows = [], rowLines = [], name: sheetName = "" } = sheet;
  const auto = buildStandardMapping(headers, rows, "gift");
  const mapping = { ...auto.mapping, ...(opts.mappingOverrides || {}) };
  for (const [h, k] of Object.entries(mapping)) if (!k) delete mapping[h];
  const col = key => Object.keys(mapping).find(h => mapping[h] === key) || "";
  const amountCol = col("amount"), dateCol = col("date"), idCol = col("donorId"),
        typeCol = col("type"), fundCol = col("fund"), campaignCol = col("campaign"),
        payCol = col("paymentMethod"), notesCol = col("notes"), extIdCol = col("externalId"),
        nameCol = col("donorName"), emailCol = col("donorEmail"),
        softCol = col("softCreditTo"), pledgeCol = col("pledgeId"), receiptCol = col("receipt");

  // per-SHEET date convention (Part 3.2): the text cells of THIS sheet vote.
  const dateCells = rows.map((r, i) => {
    const t = typedRows[i];
    return t && t[dateCol] !== undefined ? t[dateCol] : r[dateCol];
  });
  const convention = inferDateConventionCells(dateCells);
  const dayFirst = convention.convention === "dmy";

  // id-column padding probe: any text id with a leading zero means numeric
  // siblings LOST theirs (Part 3.3's note).
  const siblingsZeroPadded = idCol ? rows.some(r => /^0\d+$/.test(String(r[idCol] ?? "").trim())) : false;

  const items = [];
  const refusals = [];   // [{sheet, line, reason, detail, dollars}]
  const routed = { pledges: [], softCredits: [], inKind: [], refunds: [], reversals: [] };
  const flags = [];      // [{sheet, line, kind, text}] — imported but flagged (percent reads)
  const columnNotes = [];
  if (siblingsZeroPadded && idCol) columnNotes.push(`Numeric ids in “${idCol}” lost their leading zeros to the spreadsheet — matched by value, originals kept where the cell was text`);
  let builtGifts = 0, dollarsIn = 0, floatNoiseRows = 0;

  rows.forEach((row, i) => {
    const line = rowLines[i] || i + 2;
    const typed = typedRows[i] || {};
    const cellOf = h => (typed[h] !== undefined ? typed[h] : row[h]);
    const idv = idCol ? normalizeIdCell(cellOf(idCol), { siblingsZeroPadded }) : { value: null };
    const donorId = idv.value || "";
    const email = emailCol ? String(row[emailCol] || "").trim() : "";
    const dname = nameCol ? String(row[nameCol] || "").trim() : "";
    const base = { sheet: sheetName, line, donorId, email, name: dname };

    const m = normalizeMoneyCell(cellOf(amountCol), opts);
    if (m.refuse) {
      refusals.push({ ...base, reason: m.refuse, detail: m.warn, formula: m.formula || undefined });
      return;
    }
    if (m.blank) { refusals.push({ ...base, reason: "no_amount", detail: "amount cell is blank" }); return; }
    if (m.value == null) { refusals.push({ ...base, reason: "unreadable_amount", detail: m.warn || `couldn't read amount '${row[amountCol] ?? ""}'` }); return; }

    const typeRaw = typeCol ? String(row[typeCol] || "") : "";
    const cls = classifyGiftType(typeRaw);
    const dollars = m.value;

    if (m.value < 0 || cls.kind === "refund" || cls.kind === "reversal") {
      if (m.value >= 0 && cls.kind === "reversal") { routed.reversals.push({ ...base, dollars, detail: "reversal with a POSITIVE amount — a human must decide" }); return; }
      routed.refunds.push({ ...base, dollars, type: typeRaw });
      return;
    }
    if (cls.kind === "pledge") { routed.pledges.push({ ...base, dollars, detail: "pledge commitment — on the record, never in totals" }); return; }
    if (cls.kind === "soft_credit") { routed.softCredits.push({ ...base, dollars }); return; }
    if (cls.kind === "in_kind") { routed.inKind.push({ ...base, dollars, description: notesCol ? row[notesCol] : "" }); return; }
    if (m.value === 0) { refusals.push({ ...base, reason: "zero_amount", detail: "amount is $0" }); return; }

    const d = normalizeDateCell(cellOf(dateCol), { dayFirst, currentYear: opts.currentYear });
    if (!d.value) {
      refusals.push({ ...base, reason: "unreadable_date", detail: d.warn || `couldn't read date '${row[dateCol] ?? ""}'`, dollars });
      return;
    }
    if (m.flag) flags.push({ ...base, kind: m.flag.kind, text: m.flag.text, dollars });
    if (m.floatNoise) floatNoiseRows++;

    // BUILD-88a A.7 — the workbook mapper has DETECTED Fund and Payment Method
    // since BUILD-82 and then buried them: the fund went into a notes string
    // ("Fund: Building") and the payment method stood in for the gift TYPE
    // when no type column existed. Both are standard fields with standard
    // columns; they travel as fields now, and the server writes them.
    const gift = {
      amount: dollars,                      // decimal dollars — the server's toCents seam keeps the pennies
      date: d.value,
      type: typeRaw ? typeRaw.toLowerCase() : "cash",
      campaign: campaignCol ? String(row[campaignCol] || "") : "",
      fund: (fundCol && fundNameFromCell(row[fundCol])) || undefined,
      paymentMethod: payCol && row[payCol] ? String(row[payCol]).trim() || undefined : undefined,
      notes: [notesCol ? String(row[notesCol] || "") : "",
              receiptCol && row[receiptCol] ? `Receipt ${row[receiptCol]}` : "",
              pledgeCol && row[pledgeCol] ? `on pledge ${row[pledgeCol]}` : "",
              softCol && row[softCol] ? `soft credit to ${row[softCol]}` : ""].filter(Boolean).join(" · "),
      externalId: extIdCol ? (String(row[extIdCol] || "").trim() || undefined) : undefined,
    };
    dollarsIn += dollars;
    builtGifts++;
    items.push({ ...base, gift });
  });

  return { items, refusals, routed, flags, convention, mapping, columnNotes,
           report: { sheet: sheetName, giftRows: rows.length, builtGifts,
                     dollarsIn: Math.round(dollarsIn * 100) / 100,
                     refused: refusals.length, floatNoiseRows,
                     routedCounts: Object.fromEntries(Object.entries(routed).map(([k, v]) => [k, v.length])) } };
}

// ── Part 5 — PLEDGES ARE COMMITMENTS, NEVER CASH ───────────────────────────
export function extractWorkbookPledges(sheet, opts = {}) {
  const { headers = [], rows = [], typedRows = [], rowLines = [] } = sheet;
  const find = re => headers.find(h => re.test(String(h))) || "";
  const idCol = find(/pledge\s*(id|#|no)/i);
  // IMPORT-13: the person's ID, name and email are three columns, never one. A "Donor Name" read as an ID
  // named nobody, so the preview promised Wanda's $900 pledge and the write recorded 0.
  const nameCol = headers.find(h => /name/i.test(String(h)) && !/pledge|campaign|fund|appeal/i.test(String(h))) || "";
  const emailCol = find(/e-?mail/i);
  const donorCol = headers.find(h => /constituent|donor|account|^id$/i.test(String(h)) && h !== nameCol && h !== emailCol && h !== idCol) || "";
  const dateCol = find(/pledge\s*date|^date$/i);
  const dueCol = headers.find(isDueHeader) || "", promised = isPledgedOnHeader(dateCol);   // FIX-91
  const totalCol = find(/total\s*pledged|pledge\s*amount|^amount$/i);
  const paidCol = find(/paid\s*to\s*date|^paid$/i);
  const installCol = find(/installment/i);
  const statusCol = find(/status/i);
  const pledges = [], refusals = [];
  rows.forEach((row, i) => {
    const typed = typedRows[i] || {};
    const cellOf = h => (typed[h] !== undefined ? typed[h] : row[h]);
    const line = rowLines[i] || i + 2;
    const total = normalizeMoneyCell(cellOf(totalCol), opts);
    if (total.value == null || total.value <= 0) { refusals.push({ sheet: sheet.name, line, reason: "unreadable_amount", detail: total.warn || "no pledged amount" }); return; }
    const paid = normalizeMoneyCell(cellOf(paidCol), opts);
    const d = normalizeDateCell(cellOf(dateCol), opts);
    pledges.push({
      externalId: String(row[idCol] || "").trim() || undefined,
      donorExternalId: donorCol ? normalizeIdCell(cellOf(donorCol)).value || "" : "",
      donorName: nameCol ? String(row[nameCol] || "").trim() : "",
      donorEmail: emailCol ? String(row[emailCol] || "").trim().toLowerCase() : "",
      date: d.value || null,
      // FIX-91: due on the due column's day. A day it was promised is that, and is no due date.
      dueDate: dueCol ? normalizeDateCell(cellOf(dueCol), opts).value || null : null,
      ...(dueCol || promised ? { dueStated: true } : {}), ...(promised && d.value ? { pledgedOn: d.value } : {}),
      amount: total.value,
      paidToDate: paid.value || 0,
      installments: installCol ? parseInt(row[installCol]) || null : null,
      status: /fulfilled|complete|paid/i.test(String(row[statusCol] || "")) ? "fulfilled" : "open",
    });
  });
  const totalPledged = Math.round(pledges.reduce((s, p) => s + p.amount, 0) * 100) / 100;
  const undated = pledges.filter(p => p.dueStated && !p.dueDate).length;
  return { pledges, refusals, totalPledged, undated, dateLine: promised ? pledgedOnLine(dateCol, dueCol) : null };
}

// ── Part 5 — RECURRING → THE BUILD-77 SUSTAINER STATES ─────────────────────
// Failed + a last charge 3–6 months back = the RECOVERY list (they didn't
// leave; their card did). Active + a stale last charge = a claim the gift
// PATTERN gets to overrule (the stale flag is shown either way).
export function extractWorkbookRecurring(sheet, opts = {}) {
  const { headers = [], rows = [], typedRows = [], rowLines = [] } = sheet;
  const anchor = opts.anchorDate ? new Date(opts.anchorDate + "T12:00:00Z") : new Date();
  const find = re => headers.find(h => re.test(String(h))) || "";
  const idCol = find(/constituent|donor|account|^id$/i);
  const freqCol = find(/frequency|freq/i);
  const amtCol = find(/amount/i);
  const lastCol = find(/last\s*charge|last\s*payment/i);
  const statusCol = find(/status/i);
  const cardCol = find(/card/i);
  const claims = [];
  rows.forEach((row, i) => {
    const typed = typedRows[i] || {};
    const cellOf = h => (typed[h] !== undefined ? typed[h] : row[h]);
    const id = normalizeIdCell(cellOf(idCol)).value;
    if (!id) return;
    const amt = normalizeMoneyCell(cellOf(amtCol), opts);
    const last = normalizeDateCell(cellOf(lastCol), opts);
    const status = String(row[statusCol] || "").trim().toLowerCase();
    const daysSince = last.value ? Math.round((anchor - new Date(last.value + "T12:00:00Z")) / 86400000) : null;
    const freqRaw = String(row[freqCol] || "").trim();
    const monthly = /^m(onthly)?$|every\s*month|^12\s*\/\s*yr/i.test(freqRaw);
    const c = { donorExternalId: id, line: rowLines[i] || i + 2,
      frequency: freqRaw, monthly, amount: amt.value, lastCharge: last.value || null,
      status, cardOnFile: cardCol ? String(row[cardCol] || "") : "", daysSince };
    if (/failed|declined|past.?due/.test(status) && daysSince != null && daysSince >= 60 && daysSince <= 200) {
      c.recovery = true;   // failed 3–6 months back: recoverable — the reconnect surface
    } else if (/active|current|ok/.test(status) && daysSince != null && daysSince >= 100) {
      c.staleClaim = true; // "Active" with no charge for 3.5+ months — the pattern wins
    }
    claims.push(c);
  });
  return { claims,
           recovery: claims.filter(c => c.recovery),
           stale: claims.filter(c => c.staleClaim) };
}

// ── Part 6 — the workbook reconciliation: per sheet and once for the whole
// workbook. "In your file" is the sum of gift rows across the gift sheets
// AFTER Part 1.3 (subtotal/note rows are never counted), and every row is
// imported, refused (by reason) or routed (by kind) — the two-axis invariant
// from BUILD-78 applied at workbook scale.
export function reconcileWorkbook(sheetReports = []) {
  const total = { rowsInFile: 0, imported: 0, refused: 0, routed: 0 };
  const perSheet = sheetReports.map(r => {
    const routedN = Object.values(r.routedCounts || {}).reduce((s, n) => s + n, 0);
    const acc = { sheet: r.sheet, rowsInFile: r.giftRows, imported: r.builtGifts, refused: r.refused, routed: routedN,
                  balanced: r.giftRows === r.builtGifts + r.refused + routedN };
    total.rowsInFile += acc.rowsInFile; total.imported += acc.imported; total.refused += acc.refused; total.routed += acc.routed;
    return acc;
  });
  return { perSheet, workbook: { ...total, balanced: total.rowsInFile === total.imported + total.refused + total.routed } };
}

// ── BUILD-82 — THE WORKBOOK DONOR BUILDER. Every donors-sheet row becomes a
// donor. Standard fields land whole (Part 4.2), exclusion columns route to
// the flag family (a date in a Deceased column is a death date, not FALSE),
// notes go through the BUILD-77 marker family, and the Part 3.5 signals
// (hidden rows, fill colours, comments) apply ONLY as the user answered —
// detected always, acted on never without a decision.
//   signalAnswers: { hidden_rows: "legend"|"import"|"skip",
//                    filled_rows: "legend"|"import"|"skip",
//                    comments: "route"|"ignore" }
export function buildWorkbookDonors(sheet, mapping, opts = {}) {
  const { rows = [], typedRows = [], rowLines = [], meta = {} } = sheet;
  const answers = opts.signalAnswers || {};
  const legend = opts.legend || [];
  // BUILD-83 Part 1.3 — decisions come from the SIGNALS the user actually
  // answered, keyed by signal id, so one prompt's answer can never leak onto
  // another's rows. Each signal already knows its own row list (data rows only).
  const signals = (opts.signals || []).filter(s => !s.sheet || s.sheet === sheet.name);
  const answerOf = s => answers[s.id] !== undefined ? answers[s.id] : (s.defaultAnswer || null);
  const skipRows = new Set();              // line → skipped by choice, with its reason
  const skipReason = new Map();
  const deceasedFromHidden = new Set();
  const noContactFromFill = new Set();
  const flagFromFill = new Map();          // line → colour note
  const noteFromFill = new Map();          // line → colour note (import-as-normal on an unnamed colour)
  let commentsRouted = false;
  const legendMeans = (text, re) => !!(text && re.test(text));
  for (const s of signals) {
    const a = answerOf(s);
    if (s.kind === "hidden_rows") {
      if (a === "skip") for (const r of s.rows) { skipRows.add(r); skipReason.set(r, "hidden_row_skipped_by_choice"); }
      else if (a === "legend" && legendMeans(s.legendText, /deceased/i)) for (const r of s.rows) deceasedFromHidden.add(r);
    } else if (s.kind === "filled_rows") {
      if (a === "skip") for (const r of s.rows) { skipRows.add(r); skipReason.set(r, "highlighted_row_skipped_by_choice"); }
      else if (a === "legend" && legendMeans(s.legendText, /do not contact|do-not-contact|dnc/i)) for (const r of s.rows) noContactFromFill.add(r);
      else if (a === "flag") for (const r of s.rows) flagFromFill.set(r, s.colourName);
      // Part 1.2 — an unnamed colour imported as normal still lands on the row
      // as a note, so the fact the sheet carried it is never lost.
      else if (!s.legendText) for (const r of s.rows) noteFromFill.set(r, s.colourName);
    } else if (s.kind === "comments") {
      commentsRouted = a === "route";
    }
  }
  const commentByRow = new Map();
  for (const c of (meta.comments || [])) commentByRow.set(c.row, c.text);

  const col = key => Object.keys(mapping).find(h => mapping[h] === key) || "";
  const donors = [], skippedByChoice = [], warnings = [];
  const noteMentions = [];
  const applyNoteFlags = opts.noteFlags === "apply";
  const excl = { deceased: 0, doNotMail: 0, doNotSolicit: 0, doNotEmail: 0, doNotContact: 0,
                 fromHidden: 0, fromFill: 0, fromComments: 0, fromNotes: 0, rows: new Set() };

  rows.forEach((row, i) => {
    const line = rowLines[i] || i + 2;
    const typed = typedRows[i] || {};
    const get = key => { const h = col(key); return h ? String(row[h] ?? "").trim() : ""; };
    const cellOf = key => { const h = col(key); return h ? (typed[h] !== undefined ? typed[h] : row[h]) : null; };

    // rows the user chose to SKIP — counted, listed, gone
    if (skipRows.has(line)) {
      skippedByChoice.push({ line, reason: skipReason.get(line) || "skipped_by_choice" });
      return;
    }

    const d = { _line: line };
    // BUILD-84 P0-2 — the ONE nameability test. An organization column makes
    // the organization the donor; a person on the same row is the contact.
    const _person = normalizeName([get("_firstName"), get("_lastName")].filter(Boolean).join(" ") || get("name")) || "";
    const _ident = resolveDonorIdentity({ name: _person, organization: get("organization"), email: get("email") });
    d.name = _ident.hasName ? _ident.displayName : "";
    if (_ident.contactName) d.contactName = _ident.contactName;
    if (_ident.nameable) d.kind = _ident.kind === "person" ? "person" : _ident.kind;
    for (const k of ["middleName", "suffix", "salutation", "spouse", "householdId", "email", "email2",
                     "phone", "mobile", "address1", "address2", "city", "state", "zip", "country",
                     "donorType", "status", "notes", "owner"]) {
      const v = get(k);
      if (v) d[k] = v;
    }
    if (d.address1) { d.address = d.address1; delete d.address1; }
    { const _ws = wealthScreenOf({ rating: get("wealthRating"), capacity: get("wealthCapacity"), date: get("wealthDate"),
        headers: [col("wealthRating"), col("wealthCapacity"), col("wealthDate")] });
      if (_ws) d.wealthScreen = _ws; }
    { const _w = wealthScoreOf(get("wealthScore")); if (_w) d.wealthScore = _w; }   // WEALTH-1
    { const _bc = cellOf("birthday");
      const _bd = _bc == null || _bc === "" ? null : parseBirthday(_bc);
      if (_bd) d.birthday = _bd; }
    { const _ab = get("aboutThem"); if (_ab) d.aboutThem = String(_ab).trim().slice(0, 500); }   // DATES-1
    const xid = get("donorId");
    if (xid) d.externalDonorId = xid;
    if (d.email) { const { value } = normalizeEmail(d.email); d.email = value || d.email; }

    // aggregate history columns
    const total = get("total");
    if (total) { const m = normalizeMoneyCell(cellOf("total")); if (m.value != null) d.total = m.value; }
    const lg = cellOf("lastGift");
    if (lg !== null && lg !== "") { const dd = normalizeDateCell(lg, opts); if (dd.value) d.lastGift = dd.value; }
    const fg = cellOf("firstGift");
    if (fg !== null && fg !== "") { const dd = normalizeDateCell(fg, opts); if (dd.value) d.firstGift = dd.value; }
    const gc = get("gifts");
    if (gc) d.gifts = parseInt(gc) || null;

    // ── the flag family ──
    const mark = (flag, source) => {
      if (d[flag]) return;
      d[flag] = true;
      excl[flag] = (excl[flag] || 0) + 1;
      excl.rows.add(line);
      if (source) excl[source] = (excl[source] || 0) + 1;
    };
    // Deceased column: X/yes → deceased; a DATE is a death date, which is the
    // strongest yes there is (parseBoolFlag alone read the 49 dated cells as
    // FALSE — calling the dead alive is the worst false negative in the file).
    // FIX-138: every column mapped to a mark is read, not the first one, and a cell that names a mark ("Do not e-mail") is that mark.
    for (const h of Object.keys(mapping)) {
      const key = mapping[h];
      if (!["deceased", "deceasedDate", ...NO_MARKS].includes(key)) continue;
      const text = String(row[h] ?? "").trim(), cell = typed[h] !== undefined ? typed[h] : row[h];
      if (!text && (cell == null || String(cell).trim() === "")) continue;
      const says = parseExclusionValue(text).flags, dead = key === "deceased" || key === "deceasedDate";
      for (const flag of Object.keys(says)) if (dead || flag === "deceased") mark(flag);
      if (!dead) {   // FIX-153: read by the everyday screen's own rule, so one file gives the same marks on both
        const day = !/^\d{1,3}$/.test(text) && !!normalizeDateCell(cell, opts).value;
        for (const flag of readDoNot(key, text, parseBoolFlag(text) || day).marks) if (NO_MARKS.includes(flag)) mark(flag);
        continue;
      }
      if (parseBoolFlag(cell)) { mark("deceased"); continue; }
      const dd = normalizeDateCell(cell, opts);
      if (dd.value) { mark("deceased"); d.deceasedDate = d.deceasedDate || dd.value; }
      else if (/^(19|20)\d\d$/.test(text)) mark("deceased");   // a year alone: they died, and the day isn't known
    }
    if (d.status) {
      const pe = parseExclusionValue(d.status);
      if (pe.flags.deceased) mark("deceased");
      if (pe.flags.doNotSolicit) mark("doNotSolicit");
      if (pe.flags.doNotContact) mark("doNotContact");
    }
    // IMPORT-8 · FREE TEXT NEVER SETS A FLAG ON ITS OWN. A note that reads
    // like one is listed ("12 notes mention deceased or do not contact;
    // nothing was changed") and applied only when she says so (noteFlags:
    // "apply", the summary's checkbox).
    if (d.notes) {
      const nm = detectNoteMarkers(d.notes);
      const says = ["deceased", "doNotSolicit", "doNotContact", "doNotMail", "doNotEmail"].filter(k => nm[k]);
      if (says.length) noteMentions.push({ line, name: d.name, note: String(d.notes).slice(0, 200), flags: says, from: "notes" });
      if (applyNoteFlags) {
        const own = nm.deceased && noteSaysDonorDied(d.notes, d.name);   // FIX-138: "Husband passed away" is not about the donor
        if (own) { mark("deceased", "fromNotes"); if (nm.deceasedDate && !d.deceasedDate) d.deceasedDateText = nm.deceasedDate; }
        // a bequest alone sets "do not solicit" only because it was read as an estate
        if (nm.doNotSolicit && (own || !nm.deceased || detectNoteMarkers(d.notes.replace(/bequest/gi, " ")).doNotSolicit)) mark("doNotSolicit", "fromNotes");
        if (nm.doNotContact) mark("doNotContact", "fromNotes");
        if (nm.doNotMail) mark("doNotMail", "fromNotes");
        if (nm.doNotEmail) mark("doNotEmail", "fromNotes");
      }
    }
    // Part 3.5 — only as answered, never silently
    if (deceasedFromHidden.has(line)) mark("deceased", "fromHidden");
    if (noContactFromFill.has(line)) mark("doNotContact", "fromFill");
    if (flagFromFill.has(line)) {
      d.tags = [...new Set([...(Array.isArray(d.tags) ? d.tags : []), `shaded-${String(flagFromFill.get(line)).replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`])];
      d.notes = [d.notes, `[shaded ${flagFromFill.get(line)} in the file]`].filter(Boolean).join(" \u00b7 ");
    } else if (noteFromFill.has(line)) {
      d.notes = [d.notes, `[shaded ${noteFromFill.get(line)} in the file]`].filter(Boolean).join(" \u00b7 ");
    }
    if (commentsRouted && commentByRow.has(line)) {
      const txt = commentByRow.get(line);
      const dec = /deceas|passed away|\bd\.\s*\d{4}/i.test(txt), own = dec && noteSaysDonorDied(txt, d.name, { signed: true }), dnc = !own && /do not (call|contact|mail|solicit)/i.test(txt);
      if (dec || dnc) noteMentions.push({ line, name: d.name, note: String(txt).slice(0, 200), flags: [dec && "deceased", dnc && "doNotContact"].filter(Boolean), from: "comment" });
      if (applyNoteFlags && own) { mark("deceased", "fromComments"); }
      else if (applyNoteFlags && dnc) { mark("doNotContact", "fromComments"); }
      d.notes = [d.notes, `[cell comment] ${txt}`].filter(Boolean).join(" · ");
    }
    if (get("board") && parseBoolFlag(get("board"))) d.board = true;

    // custom-field raw values decided in the mapper ride separately (the UI
    // attaches customFields per its decisions — this builder only does
    // standard + flags).
    donors.push(d);
  });
  const { rows: exclRowSet, ...exclCounts } = excl;
  return { donors, skippedByChoice, warnings, noteMentions,
           exclusionSummary: { ...exclCounts, total: exclRowSet.size, noteMentions: noteMentions.length, noteFlagsApplied: applyNoteFlags } };
}
