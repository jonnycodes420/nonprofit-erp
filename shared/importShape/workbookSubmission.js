// shared/importShape/workbookSubmission.js · the one submission builder, and what its receipt must match.
//
// SPLIT-5: moved VERBATIM from shared/importShape.js, which stays as the index. Nothing in it changed.
import { detectImportedSustainers } from "./ledger.js";
import { donorIdKey } from "./workbookCells.js";
import { extractWorkbookLegend, buildWorkbookSignals } from "./workbookSheets.js";
import { buildStandardMapping } from "./workbookFields.js";
import { buildWorkbookGiftRows, extractWorkbookPledges, reconcileWorkbook, buildWorkbookDonors } from "./workbookRows.js";
import { linkWorkbookGifts, placeEmailOnly, sayEmailRows } from "./workbookPeople.js";
import { extractWorkbookRecurring, matchWorkbookRecurring } from "./workbookRecurring.js";

// FIX-138: what counts as a pledge payment, by what the file called it. The server counts the saved ones with this too: the gift
// itself is stored as money that arrived (TYPES-1), so its own type can't say.
export const isPledgePaymentType = type => /pledge payment/i.test(String(type || ""));

// ── BUILD-83 FIX (item 2) — THE PROMISE, AS A FIELD LIST. ─────────────────
// Every count and every dollar figure the pre-write screen shows is declared
// HERE, once, with the query that reads it back after commit. The screen
// renders from this list and the receipt is checked against this list, so the
// two cannot drift: adding a figure to the summary without a way to read it
// back is a build error, not a silent gap. (The Sept-8 run shipped a read-back
// covering four of them, which is why "0 merges logged" and a missing cash
// figure reached the screen at all.)
//   key       what the receipt compares
//   label     how the completion screen names it
//   money     format as dollars, not a count
//   from(sub) the number the PRE-WRITE summary promised
export const IMPORT_PROMISE_FIELDS = [
  { key: "donors",     label: "donors",                                   from: s => s.totals.donors },
  { key: "gifts",      label: "gifts",                                    from: s => s.totals.gifts },
  { key: "cash",       label: "imported cash", money: true,               from: s => s.totals.cash },
  { key: "excluded",   label: "people your file names, excluded from every ask surface",   from: s => (s.exclusionSummary ? s.exclusionSummary.total : null) },
  { key: "sustainers", label: "monthly donors from your file",            from: s => s.donors.filter(d => d.importedSustainer).length },
  // FIX-194: "do not" beside only an email. Which people it reached is the server's to say; `written.emailMarks` is how many of the
  // file's emails it did what it said for. None in the file, none in the receipt.
  { key: "emailMarks", label: "emails with a \u201cdo not\u201d and no name", from: s => ((s.emailMarks || []).length || null) },
  { key: "merges",     label: "duplicate people folded (undo recorded)",  from: s => s.merges.length },
  { key: "pledges",    label: "pledges recorded as commitments",          from: s => s.pledges.pledges.length },
  { key: "pledgePayments", label: "pledge payments imported as gifts",    from: s => s.routed.pledgePayments ? s.routed.pledgePayments.length : (s.pledgePaymentCount || 0) },
  // Refusals are ABSENCES — there is no row in the database to count, so the
  // receipt checks the identity instead: every gift row in the file is either
  // written, refused, or routed. `expect` derives the figure the receipt must
  // reach from what was actually written plus what the screen set aside.
  { key: "giftRowsAccounted", label: "every gift row in the file accounted for",
    from: s => s.reconciliation.workbook.rowsInFile,
    // FIX-138: the workbook's own refused and routed counts, whatever the gift sheet is called
    expect: (s, written) => Number(written.gifts || 0) + s.reconciliation.workbook.refused + s.reconciliation.workbook.routed },
];
// Refusals are compared BY REASON, not just in total: a receipt that agrees on
// the sum while disagreeing on why is not agreement.
export const importPromisedRefusalsByReason = sub =>
  sub.refusals.reduce((m, r) => (m[r.reason] = (m[r.reason] || 0) + 1, m), {});
// The promise, as the completion screen will compare it.
export function buildImportPromise(sub) {
  const out = {};
  for (const f of IMPORT_PROMISE_FIELDS) {
    const v = f.from(sub);
    if (v !== null && v !== undefined) out[f.key] = v;
  }
  return { fields: out, refusalsByReason: importPromisedRefusalsByReason(sub) };
}
// What the receipt must reach for a field, given what the database reported.
// Most fields compare directly; a derived field (the gift-row identity) says so.
export function importReceiptValue(field, sub, written) {
  return field.expect ? field.expect(sub, written || {}) : (written || {})[field.key];
}

// ── THE ONE SUBMISSION BUILDER. Everything the pre-write summary shows and
// everything the submit sends comes from THIS function, so the screen and the
// write can never disagree. Pure: sheets in, payload + accounting out.
//   roled:  classifyWorkbookSheets output (each sheet analyzeWorkbookSheet-shaped)
//   opts:   { signalAnswers, legend, anchorDate, currentYear,
//             mappingOverrides: {sheetName: {header: stdKeyOr""}},
//             customAssignments: {sheetName: {header: {entity, key}}},   // decided in the mapper
//             includeDecoy: false }
// The pledges as the screen sends them to be saved, and as the checks do, so neither can leave a field out the other has.
export const pledgesToSend = sub => sub.pledges.pledges.map(p => ({ donorExternalId: p.donorExternalId, donorName: p.donorName, donorEmail: p.donorEmail, rowName: p.rowName, amount: p.amount,
  date: p.date, dueDate: p.dueDate, dueStated: p.dueStated, pledgedOn: p.pledgedOn, externalId: p.externalId, status: p.status }));

export function buildWorkbookSubmission(roled = [], opts = {}) {
  const legend = opts.legend !== undefined ? opts.legend : extractWorkbookLegend(roled);
  const donorsSheet = roled.find(s => s.role === "donors") || null;
  const giftSheets = roled.filter(s => s.role === "gifts" || (s.role === "decoy" && opts.includeDecoy));
  const pledgeSheet = roled.find(s => s.role === "pledges") || null;
  const recurringSheet = roled.find(s => s.role === "recurring") || null;
  // FIX-194: one sheet of each of these is read. A second one is named, and the import waits until she leaves it out.
  const leftOut = ["donors", "pledges", "recurring"].flatMap(role => roled.filter(s => s.role === role).slice(1)
    .map(s => ({ sheet: s.name, role, rows: s.rowCount ?? (s.rows || []).length, read: roled.find(x => x.role === role).name })));

  // donors
  // BUILD-83 Part 1 — signals are computed ONCE, over data rows only, one per
  // (sheet, kind, colour); the caller's answers are keyed by signal id.
  const signals = opts.signals || buildWorkbookSignals(roled, legend);
  const dollarsIn = items => Math.round(items.reduce((t, it) => t + it.gift.amount, 0) * 100) / 100;
  // "Skip these rows" is asked on every sheet, and kept on every sheet
  const skipLinesOf = name => {
    const out = new Map(), answers = opts.signalAnswers || {};
    for (const s of signals) if (s.sheet === name && (answers[s.id] ?? s.defaultAnswer) === "skip") {
      const why = { hidden_rows: "hidden_row_skipped_by_choice", filled_rows: "highlighted_row_skipped_by_choice" }[s.kind];
      if (why) for (const r of s.rows) out.set(r, why);
    }
    return out;
  };
  let donors = [], skippedByChoice = [], exclusionSummary = null, donorMapping = {}, noteMentions = [];
  if (donorsSheet) {
    const auto = buildStandardMapping(donorsSheet.headers, donorsSheet.rows, "donor");
    donorMapping = { ...auto.mapping, ...((opts.mappingOverrides || {})[donorsSheet.name] || {}) };
    for (const [h, k] of Object.entries(donorMapping)) if (!k) delete donorMapping[h];
    const built = buildWorkbookDonors(donorsSheet, donorMapping, { signals, signalAnswers: opts.signalAnswers, legend, currentYear: opts.currentYear, noteFlags: opts.noteFlags });
    donors = built.donors; skippedByChoice = built.skippedByChoice; exclusionSummary = built.exclusionSummary; noteMentions = built.noteMentions;
    // custom-field raw values decided in the mapper ride each donor row
    const assigns = (opts.customAssignments || {})[donorsSheet.name] || {};
    const entries = Object.entries(assigns).filter(([, a]) => a && a.entity === "donor" && a.key);
    if (entries.length) {
      const lineToIdx = new Map(donors.map((d, i) => [d._line, i]));
      donorsSheet.rows.forEach((row, ri) => {
        const line = donorsSheet.rowLines[ri] || ri + 2;
        const di = lineToIdx.get(line);
        if (di === undefined) return;
        for (const [h, a] of entries) {
          const v = String(row[h] ?? "").trim();
          if (v) (donors[di].customFields = donors[di].customFields || {})[a.key] = v;
        }
      });
    }
  }

  // duplicate fold (identity pass — the server is told identityResolved), with the rows that have only an email placed first (FIX-194)
  const chosen = skippedByChoice.filter(s => /by_choice$/.test(s.reason));
  const placed = placeEmailOnly(donors, chosen), dedup = placed.dedup;

  // gift sheets — typed seams, one disposition per row
  const builds = giftSheets.map(s => {
    const overrides = (opts.mappingOverrides || {})[s.name];
    const b = buildWorkbookGiftRows(s, { currentYear: opts.currentYear, mappingOverrides: overrides, skipLines: skipLinesOf(s.name) });
    return { name: s.name, decoy: s.role === "decoy", ...b };
  });

  // decoy override: dedupe against the real sheets BEFORE a single row lands
  let decoyOverlap = 0;
  if (opts.includeDecoy) {
    const realKeys = new Set();
    for (const b of builds) if (!b.decoy) for (const it of b.items) realKeys.add(donorIdKey(it.donorId) + "|" + Math.round(it.gift.amount * 100) + "|" + it.gift.date);
    for (const b of builds) if (b.decoy) {
      const kept = [];
      for (const it of b.items) {
        const k = donorIdKey(it.donorId) + "|" + Math.round(it.gift.amount * 100) + "|" + it.gift.date;
        if (realKeys.has(k)) { decoyOverlap++; b.refusals.push({ sheet: b.name, line: it.line, reason: "decoy_duplicate", detail: "already on a real gift sheet (same donor, date, amount)", dollars: it.gift.amount }); }
        else kept.push(it);
      }
      b.items = kept;
      b.report.builtGifts = kept.length;
      b.report.refused = b.refusals.length;
      b.report.dollarsIn = dollarsIn(kept);
    }
  }

  // BUILD-83 Part 2.3 — A GIFT IS A DUPLICATE ONLY WHEN GIFT ID **AND** DONOR
  // **AND** AMOUNT ALL MATCH. Two different gifts whose legacy Refs collided
  // are two gifts: both import, both flagged "shares gift id X with row N",
  // never folded. (BUILD-82 folded on the id alone and refused 721 real gifts
  // worth $369,944.70.) A true triple-match is still imported once and listed.
  // The source id is the server's cross-run idempotency key, so a COLLIDING
  // row cannot carry it — it rides as a note instead, and the pair goes on the
  // review queue where a human can see both.
  const seenGiftIds = new Map();   // externalId → { line, sheet, donorKey, cents }
  const duplicateReview = [];
  for (const b of builds) {
    const kept = [];
    for (const it of b.items) {
      const xid = it.gift.externalId;
      if (!xid) { kept.push(it); continue; }
      const donorKey = donorIdKey(it.donorId) || String(it.email || it.name || "").toLowerCase();
      const cents = Math.round(it.gift.amount * 100);
      const prior = seenGiftIds.get(xid);
      if (!prior) { seenGiftIds.set(xid, { line: it.line, sheet: b.name, donorKey, cents }); kept.push(it); continue; }
      if (prior.donorKey === donorKey && prior.cents === cents) {
        // same id, same person, same money — the same gift listed twice
        b.refusals.push({ sheet: b.name, line: it.line, reason: "same_gift_listed_twice",
          detail: `gift id ${xid} on row ${prior.line} of ${prior.sheet} names the same donor and amount — imported once`, dollars: it.gift.amount });
        continue;
      }
      // a COLLISION, not a duplicate: import it, flag both rows, drop the id
      duplicateReview.push({ sheet: b.name, line: it.line, giftId: xid, dollars: it.gift.amount,
        sharesWith: { sheet: prior.sheet, line: prior.line } });
      b.flags.push({ sheet: b.name, line: it.line, kind: "gift_id_collision", dollars: it.gift.amount,
        text: `shares gift id ${xid} with row ${prior.line} of ${prior.sheet} — different donor or amount, so both were imported` });
      b.flags.push({ sheet: prior.sheet, line: prior.line, kind: "gift_id_collision", dollars: null,
        text: `shares gift id ${xid} with row ${it.line} of ${b.name} — different donor or amount, so both were imported` });
      kept.push({ ...it, gift: { ...it.gift, externalId: undefined,
        notes: [it.gift.notes, `source gift id ${xid} (shared with row ${prior.line} of ${prior.sheet})`].filter(Boolean).join(" \u00b7 ") } });
    }
    // ALWAYS take the rewritten list. A COLLISION keeps its row — with the
    // source id dropped, so it cannot collide at the database's idempotency
    // key — WITHOUT changing the row count, so a `length !== length` guard here
    // silently threw the rewrite away: 709 gifts reached the server still
    // sharing an external id, its unique collapsed them, and the completion
    // screen's read-back caught the gap between "90,523 shown" and "89,814
    // written". Shown is applied; this is the line that makes it true.
    b.items = kept;
    b.report.builtGifts = kept.length;
    b.report.refused = b.refusals.length;
    b.report.dollarsIn = dollarsIn(kept);
  }

  // pledges → commitments, resolved by external donor id server-side. FIX-194: whose each one is, is settled with the gifts.
  let pledges = { pledges: [], refusals: [], totalPledged: 0, undated: 0, dateLine: null };
  if (pledgeSheet) pledges = extractWorkbookPledges(pledgeSheet, { ...opts, skipLines: skipLinesOf(pledgeSheet.name) });
  const pledgeItems = !donorsSheet ? [] : pledges.pledges.map(p => ({ sheet: pledgeSheet.name, line: p._line, donorId: p.donorExternalId, email: p.donorEmail, name: p.donorName, pledge: p }));

  // Part 2.5 — no donors sheet in the workbook: the gifts link to the org's
  // EXISTING records server-side (Donor ID → email → name). The flat items
  // are preserved for that path instead of being refused against zero donors.
  const giftAlone = !donorsSheet && builds.length > 0;
  const linked = giftAlone
    ? { donors: [], gifts: [], refusedOrphans: [], givenBySkipped: [], lostPledges: [], added: [], unused: [], skipped: [], matchedById: 0, matchedByEmail: 0, matchedByName: 0, newDonors: 0, skippedNoGift: 0 }
    : linkWorkbookGifts(dedup.donors, [...builds.flatMap(b => b.items), ...pledgeItems], { skipped: chosen });
  const giftAloneItems = giftAlone ? builds.flatMap(b => b.items) : null;

  // FIX-194: a pledge of somebody she skipped, or that could be one of several people's, is listed and never sent
  const mine = o => !o.pledge, theirs = linked.givenBySkipped.filter(mine), skippedPledges = linked.givenBySkipped.filter(o => o.pledge);
  if (skippedPledges.length || linked.lostPledges.length) {
    const out = new Set([...skippedPledges, ...linked.lostPledges].map(o => o.pledge)), left = pledges.pledges.filter(p => !out.has(p));
    pledges = { ...pledges, pledges: left, totalPledged: Math.round(left.reduce((s, p) => s + p.amount, 0) * 100) / 100, undated: left.filter(p => p.dueStated && !p.dueDate).length,
      refusals: [...pledges.refusals, ...skippedPledges.map(o => ({ sheet: o.sheet, line: o.line, reason: "pledger_skipped_by_choice", detail: o.name || o.email || `ID ${o.donorId}` })),
        ...linked.lostPledges.map(o => ({ sheet: o.sheet, line: o.line, reason: "no_donor_match", detail: o.reason }))] };
  }
  // the server finds a pledge's person by these, so it's sent as the person it was found to be, not as its row spells them.
  // rowName is that spelling: the server knows a pledge it already has by it (server/pledges/pledgeWrite.js importKey)
  for (const p of pledges.pledges) {
    const d = linked.pledgers && linked.pledgers.get(p); delete p._line;
    if (d) Object.assign(p, { rowName: p.donorName, donorName: d.name, donorEmail: d.email || "", donorExternalId: d.externalDonorId || p.donorExternalId });
  }
  pledges.refusals.sort((a, b) => (a.line || 0) - (b.line || 0));

  // the People sheet's rows with only an email that no gift or pledge needed: no person is made, and the "do not" goes with the email
  const waiting = linked.unused.flatMap(p => placed.groups.get(p) || []), marksOf = d => ["doNotContact", "doNotSolicit", "doNotMail", "doNotEmail"].filter(k => d[k]);
  const aside = [...placed.aside, ...waiting.map(d => ({ line: d._line, marks: marksOf(d) }))].sort((a, b) => a.line - b.line);
  const { emailMarks, toCheck: deathsToCheck, unread } = sayEmailRows(placed.rows, linked.donors), offEverybody = new Set([...aside.map(a => a.line), ...unread]);
  skippedByChoice = [...skippedByChoice, ...aside.map(a => ({ line: a.line, reason: a.marks.length ? "email_only_marked" : "email_only" }))].sort((a, b) => a.line - b.line);
  const foldedRows = dedup.foldedRows + [...placed.groups].reduce((n, [p, rows]) => n + (linked.unused.includes(p) ? 0 : rows.length - 1), 0);

  // BUILD-83 Part 2.1/2.2 — SHOWN IS APPLIED, so the exclusion figure the screen shows must be the figure the database will hold:
  // the ROWS that carry one, and the PEOPLE who end up with one after rows for the same person are joined.
  if (exclusionSummary) {
    const people = giftAlone ? dedup.donors : linked.donors, KINDS = ["deceased", "doNotContact", "doNotSolicit", "doNotMail", "doNotEmail"];
    exclusionSummary.rowsFound = exclusionSummary.total - placed.rows.filter(r => offEverybody.has(r.line) && (r.marks.length || r.deceased)).length;
    exclusionSummary.total = people.filter(d => KINDS.some(k => d[k])).length;
    // FIX-138: a mark on a folded row is on the person kept, so each kind is counted by person too
    for (const k of KINDS) exclusionSummary[k] = people.filter(d => d[k]).length;
    exclusionSummary.toCheck = [...dedup.notMarked, ...deathsToCheck];
    exclusionSummary.foldedIntoSurvivors = Math.max(0, exclusionSummary.rowsFound - exclusionSummary.total);
  }

  // recurring → sustainer states (claims applied to the SURVIVING records)
  // FIX-292: found by ID, then email, then a full name only one person has; a row that finds nobody, or isn't monthly, is listed
  let recurring = { claims: [], recovery: [], stale: [], matched: [], listed: [] };
  if (recurringSheet) {
    recurring = matchWorkbookRecurring(extractWorkbookRecurring(recurringSheet, { ...opts, skipLines: skipLinesOf(recurringSheet.name) }), linked.donors, linked.skipped);
    const said = new Map();
    for (const { claim: c, donor: d } of recurring.matched) {
      said.set(d, c);
      if (c.recovery) {
        // their card stopped, they didn't — the reconnect surface owns them
        d.importedSustainer = true;
        if (c.amount != null) d.importedSustainerAmount = c.amount;
        if (c.lastCharge) d.importedSustainerLastGift = c.lastCharge;
        d.tags = [...new Set([...(Array.isArray(d.tags) ? d.tags : []), "card-failed"])];
      } else if (c.monthly) {
        d._freqMonthlyClaim = c;   // a claim the gift PATTERN gets to overrule
      }
    }
    detectImportedSustainers(linked.donors, linked.gifts);
    for (const [d, c] of said) {
      // no gift in the file to read an amount or a last day from: the sheet's own
      if (d.importedSustainer && d.importedSustainerAmount == null && c.amount != null) d.importedSustainerAmount = c.amount;
      if (d.importedSustainer && !d.importedSustainerLastGift && c.lastCharge) d.importedSustainerLastGift = c.lastCharge;
      // "Active" with a stale last charge: whatever the pattern said, the
      // mismatch is SHOWN (tag), and the pattern's verdict stands.
      if (!c.staleClaim) continue;
      d.tags = [...new Set([...(Array.isArray(d.tags) ? d.tags : []), "stale-frequency"])];
      d.staleFrequency = true;
    }
  }

  // accounting: refusals (with orphans), reconciliation, largest gifts, TOTAL rows
  const refusals = [
    ...builds.flatMap(b => b.refusals),
    ...linked.refusedOrphans.map(o => ({ sheet: o.sheet, line: o.line, reason: "no_donor_match", detail: o.reason, dollars: o.dollars, id: o.id })),
    ...theirs.map(o => ({ sheet: o.sheet, line: o.line, reason: "giver_skipped_by_choice", detail: o.name || o.email || "", dollars: o.gift.amount, id: o.donorId })),
    ...pledges.refusals,
    ...skippedByChoice.map(s => ({ sheet: donorsSheet ? donorsSheet.name : "", line: s.line, reason: s.reason })),
  ];
  const routed = { pledges: [], softCredits: [], inKind: [], refunds: [], reversals: [] };
  for (const b of builds) for (const k of Object.keys(routed)) routed[k].push(...b.routed[k]);
  const flags = builds.flatMap(b => b.flags);
  // Pledge PAYMENTS are gifts (they convert a commitment into cash as it
  // arrives); the promise states them beside the commitments so the two are
  // never read as the same number.
  // …counted AFTER the link, because an orphaned pledge payment never lands and
  // a promise must state what the database will hold (the receipt caught this:
  // "shown 216 · written 210" — six were orphans refused at the join).
  const pledgePaymentCount = linked.gifts.filter(g => isPledgePaymentType(g.type)).length;
  const notLanded = [...linked.refusedOrphans, ...theirs.map(o => ({ sheet: o.sheet, dollars: o.gift.amount }))];
  const reconciliation = reconcileWorkbook(builds.map(b => {
    // orphaned rows are refusals of THIS sheet for the per-sheet equation
    const orphansHere = notLanded.filter(o => o.sheet === b.name).length;
    return { ...b.report, builtGifts: b.report.builtGifts - orphansHere, refused: b.report.refused + orphansHere };
  }));
  // BUILD-83 FIX — every folded identity carries the gift ids that were posted
  // to its source id, so `POST /import-merges/:id/undo` can split the donor
  // back out AND take exactly their gifts with them.
  {
    const giftIdsByDonorKey = new Map();
    for (const b of builds) for (const it of b.items) {
      const k = donorIdKey(it.donorId);
      if (!k || !it.gift.externalId) continue;
      if (!giftIdsByDonorKey.has(k)) giftIdsByDonorKey.set(k, []);
      giftIdsByDonorKey.get(k).push(it.gift.externalId);
    }
    for (const m of dedup.review) for (const f of (m.folded || [])) {
      f.giftIds = giftIdsByDonorKey.get(donorIdKey(f.externalDonorId)) || [];
    }
  }
  const nameByIndex = i => linked.donors[i] ? (linked.donors[i].name || linked.donors[i].email || "?") : "?";
  const largestGifts = [...linked.gifts].sort((a, b) => b.amount - a.amount).slice(0, 5)
    .map(g => ({ name: nameByIndex(g.donorIndex), dollars: g.amount, date: g.date }));
  // BUILD-83 Part 2.5 — the reconciliation is FOUR TERMS plus a named residual:
  // the file says X; imported Y; refused Z (n rows); routed W (n rows);
  // unexplained U. The file's own total is the source system's figure and is
  // never called "stale".
  const totalRowFor = (b, sheet, stated, line) => {
    const orphansHere = notLanded.filter(o => o.sheet === b.name);
    const refusalsHere = [...b.refusals, ...orphansHere.map(o => ({ dollars: o.dollars }))];
    const routedHere = Object.values(b.routed).flat();
    const imported = b.report.dollarsIn;
    const refusedAbs = Math.round(refusalsHere.reduce((s2, x) => s2 + Math.abs(x.dollars || 0), 0) * 100) / 100;
    const routedAbs = Math.round(routedHere.reduce((s2, x) => s2 + Math.abs(x.dollars || 0), 0) * 100) / 100;
    return { sheet: b.name, line, stated,
             imported: Math.round((imported - orphansHere.reduce((s2, o) => s2 + (o.dollars || 0), 0)) * 100) / 100,
             refusedAbs, refusedCount: refusalsHere.length,
             routedAbs, routedCount: routedHere.length,
             readable: imported,
             unexplained: null };
  };
  const totalRows = builds.filter(b => !b.decoy).map(b => {
    const sheet = roled.find(s => s.name === b.name);
    return sheet && sheet.totalRow ? totalRowFor(b, sheet, sheet.totalRow.amount, sheet.totalRow.line) : null;
  }).filter(Boolean);
  // subtotal/GRAND rows the sheet itself carried, for the same panel
  for (const s of roled) {
    if ((s.role === "gifts") && s.chromeRows) {
      const gr = s.chromeRows.find(c => c.kind === "total_row" && c.amount != null);
      if (gr && !totalRows.some(t => t.sheet === s.name)) {
        const b = builds.find(x => x.name === s.name);
        if (b) totalRows.push(totalRowFor(b, s, gr.amount, gr.line));
      }
    }
  }

  const r2 = x => Math.round(x * 100) / 100;
  for (const tr of totalRows) tr.unexplained = r2(tr.stated - (tr.imported + tr.refusedAbs + tr.routedAbs));
  const cash = r2(linked.gifts.reduce((s2, g) => s2 + g.amount, 0));
  const refusedDollars = r2(refusals.reduce((s2, x) => s2 + (x.dollars || 0), 0));
  const giftRefusals = refusals.length - pledges.refusals.length;   // a pledge was never one of the file's gifts
  const routedDollars = r2(Object.values(routed).flat().reduce((s2, x) => s2 + Math.abs(x.dollars || 0), 0));

  return {
    donors: linked.donors,
    gifts: linked.gifts,
    giftAloneItems,
    merges: dedup.review,
    foldedRows,
    pledges, emailMarks, leftOut,
    // every row of the People sheet has one place, and the people only the other sheets name are counted beside it, never in it
    people: donorsSheet ? { sheet: donorsSheet.name, rows: donorsSheet.rowCount ?? donorsSheet.rows.length, fromSheet: linked.donors.length - linked.added.length,
      folded: foldedRows, setAside: skippedByChoice.length, added: linked.added } : null,
    recurring,
    refusals, routed, flags, signals, duplicateReview, pledgePaymentCount,
    columnNotes: builds.flatMap(b => b.columnNotes || []),
    conventions: builds.map(b => ({ sheet: b.name, ...b.convention })),
    reconciliation,
    largestGifts,
    totalRows,
    exclusionSummary, noteMentions,
    decoyOverlap,
    donorMapping,
    giftMappings: Object.fromEntries(builds.map(b => [b.name, b.mapping])),
    totals: { donors: linked.donors.length, folded: foldedRows, gifts: linked.gifts.length,
              cash, refused: refusals.length, refusedDollars, routedDollars,
              orphans: linked.refusedOrphans.length },
    fileStats: {
      rows: reconciliation.workbook.rowsInFile,
      refused: giftRefusals,
      refusedDollars: r2(refusedDollars + routedDollars),
      largestGifts,
    },
  };
}
