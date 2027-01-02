// BUILD-82 — A WORKBOOK IS ONE IMPORT. Sheets are parts of a file, not files:
// every sheet gets a role with the sentence that justifies it, chrome and
// decoys stay out without an explicit override (a decoy override warns in
// dollars), the sheet's own signals (hidden rows, fill colours, comments,
// hidden columns) are surfaced as questions with the file's legend quoted,
// every column is ONE dropdown (standard · existing custom · new custom field
// created inline), and the whole thing lands in one pass, one summary, one
// transaction. The pre-write summary and the write both come from
// buildWorkbookSubmission — the screen cannot disagree with the write.
import { useState, useMemo, useEffect } from "react";
import { apiFetch } from "../api";
import { saveFile } from "../lib/saveFile";   // HOUSE-2: it always says what happened
import { track } from "../lib/analyticsDoor";   // ANALYTICS-1
import { rethrowProgrammerError, errorMessage } from "../lib/domainError";
import { T, Spin } from "./shared";
import {
  buildWorkbookSubmission, buildStandardMapping, buildWorkbookSignals, extractWorkbookLegend,
  STANDARD_DONOR_FIELDS, STANDARD_GIFT_FIELDS, inferDateConventionCells, recurringMatched,
} from "../../../shared/importShape";
import { detectExclusionColumn, proposeCustomField, proposalEvidenceText } from "../../../shared/customFieldShape";
import { importLeadSentence, decisionsFromSubmission } from "../../../shared/importSentence";
import { workbookUnbalanced, unbalancedSentence, receiptDiffHeadline } from "../../../shared/importGiftRules";   // IMPORT-13: the receipt's own check stops the import
import { workbookEnd, receiptLineWords } from "../../../shared/workbookReceipt";   // FIX-138: shown = written + already here + waiting
import { makeT, capitalize } from "../../../shared/vocabulary";
import { ColumnTargetSelect } from "./ColumnTargetSelect";
import { displayDate } from "../../../shared/displayDate";
import { buildMoveFileFacts, newRunId } from "../../../shared/movePlan";
import { countLabel } from "../../../shared/countWords.js";
import { onlyOn, secondSheets, secondWhy } from "../../../shared/workbookPeopleWords.js";   // FIX-194
import ImportUndo from "./ImportUndo";
import { NotMarked } from "./import/MonthlyGivers";   // FIX-292
import { ImportedBefore } from "./import/ImportedBefore";
import { SavedAnyway, useSavedAnyway, answerLost } from "./import/SavedAnyway";   // FIX-237: an answer that never came
import { cellsKey } from "../lib/fileHash";
import { RemindersToday } from "./import/RemindersToday";   // FIX-116
import { PledgePays, PledgesPaid } from "./import/PledgePays";   // FIX-269
import { AddedPeople, EmailMarks, SecondSheet } from "./import/WorkbookPeople";   // FIX-194
import { ImportProgress } from "./import/ImportProgress";   // FIX-138: the gifts from this month, saved behind the screen

const ROLE_LABEL = { donors: "Donors", gifts: "Gifts", pledges: "Pledges", recurring: "Recurring", chrome: "Not data", decoy: "Superseded copy", empty: "Empty", unknown: "Unknown" };
const ROLE_COLOR = r => r === "donors" || r === "gifts" ? T.greenText : r === "pledges" || r === "recurring" ? T.brassText : T.ink3;
const fmtN = n => Number(n || 0).toLocaleString();
// Part 2.5 — a review list shows the NORMALISED id; the raw cell rides the tooltip.
const normalisedId = v => { const s = String(v ?? "").trim().replace(/\.0+$/, "").replace(/^0+(?=[0-9])/, ""); return s || String(v ?? ""); };
const fmt$ = n => "$" + Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// a client-side CSV download for the itemised refusal/skip lists
function downloadCsv(name, rows, cols) {
  const esc = v => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const text = [cols.join(","), ...rows.map(r => cols.map(c => esc(r[c])).join(","))].join("\n");
  saveFile(text, name);
}

// ONE reason vocabulary, used by the pre-write summary AND the receipt — the
// two screens must name the same refusal the same way.
const REASON_LABEL_RESULT = {
  giver_skipped_by_choice: "gifts from people you chose to skip",
  pledger_skipped_by_choice: "pledges from people you chose to skip",
  person_no_name: "a row on the people sheet with no name or email",
  email_only: "only an email, so nobody was added",
  email_only_marked: "only an email, so nobody was added. The “do not” is kept",
  no_donor_match: "no donor match, the ID matches nothing on any sheet",
  unreadable_amount: "unreadable amount", unreadable_date: "unreadable date",
  formula_no_value: "formula without a computed value (shown with its formula, never imported as $0)",
  zero_amount: "amount is $0", no_amount: "no amount",
  match_unpaid: "a match the company hasn't paid",
  same_gift_listed_twice: "the same gift listed twice in the file, imported once",
  subtotal_row: "subtotal row", decoy_duplicate: "superseded-copy duplicate",
  hidden_row_skipped_by_choice: "hidden row, skipped by your choice",
  highlighted_row_skipped_by_choice: "highlighted row, skipped by your choice",
  excel_error: "spreadsheet error cell (#N/A, #REF!)", boolean: "TRUE/FALSE in the amount column",
};
const _REASON_LABELS_MOVED_TO_MODULE_SCOPE = true;

// BUILD-87 Part 2 — the three numbers that matter, large.
const headNum = { fontSize: 34, fontWeight: 700, color: T.ink, lineHeight: 1.1 };
const headNumLabel = { fontSize: 10.5, fontWeight: 700, color: T.ink3, marginBottom: 2 };

const SectionHead = ({ children }) => (
  <div style={{ fontSize: 10.5, fontWeight: 700, color: T.ink3, margin: "18px 0 8px" }}>{children}</div>
);

export function WorkbookImport({ workbook, fileName, hasExistingDonors, onClose, onImported, onOpenHome, vocabulary }) {
  // workbook: { roled (classifyWorkbookSheets output over analyzeWorkbookSheet sheets) }
  const [step, setStep] = useState("sheets");        // sheets → signals → mapper → summary → result
  const [roleOverrides, setRoleOverrides] = useState({});
  const [includeDecoy, setIncludeDecoy] = useState(false);
  const [signalAnswers, setSignalAnswers] = useState({});
  const [mappingOverrides, setMappingOverrides] = useState({});   // sheet → header → stdKey|""
  const [cfChoices, setCfChoices] = useState({});                  // sheet → header → {action, entity, key, fieldId, label}
  const [cfDefs, setCfDefs] = useState({ donor: [], gift: [] });
  const [submission, setSubmission] = useState(null);
  const [linkPreview, setLinkPreview] = useState(null);            // gift-alone pre-write link counts (server dryRun)
  // IMPORT-8: who on the people sheet is already in the org (server dryRun,
  // the write's own rule), and whether a flag a note reads like is applied
  const [peopleMatch, setPeopleMatch] = useState(null);
  const [noteFlags, setNoteFlags] = useState("list");
  const [lateErrors, setLateErrors] = useState([]);   // FIX-138: gifts from this month that weren't saved once their turn came
  const [pledgePays, setPledgePays] = useState(null), [paid, setPaid] = useState(null);   // FIX-269: the open pledges its gifts pay, and what they paid
  const [building, setBuilding] = useState(false);
  const [progressText, setProgressText] = useState("");
  // NUMBERS-4: the write's one progress bar, by its three steps (the people
  // and gifts, then the pledges and merges, then the import record). The
  // server writes the file in batches inside one transaction, so the first
  // step is all or nothing and one Undo takes it back.
  const [writeStep, setWriteStep] = useState(0);
  const [result, setResult] = useState(null);
  const [err, setErr] = useState("");
  const [timing, setTiming] = useState(null);   // { toSummary, write } — two different measurements, both named
  // BUILD-87 Part 1 — the run's NAME. Defaults to the file's own name with the
  // extension stripped ("steward-leads" beats "Import 14"), editable here on
  // the review step, and shown on the receipt. The server makes it unique
  // within the org, so a second run of the same file is "steward-leads (2)".
  const [importName, setImportName] = useState(() =>
    String(fileName || "").split(/[\\/]/).pop().replace(/\.[A-Za-z0-9]{1,8}$/, "").trim() || "Import");
  const [savedRecord, setSavedRecord] = useState(null);   // { id, name } once the run is on the record
  const [startedAt] = useState(() => new Date().toISOString());
  const [runId, setRunId] = useState(null);         // FIX-237: one per preview, kept for every press, so a press that lands late is written once
  const [before, setBefore] = useState(null);       // this same workbook, imported earlier
  const [again, setAgain] = useState(null);         // and she said yes, import it again
  const [fileKey, setFileKey] = useState(null);
  const lost = useSavedAnyway();
  // BUILD-86 Part B — HER WORDS. One reader, from the org's stored vocabulary;
  // an org that answered nothing gets today's strings byte-identically.
  const t = useMemo(() => makeT(vocabulary), [vocabulary]);

  // ANALYTICS-1: a workbook import that finished, by its row counts only.
  useEffect(() => { if (result) track("import_finished", { workbook: true, ...Object.fromEntries(Object.entries(result).filter(([, v]) => typeof v === "number")) }); }, [result]);
  useEffect(() => {
    apiFetch("/custom-fields?entity=donor").then(r => setCfDefs(p => ({ ...p, donor: Array.isArray(r) ? r : [] }))).catch(() => {});
    apiFetch("/custom-fields?entity=gift").then(r => setCfDefs(p => ({ ...p, gift: Array.isArray(r) ? r : [] }))).catch(() => {});
  }, []);

  const roled = useMemo(() => workbook.roled.map(s => ({ ...s, role: roleOverrides[s.name] || s.role })), [workbook, roleOverrides]);
  const legend = useMemo(() => extractWorkbookLegend(workbook.roled), [workbook]);
  const donorsSheet = roled.find(s => s.role === "donors") || null;
  const giftSheets = roled.filter(s => s.role === "gifts");
  const pledgeSheet = roled.find(s => s.role === "pledges") || null;
  const recurringSheet = roled.find(s => s.role === "recurring") || null;
  const recurringN = useMemo(() => recurringMatched(donorsSheet, recurringSheet), [donorsSheet, recurringSheet]);   // FIX-292: the rows that find their person
  const second = secondSheets(roled);   // FIX-194: one sheet of each of these is read, so she says what to do with another
  const giftAlone = !donorsSheet && giftSheets.length > 0;   // Part 2.5 — link to the org's existing records

  // BUILD-83 Part 1 — one signal per (sheet, kind, colour), over DATA ROWS only.
  const signals = useMemo(() => buildWorkbookSignals(roled, legend), [roled, legend]);
  const answerable = useMemo(() => signals.filter(s => s.kind !== "hidden_column"), [signals]);
  const unanswered = useMemo(
    () => answerable.filter(s => signalAnswers[s.id] === undefined && !s.defaultAnswer),
    [answerable, signalAnswers]);

  // ── the mapper model: one entry per column of each importable sheet ──────
  const mapperSheets = useMemo(() => {
    const importable = [donorsSheet, ...giftSheets].filter(Boolean);
    return importable.map(s => {
      const entity = s.role === "donors" ? "donor" : "gift";
      const auto = buildStandardMapping(s.headers, s.rows, entity);
      const hiddenCols = new Set(((s.meta || {}).hiddenCols || []).map(h => h.index));
      const columns = s.headers.map((h, idx) => {
        if (!String(h).trim()) return null;
        const values = s.rows.map(r => r[h]);
        const excl = detectExclusionColumn(h, values);
        const stdDefault = auto.mapping[h] || "";
        const hidden = hiddenCols.has(idx);
        const proposal = proposeCustomField(h, values, {});
        return { header: h, index: idx, entity, excl, stdDefault, hidden,
                 evidence: auto.evidence[h] || "", proposal,
                 sample: values.find(v => String(v ?? "").trim() !== "") };
      }).filter(Boolean);
      // Part 3.2 — convention inference is PER SHEET, said on screen at the mapper
      let convention = null;
      const dateHdr = Object.keys(auto.mapping).find(h => auto.mapping[h] === "date");
      if (dateHdr) {
        const cells = s.rows.map((r, i) => {
          const t = (s.typedRows || [])[i];
          return t && t[dateHdr] !== undefined ? t[dateHdr] : r[dateHdr];
        });
        convention = inferDateConventionCells(cells);
      }
      return { name: s.name, entity, columns, convention };
    });
  }, [donorsSheet, giftSheets]);

  const targetOf = (sheet, col) => {
    const o = (mappingOverrides[sheet] || {})[col.header];
    if (o !== undefined) return o ? `std:${o}` : ((cfChoices[sheet] || {})[col.header] ? cfTarget(sheet, col) : "ignore");
    const cf = (cfChoices[sheet] || {})[col.header];
    if (cf) return cfTarget(sheet, col);
    if (col.excl) return "flag";
    // Part 3.5 — a hidden column is never auto-mapped.
    if (col.hidden) return "ignore";
    return col.stdDefault ? `std:${col.stdDefault}` : "ignore";
  };
  const cfTarget = (sheet, col) => {
    const c = (cfChoices[sheet] || {})[col.header];
    return c ? (c.action === "existing" ? `cf:${c.fieldId}` : `new:${c.key}`) : "ignore";
  };

  const setTarget = (sheetName, col, value) => {
    if (value.startsWith("std:")) {
      setMappingOverrides(p => ({ ...p, [sheetName]: { ...(p[sheetName] || {}), [col.header]: value.slice(4) } }));
      setCfChoices(p => ({ ...p, [sheetName]: { ...(p[sheetName] || {}), [col.header]: undefined } }));
    } else if (value.startsWith("cf:")) {
      const def = [...cfDefs.donor, ...cfDefs.gift].find(d => d.id === value.slice(3));
      if (!def) return;
      setMappingOverrides(p => ({ ...p, [sheetName]: { ...(p[sheetName] || {}), [col.header]: "" } }));
      setCfChoices(p => ({ ...p, [sheetName]: { ...(p[sheetName] || {}), [col.header]: { action: "existing", entity: def.entity, key: def.key, fieldId: def.id, label: def.label } } }));
    } else { // ignore
      setMappingOverrides(p => ({ ...p, [sheetName]: { ...(p[sheetName] || {}), [col.header]: "" } }));
      setCfChoices(p => ({ ...p, [sheetName]: { ...(p[sheetName] || {}), [col.header]: undefined } }));
    }
  };

  // Part 4.1 — the field exists the moment it's created and the column maps to
  // it. That flow lives in ColumnTargetSelect now (one copy, every mapper).

  // ── build the ONE submission (summary + write share it) ──────────────────
  const buildNow = async (opts = {}) => {
    const noteFlagsNow = opts.noteFlags || noteFlags;
    setBuilding(true); setErr("");
    setProgressText(`Reading ${fmtN(roled.filter(s => s.role === "gifts").reduce((a, s) => a + s.rowCount, 0))} gift rows across ${countLabel(giftSheets.length, "sheet")}…`);
    await new Promise(r => setTimeout(r, 60));   // let the status paint before the sync build
    try {
      const customAssignments = {};
      for (const [sheet, cols] of Object.entries(cfChoices)) {
        for (const [header, c] of Object.entries(cols)) {
          if (c && c.key) (customAssignments[sheet] = customAssignments[sheet] || {})[header] = { entity: c.entity, key: c.key };
        }
      }
      const tBuild0 = Date.now();
      setRunId(newRunId()); lost.clear();
      const key = await cellsKey(workbook.roled.map(s => [s.name, s.headers, s.rows]));
      setFileKey(key);
      const sub = buildWorkbookSubmission(roled, {
        signals, signalAnswers, legend, includeDecoy,
        currentYear: new Date().getFullYear(),
        mappingOverrides, customAssignments, noteFlags: noteFlagsNow,
      });
      setSubmission(sub);
      // IMPORT-8 · "1,481 already in Steward, 4,914 new", before anything is written
      if (!giftAlone && sub.donors && (sub.donors.length || sub.emailMarks.length)) {
        setProgressText(`Checking ${fmtN(sub.donors.length)} people against the people already in Steward…`);
        const people = sub.donors.map(d => ({ name: d.name || "", email: d.email || "", externalDonorId: d.externalDonorId || "", _line: d._line }));
        const pm = await apiFetch("/donors/import-combined", { method: "POST", body: JSON.stringify({ donors: people, gifts: [], dryRun: true, matchPeople: true, identityResolved: true, file: { key, name: fileName }, added: sub.people ? sub.people.added.map(a => a.index) : [], emailMarks: sub.emailMarks }) }).catch(() => null);
        setPeopleMatch(pm && pm.matchPeople ? pm : null); setBefore((pm && pm.importedBefore) || null);
      }
      setTiming(t => ({ ...(t || {}), toSummary: (Date.now() - tBuild0) / 1000 }));
      // gift-alone: ask the server how the link would land BEFORE the write —
      // the pre-write summary never guesses ("map a name or email" is dead;
      // a Donor ID column is a first-class link key).
      if (giftAlone && sub.giftAloneItems) {
        setProgressText(`Checking ${fmtN(sub.giftAloneItems.length)} gifts against your existing records…`);
        const giftRows = sub.giftAloneItems.map(i => ({ donorExternalId: i.donorId, email: i.email || "", name: i.name || "", line: i.line, ...i.gift }));
        const dr = await apiFetch("/donors/import-combined", { method: "POST", body: JSON.stringify({ donors: [], gifts: giftRows, linkToExisting: true, dryRun: true, file: { key, name: fileName } }) });
        setLinkPreview(dr); setBefore(dr.importedBefore || null);
      }
      // FIX-269: the gifts that pay an open pledge, by the rule the write uses, with the two boxes the spreadsheet preview has
      const pp = await apiFetch("/donors/import-combined", { method: "POST", body: JSON.stringify({ ...giftSide(sub), dryRun: true, pledgePays: true }) }).catch(() => null);
      setPledgePays((pp && pp.pledgePays) || null);
      setStep("summary");
    } catch (e) {
      // FIX (2026-09-10) — "Could not prepare the import: undefined is not a
      // function" is not a sentence about a workbook. A bug crashes honestly.
      rethrowProgrammerError(e);
      console.error("workbook build failed:", e);
      setErr("Could not prepare the import: " + (e.message || e));
    }
    setBuilding(false); setProgressText("");
  };

  // BUILD-87 Part 1 — the run goes ON THE RECORD once the write has committed.
  // Every figure here is the one the receipt is about to render, and the
  // summary STORES that receipt rather than leaving it to be recomputed later
  // against a database that has moved on. A failure to record is reported on
  // the receipt, never swallowed: an import that happened without a row is
  // exactly the hole this part exists to close.
  // BUILD-87 Part 2 — the lead sentence, built ONCE from the decisions the
  // user made in the mapper and used in two places: the receipt on screen and
  // the stored summary, so reopening the run six months later says the same
  // thing it said the morning it ran.
  const leadSentenceFor = (res, sem, end = workbookEnd(submission, res, sem)) =>
    importLeadSentence({ decisions: decisionsFromSubmission(submission, { ...(res || {}), semantics: sem || null }), totals: end.totals }, t);

  // The file side of the Move Report, from the SAME submission object the
  // write was built from (buildWorkbookSubmission -- the BUILD-82 rule that
  // the pre-write summary and the write come from one source).
  const moveFileFacts = () => {
    if (!submission) return null;
    try {
      const byIdx = new Map((submission.donors || []).map((d, i) => [i, d]));
      const rows = (submission.gifts || []).map(g => {
        const d = byIdx.get(g.donorIndex) || {};
        const key = String(d.externalDonorId || d.email || d.name || "").toLowerCase();
        const cents = Math.round(Number(g.amount || 0) * 100);
        const year = Number(String(g.date || "").slice(0, 4)) || null;
        return { donorKey: key, donorName: d.name || "", amountCents: cents, year,
                 recurring: d.importedSustainer === true, householdKey: d.householdId || "" };
      });
      return buildMoveFileFacts(rows);
    } catch (e) { console.error("[move] could not build the file's own figures:", e); return null; }
  };

  // Which system this file came out of, if the org is mid-move. Read once,
  // and a failure is silent: a Move Report is worth having, and it is not
  // worth blocking an import over.
  const [moveSource, setMoveSource] = useState(null);
  useEffect(() => {
    let live = true;
    apiFetch("/move")
      .then(r => { if (live && r && r.move && r.move.active) setMoveSource(r.move.source); })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  // FIX-269: the people and gifts of the file as the pledge question and the write both send them
  const giftSide = sub => (giftAlone ? { donors: [], linkToExisting: true, gifts: (sub.giftAloneItems || []).map(i => ({ donorExternalId: i.donorId, email: i.email || "", name: i.name || "", line: i.line, ...i.gift })) }
    : { identityResolved: true, gifts: sub.gifts, donors: sub.donors.map(d => ({ name: d.name || "", email: d.email || "", externalDonorId: d.externalDonorId || "" })),
        semantics: { pledges: sub.pledges.pledges.map(p => ({ donorExternalId: p.donorExternalId, donorName: p.donorName, donorEmail: p.donorEmail, amount: p.amount, externalId: p.externalId, status: p.status })) } });
  const countPledges = a => setPledgePays(p => ({ pays: { ...p.pays, on: a.payPledges ?? p.pays.on }, near: { ...p.near, on: a.payOlderPledges ?? p.near.on } }));
  const pledgeAnswers = pledgePays ? { payPledges: pledgePays.pays.on, payOlderPledges: pledgePays.near.on } : {};
  // What the gifts paid, read from the saved rows, once the ones written behind the screen are in.
  const readPaid = id => apiFetch(`/imports/${encodeURIComponent(id)}`).then(r => setPaid(r.import && r.import.pledgesPaidSentence ? r.import : null)).catch(() => {});

  // What the first request says about the file, so the server's own record of the run names it even if nothing more arrives.
  const runFacts = () => ({ name: importName, sourceFilename: fileName || null, shape: giftAlone ? "gifts" : "workbook", startedAt, migrationSource: moveSource || undefined, moveFile: moveFileFacts(), fileKey });
  const recordRun = async (res, sem, runId) => {
    const rec = res && res.reconciliation ? res.reconciliation : null;
    const rows = (rec && rec.rows) || {};
    const dollars = (rec && rec.dollars) || {};
    const body = {
      id: runId || undefined,
      migrationSource: moveSource || undefined,
      name: importName,
      sourceFilename: fileName || null,
      shape: giftAlone ? "gifts" : "workbook",
      startedAt,
      rowsIn: Number(rows.inFile) || 0,
      giftsCreated: Number(rows.created) || 0,
      donorsCreated: Number(res && res.created) || 0,
      donorsMerged: Number(sem && sem.counts && sem.counts.merges) || 0,
      rowsSetAside: Number(rows.skipped) || 0,
      rowsErrored: Number(rows.errored) || 0,
      dollarsIn: Number(dollars.inFile) || 0,
      dollarsCreated: Number(dollars.created) || 0,
      summary: {
        // The BUILD-83 read-back, stored verbatim — not recomputed.
        written: (res && res.written) || null,
        reconciliation: rec,
        rowsIn: Number(rows.inFile) || 0,
        giftsCreated: Number(rows.created) || 0,
        donorsCreated: Number(res && res.created) || 0,
        rowsSetAside: Number(rows.skipped) || 0,
        rowsErrored: Number(rows.errored) || 0,
        dollarsIn: Number(dollars.inFile) || 0,
        dollarsCreated: Number(dollars.created) || 0,
        dollarsSetAside: Number(dollars.skipped) || 0,
        dollarsErrored: Number(dollars.errored) || 0,
        duplicates: Number(res && res.duplicates) || 0,
        donorsMatched: Number(res && res.donorsMatched) || 0,
        semantics: (sem && sem.counts) || null,
        leadSentence: leadSentenceFor(res, sem),
        // TRANS-1 Part 3 — the FILE's own figures, computed from the rows this
        // submission was built from and stored on the run. The Move Report
        // reads them from here and never recomputes them: the file is gone by
        // then, and a number rebuilt from the rows it produced is not evidence
        // about the file. Stored even when the org is not formally "moving",
        // because the proof costs nothing and is wanted the day it is needed.
        moveFile: moveFileFacts(),
        externalIdDupes: Number(res && res.externalIdDupes) || 0,
      },
    };
    try {
      const r = await apiFetch("/imports", { method: "POST", body: JSON.stringify(body) });
      setSavedRecord({ id: r.id, name: r.name, reconciled: r.reconciled !== false, findings: r.findings || [] });
    } catch (e) {
      if (answerLost(e)) throw e;
      console.error("[import] could not record the run:", e);
      // FIX-237: its record was saved with the file, so a refusal here (it was complete already) still has it on the list
      const s = await apiFetch(`/imports/${encodeURIComponent(runId)}/standing`).catch(() => null);
      setSavedRecord(s && s.in && !s.undone ? { id: runId, name: s.name, reconciled: true, findings: [] } : { error: errorMessage(e, "This import is not on your Imports list.") });
    }
  };

  const doImport = async () => {
    if (!submission) return;
    setBuilding(true); setErr(""); lost.clear();
    const tWrite0 = Date.now();
    // TRANS-1 Part 3 — the run id is minted HERE, before a row is written, so
    // the gifts and the people this file creates carry it and the Move Report
    // can scope itself to this one file. The same id is handed to POST
    // /imports below, which is the row the report reads its file side from.
    // FIX-237: once per preview (buildNow), and the same one for every press.
    try {
      if (giftAlone) {
        // Part 2.5 — gifts alone, linked to the org's existing records
        const allItems = submission.giftAloneItems || [];
        setProgressText(`Linking ${fmtN(allItems.length)} gifts to your existing records…`);
        const giftRows = allItems.map(i => ({ donorExternalId: i.donorId, email: i.email || "", name: i.name || "", line: i.line, ...i.gift }));
        const res = await apiFetch("/donors/import-combined", { method: "POST", body: JSON.stringify({ donors: [], gifts: giftRows, linkToExisting: true, importId: runId, run: runFacts(), ...pledgeAnswers }) });
        if (res.alreadyIn) { lost.saved(runId); setBuilding(false); return; }   // an earlier press of this same import is in
        setResult({ ...res, giftAlone: true });
        await recordRun(res, null, runId);
      } else {
        setWriteStep(1);
        setProgressText(`Step 1 of 3: writing ${fmtN(submission.donors.length)} donors + ${fmtN(submission.gifts.length)} gifts, one transaction, all or nothing…`);
        const donors = submission.donors.map(({ _line, _freqMonthlyClaim, _staleChargeClaim, staleFrequency, address1, ...d }) => d);
        // FIX-237: the pledges and folds go with the file, so they are kept with it if this screen never gets to ask for them
        const semantics = {
          // IMPORT-13: the name and email ride too, so a Pledges sheet keyed by name finds its person
          pledges: submission.pledges.pledges.map(p => ({ donorExternalId: p.donorExternalId, donorName: p.donorName, donorEmail: p.donorEmail, amount: p.amount, date: p.date, dueDate: p.dueDate, dueStated: p.dueStated, pledgedOn: p.pledgedOn, externalId: p.externalId, status: p.status })),
          // BUILD-83 FIX — send the fold in the shape the persist path stores:
          // surviving + an ARRAY of folded identities with their source ids and
          // gift ids, so every fold gets an undo record. (The old flat string
          // was silently skipped and 266 folds went unlogged.)
          merges: submission.merges.map(m => ({
            surviving: m.surviving, survivingEmail: m.survivingEmail || "", folded: m.folded,
          })),
          fileStats: submission.fileStats,
        };
        const res = await apiFetch("/donors/import-combined", { method: "POST", body: JSON.stringify({
          donors, gifts: submission.gifts, emailMarks: submission.emailMarks, identityResolved: true, importId: runId, run: runFacts(), semantics, ...pledgeAnswers,
        })});
        if (res.alreadyIn) { lost.saved(runId); setBuilding(false); setProgressText(""); setWriteStep(0); return; }
        setWriteStep(2);
        setProgressText("Step 2 of 3: routing pledges and merges…");
        // FIX-60: with the import's id, so Undo import takes these pledges with the gifts
        const sem = await apiFetch("/donors/import-semantics", { method: "POST", body: JSON.stringify({ importId: runId, ...semantics }) })
          .catch(e => { if (answerLost(e)) throw e; return { error: e.message }; });
        setResult({ ...res, semantics: sem });
        setWriteStep(3);
        setProgressText("Step 3 of 3: saving the import record…");
        await recordRun(res, sem, runId);
      }
      readPaid(runId);
      setTiming(t => ({ ...(t || {}), write: (Date.now() - tWrite0) / 1000 }));
      setStep("result");   // the Done button hands control back (onImported closes the modal + reloads)
    } catch (e) {
      rethrowProgrammerError(e);
      console.error("workbook import failed:", e);
      if (!answerLost(e) || !(await lost.ask(runId, e))) setErr(errorMessage(e, "Import failed, nothing was written."));
    }
    setBuilding(false); setProgressText(""); setWriteStep(0);
  };

  // ─────────────────────────── RENDER ───────────────────────────
  const btn = (label, onClick, opts = {}) => (
    <button type="button" onClick={onClick} disabled={opts.disabled}
      data-testid={opts.testid} data-commit={opts.commit ? "" : undefined}
      style={{ background: opts.secondary ? "transparent" : T.greenDk, color: opts.secondary ? T.ink3 : T.onFill,
               border: opts.secondary ? `1px solid ${T.bg3}` : "none", borderRadius: 10, padding: "11px 18px",
               fontSize: 13.5, fontWeight: 700, cursor: opts.disabled ? "default" : "pointer", opacity: opts.disabled ? 0.5 : 1 }}>
      {label}
    </button>
  );

  const handBack = () => { if (onImported) onImported(); else onClose(); };
  if (lost.state === "in") return <SavedAnyway state="in" what="workbook" onDone={handBack} />;
  const asked = before && again !== before.importId;

  if (step === "sheets") {
    const importables = roled.filter(s => ["donors", "gifts", "pledges", "recurring"].includes(s.role));
    const donorsN = donorsSheet ? donorsSheet.rowCount : 0;
    const giftsN = giftSheets.reduce((a, s) => a + s.rowCount, 0);
    return (
      <div data-testid="wb-sheet-roles">
        <div style={{ fontSize: 15, fontWeight: 700, color: T.ink, marginBottom: 4 }}>This workbook is one import.</div>
        <div style={{ fontSize: 13, color: T.ink3, marginBottom: 14 }}>
          {fmtN(workbook.roled.length)} sheets, each with a role and the reason. Roles are editable; nothing marked “not data” or “superseded” imports without your say-so.
        </div>
        {legend.length > 0 && (
          <div style={{ background: T.gold100, border: `1px solid ${T.gold300}`, borderRadius: 10, padding: "10px 14px", marginBottom: 14 }}>
            <div style={{ fontSize: 10.5, fontWeight: 700, color: T.brassText, marginBottom: 4 }}>The file's own legend</div>
            {legend.map((l, i) => <div key={i} style={{ fontSize: 12.5, color: T.ink, lineHeight: 1.5 }}>“{l.text}” <span style={{ color: T.ink3 }}>from {l.sheet}</span></div>)}
          </div>
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {roled.map(s => (
            <div key={s.name} data-testid={`wb-sheet-${s.name}`} style={{ background: T.bg, border: "1px solid " + T.bg3, borderRadius: 10, padding: "10px 14px", opacity: ["chrome", "empty", "decoy"].includes(s.role) && !(s.role === "decoy" && includeDecoy) ? 0.75 : 1 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: T.ink }}>{s.name}
                  <span style={{ fontSize: 11.5, fontWeight: 600, color: T.ink3, marginLeft: 8 }}>{s.rowCount ? fmtN(s.rowCount) + " rows" : "Not set"}</span>
                </div>
                <select value={s.role} onChange={e => setRoleOverrides(p => ({ ...p, [s.name]: e.target.value }))}
                  data-testid={`wb-role-${s.name}`}
                  style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 7, padding: "4px 8px", fontSize: 12, fontWeight: 700, color: ROLE_COLOR(s.role), cursor: "pointer" }}>
                  {Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div style={{ fontSize: 12, color: T.ink3, marginTop: 4, lineHeight: 1.45 }}>{s.evidence}</div>
              {s.chromeRows && s.chromeRows.filter(c => c.kind !== "blank").length > 0 && ["gifts", "donors"].includes(s.role) && (
                <div style={{ fontSize: 11.5, color: T.ink3, marginTop: 4 }}>
                  Not counted: {s.chromeRows.filter(c => c.kind !== "blank").map(c => `row ${c.line} (${c.kind.replace(/_/g, " ")}${c.amount != null ? ", " + fmt$(c.amount) : ""})`).join(" · ")}
                </div>
              )}
              <SecondSheet of={second.find(x => x.sheet === s.name)} />
              {s.role === "decoy" && (
                <label style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 8, fontSize: 12, color: T.terraText, cursor: "pointer" }}>
                  <input type="checkbox" checked={includeDecoy} onChange={e => setIncludeDecoy(e.target.checked)} style={{ marginTop: 2 }} />
                  <span>Import it anyway, this would add <strong>{fmt$(s.decoyDollars)}</strong> of gifts that look already-imported; anything duplicating a real sheet (same donor, date, amount) will be excluded and shown.</span>
                </label>
              )}
            </div>
          ))}
        </div>
        <div style={{ display: "flex", gap: 10, marginTop: 16, alignItems: "center" }}>
          {btn(giftAlone
            ? `Continue, link ${fmtN(giftsN)} gifts to your existing records →`
            : `Continue, one import: ${fmtN(donorsN)} donors + ${fmtN(giftsN)} gift rows${pledgeSheet ? ` + ${fmtN(pledgeSheet.rowCount)} pledges` : ""}${recurringSheet ? ` + ${fmtN(recurringN)} recurring` : ""} →`,
            () => setStep(answerable.length ? "signals" : "mapper"), { disabled: !importables.length || second.length > 0, testid: "wb-continue" })}
          {btn("← Back", onClose, { secondary: true })}
          {second.length > 0 && <span data-testid="wb-continue-why" style={{ fontSize: 12.5, color: T.ink }}>{secondWhy(second)}</span>}
        </div>
      </div>
    );
  }

  if (step === "signals") {
    return (
      <div data-testid="wb-signals">
        <div style={{ fontSize: 15, fontWeight: 700, color: T.ink, marginBottom: 4 }}>What the sheet knows that the cells don't.</div>
        <div style={{ fontSize: 13, color: T.ink3, marginBottom: 14 }}>Hidden rows, highlights and comments were detected on your data rows, never on titles, headers or subtotal rows, and never silently included or excluded. The file's legend is quoted where it speaks.</div>
        {signals.map(sig => {
          const chosen = signalAnswers[sig.id] !== undefined ? signalAnswers[sig.id] : (sig.defaultAnswer || null);
          return (
            <div key={sig.id} data-testid={`wb-signal-${sig.kind}`} data-signal-id={sig.id}
              style={{ background: T.bg, border: "1px solid " + T.bg3, borderRadius: 10, padding: "12px 14px", marginBottom: 10 }}>
              <div style={{ fontSize: 13, color: T.ink, lineHeight: 1.5, marginBottom: 8 }}>{sig.question}</div>
              {sig.kind === "comments" && (
                <div style={{ maxHeight: 130, overflowY: "auto", background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "6px 10px", marginBottom: 8 }}>
                  {(sig.comments || []).map((c2, j) => <div key={j} style={{ fontSize: 11.5, color: T.ink3 }}>row {c2.row}: “{c2.text}”</div>)}
                </div>
              )}
              {sig.kind === "hidden_column"
                ? <div style={{ fontSize: 12, color: T.ink3 }}>It stays unmapped unless you map it yourself on the next screen.</div>
                : (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {(sig.options || []).map(o => (
                      <label key={o.value} data-testid={`wb-opt-${sig.id}-${o.value}`}
                        style={{ fontSize: 12.5, color: T.ink, display: "flex", gap: 6, alignItems: "center", cursor: "pointer",
                                 border: `1px solid ${chosen === o.value ? T.greenLine : T.bg3}`, borderRadius: 8, padding: "6px 10px",
                                 background: chosen === o.value ? T.wash : "transparent" }}>
                        <input type="radio" name={sig.id} checked={chosen === o.value}
                          onChange={() => setSignalAnswers(p => ({ ...p, [sig.id]: o.value }))} />
                        {o.label}
                      </label>
                    ))}
                  </div>
                )}
              {sig.kind === "filled_rows" && !sig.legendText && (
                <div style={{ fontSize: 11.5, color: T.ink3, marginTop: 6 }}>Whatever you choose, the shade is recorded on each row so it isn't lost.</div>
              )}
            </div>
          );
        })}
        <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
          {btn("Continue to the mapping →", () => setStep("mapper"), { disabled: unanswered.length > 0, testid: "wb-signals-continue" })}
          {btn("← Back", () => setStep("sheets"), { secondary: true })}
        </div>
      </div>
    );
  }

  if (step === "mapper") {
    return (
      <div data-testid="wb-mapper">
        <div style={{ fontSize: 15, fontWeight: 700, color: T.ink, marginBottom: 4 }}>Every column, one decision.</div>
        <div style={{ fontSize: 13, color: T.ink3, marginBottom: 6 }}>Standard fields · your existing custom fields · a new custom field created right here. Exclusion-shaped columns route to the safety flags and can never become custom fields.</div>
        {mapperSheets.map(ms => {
          const stdList = ms.entity === "donor" ? STANDARD_DONOR_FIELDS : STANDARD_GIFT_FIELDS;
          const takenStd = new Set(ms.columns.map(c => { const t = targetOf(ms.name, c); return t.startsWith("std:") ? t.slice(4) : null; }).filter(Boolean));
          const conv = ms.convention && ms.convention.convention === "dmy"
            ? `${fmtN(ms.convention.slashCells)} dates on this sheet use day/month/year, ${fmtN(ms.convention.dayFirstEvidence)} would be impossible the other way (e.g. ${(ms.convention.dayFirstExamples || []).join(", ")}). Every slash date here reads day-first.`
            : ms.convention && ms.convention.convention === "mdy"
            ? `Dates on this sheet read month/day/year (${fmtN(ms.convention.monthFirstEvidence)} cases would be impossible day-first).`
            : null;
          return (
            <div key={ms.name} style={{ marginBottom: 10 }}>
              <SectionHead>{ms.name}: {ms.entity === "donor" ? "one row per person" : "one row per gift"}</SectionHead>
              {conv && (
                <div style={{ fontSize: 12, color: T.ink, background: T.bg, borderRadius: 8, padding: "7px 12px", marginBottom: 8 }}>{conv}</div>
              )}
              {ms.columns.map(col => {
                const t = targetOf(ms.name, col);
                return (
                  <div key={col.header} data-wb-col={col.header} style={{ borderTop: `1px solid ${T.bg3}`, padding: "8px 0" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: T.ink }}>
                        {col.header}
                        {col.hidden && <span style={{ fontSize: 10.5, fontWeight: 700, color: T.terraText, marginLeft: 8 }}>hidden column, not auto-mapped</span>}
                        <span style={{ fontSize: 11.5, fontWeight: 400, color: T.ink3, marginLeft: 8 }}>e.g. “{String(col.sample ?? "").slice(0, 28)}”</span>
                      </div>
                      {/* FIX (2026-09-09) — the ONE column-target dropdown. This
                          screen's own copy was the only one that had all three
                          groups; it is now the shared component every mapper
                          renders. */}
                      <ColumnTargetSelect
                        testId={`wb-map-${col.header}`}
                        header={col.header} entity={ms.entity}
                        standardFields={stdList.filter(f => !f.flag).map(f => ({ key: f.key, label: f.label }))}
                        cfDefs={cfDefs}
                        proposal={col.proposal}
                        value={t === "flag" ? "ignore" : t}
                        takenStd={takenStd}
                        locked={col.excl ? col.excl.flag : null}
                        evidence={col.excl ? `Values match the exclusion family, routed to ${col.excl.flag}; never a custom field.`
                          : t.startsWith("std:") ? (col.evidence || `mapped to ${t.slice(4)}`)
                          : t.startsWith("cf:") || t.startsWith("new:") ? `→ custom field “${(cfChoices[ms.name] || {})[col.header]?.label}”`
                          : proposalEvidenceText(col.proposal.type, col.proposal.evidence)}
                        onChange={v => setTarget(ms.name, col, v === "ignore" ? "ignore" : v)}
                        onCreateField={async draft => {
                          const created = await apiFetch("/custom-fields", { method: "POST", body: JSON.stringify({
                            entity: draft.entity, label: draft.label, type: draft.type, options: draft.options || [],
                            source: `import of ${fileName || "workbook"}`,
                          })});
                          setCfDefs(p => ({ ...p, [created.entity]: [...p[created.entity], created] }));
                          setMappingOverrides(p => ({ ...p, [ms.name]: { ...(p[ms.name] || {}), [col.header]: "" } }));
                          setCfChoices(p => ({ ...p, [ms.name]: { ...(p[ms.name] || {}), [col.header]: { action: "existing", entity: created.entity, key: created.key, fieldId: created.id, label: created.label } } }));
                          return created;
                        }}
                      />
                    </div>
                    {/* the old inline creator + evidence line lived here; both
                        are inside ColumnTargetSelect now, so there is one copy. */}
                  </div>
                );
              })}
            </div>
          );
        })}
        <div style={{ display: "flex", gap: 10, marginTop: 14, alignItems: "center" }}>
          {btn(building ? "Reading the workbook…" : "Review the import →", buildNow, { disabled: building, testid: "wb-review" })}
          {btn("← Back", () => setStep(answerable.length ? "signals" : "sheets"), { secondary: true, disabled: building })}
          {building && <span style={{ fontSize: 12.5, color: T.ink3 }}><Spin /> {progressText}</span>}
        </div>
        {err && <div style={{ color: T.terraText, fontSize: 12.5, marginTop: 8 }}>{err}</div>}
      </div>
    );
  }

  if (step === "summary" && submission) {
    const s = submission;
    const unbalancedNow = workbookUnbalanced(s), added = s.people ? s.people.added : [];   // IMPORT-13, FIX-194
    const reasonRows = {};
    for (const r of s.refusals) (reasonRows[r.reason] = reasonRows[r.reason] || []).push(r);
    const flagGroups = {};
    for (const f of s.flags) (flagGroups[f.kind] = flagGroups[f.kind] || []).push(f);
    const FLAG_LABEL = {
      percent_format: "amounts stored as a percentage, read as dollars",
      computed_formula: "amounts written as a formula, computed",
      gift_id_collision: "rows sharing a gift id with a different donor or amount, both imported",
      id_note: "identifiers the spreadsheet reformatted",
    };
    const REASON_LABEL = REASON_LABEL_RESULT;
    void _REASON_LABELS_MOVED_TO_MODULE_SCOPE;
    return (
      <div data-testid="wb-summary" data-commit-screen="">
        <div style={{ fontSize: 15, fontWeight: 700, color: T.ink, marginBottom: 10 }}>One import, fully accounted, before anything is written.</div>

        {/* BUILD-87 Part 1 — name this run. It is what the Imports list will
            call it in six months, so the file's own name is the default. */}
        <div style={{ marginBottom: 12 }}>
          <label htmlFor="wb-import-name" style={{ display: "block", fontSize: 10.5, fontWeight: 700, color: T.ink3, marginBottom: 4 }}>
            Name this import
          </label>
          <input id="wb-import-name" data-testid="wb-import-name" value={importName}
                 onChange={e => setImportName(e.target.value)} maxLength={120}
                 style={{ width: "100%", maxWidth: 380, fontSize: 14, padding: "8px 10px", border: "1px solid " + T.bg3, borderRadius: 8, color: T.ink, background: T.bgCard }} />
          <div style={{ fontSize: 11.5, color: T.ink3, marginTop: 4 }}>Shown on the receipt and on Settings → Imports.</div>
        </div>

        <div style={{ background: T.bg, borderRadius: 10, padding: "12px 14px", marginBottom: 12 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: T.ink, lineHeight: 1.7 }}>
            {giftAlone
              ? <><span style={{ color: T.greenText }}>{fmtN((s.giftAloneItems || []).length)}</span> gifts → your existing records</>
              : <><span style={{ color: T.greenText }}>{fmtN(s.totals.donors)}</span> donors</>}
            {s.totals.folded > 0 && <> (after <span title="review list below">{fmtN(s.totals.folded)} duplicate rows fold</span>)</>}
            {" · "}<span style={{ color: T.greenText }}>{fmtN(s.totals.gifts)}</span> gifts, {fmt$(s.totals.cash)}
            {s.pledges.pledges.length > 0 && <> · {fmtN(s.pledges.pledges.length)} pledges as commitments ({fmt$(s.pledges.totalPledged)}, $0 in cash)</>}
            {s.recurring.matched.length > 0 && <> · {countLabel(s.recurring.matched.length, "recurring giver")} found</>}
            {s.recurring.matched.length > 0 && <> · {fmtN(s.recurring.recovery.length)} failed sustainers to the recovery list · {fmtN(s.recurring.stale.length)} stale “Active” flags</>}
          </div>
          <NotMarked testid="wb-monthly-others" rows={s.recurring.listed} style={{ marginTop: 6 }} />
          {s.pledges.dateLine && <div data-testid="wb-pledge-dates" style={{ fontSize: 12.5, color: T.ink, marginTop: 6 }}>{s.pledges.dateLine}</div>}
          {peopleMatch && (
            <div data-testid="wb-people-match" style={{ fontSize: 12.5, color: T.ink, marginTop: 6 }}>
              <strong>{fmtN(peopleMatch.matched)}</strong> already in Steward, <strong>{fmtN(peopleMatch.new)}</strong> new.
              {peopleMatch.matched > 0 && <> Their gifts go on the person already here ({[peopleMatch.byKey.externalId && `${fmtN(peopleMatch.byKey.externalId)} by the ID in your file`, peopleMatch.byKey.email && `${fmtN(peopleMatch.byKey.email)} by email`, peopleMatch.byKey.name && `${fmtN(peopleMatch.byKey.name)} by a name only one person here has`].filter(Boolean).join(", ")}); nobody is added twice.</>}
            </div>
          )}
          <AddedPeople sub={s} here={peopleMatch ? peopleMatch.addedHere : 0} />
          <EmailMarks sub={s} whose={peopleMatch && peopleMatch.emails} />
          {(s.noteMentions || []).length > 0 && (
            <div data-testid="wb-note-mentions" style={{ fontSize: 12.5, color: T.ink, marginTop: 6 }}>
              {countLabel(s.noteMentions.length, "note")} {s.noteMentions.length === 1 ? "reads" : "read"} like {[...new Set(s.noteMentions.flatMap(m => m.flags))].map(f => ({ deceased: "deceased", doNotSolicit: "do not solicit", doNotContact: "do not contact", doNotMail: "do not mail", doNotEmail: "do not email" })[f] || f).join(", ")}; {noteFlags === "apply" ? "you chose to mark them as the notes say." : "nothing was changed."}
              {" "}<label style={{ whiteSpace: "nowrap" }}><input type="checkbox" data-testid="wb-note-flags" checked={noteFlags === "apply"} disabled={building}
                onChange={e => { const v = e.target.checked ? "apply" : "list"; setNoteFlags(v); buildNow({ noteFlags: v }); }} /> Mark them as the notes say</label>
              <details style={{ marginTop: 4 }}><summary style={{ cursor: "pointer" }}>See the notes</summary>
                {s.noteMentions.slice(0, 100).map(m => <div key={m.line} style={{ fontSize: 12 }}>Row {m.line}: {m.name}: "{m.note}"{m.from === "comment" ? " (a cell comment)" : ""}</div>)}
                {s.noteMentions.length > 100 && <div style={{ fontSize: 12 }}>and {fmtN(s.noteMentions.length - 100)} more.</div>}
              </details>
            </div>
          )}
          {s.exclusionSummary && s.exclusionSummary.total > 0 && (
            <div style={{ fontSize: 12.5, color: T.ink, marginTop: 6 }}>
              <strong>{fmtN(s.exclusionSummary.total)}</strong> people carry an exclusion (deceased / do-not-contact family) and stay off every ask surface, from {fmtN(s.exclusionSummary.rowsFound || s.exclusionSummary.total)} rows{(s.exclusionSummary.foldedIntoSurvivors || 0) > 0 ? ` (${fmtN(s.exclusionSummary.foldedIntoSurvivors)} of them fold into a duplicate)` : ""}, including {s.exclusionSummary.fromHidden} hidden rows, {s.exclusionSummary.fromFill} highlighted, {s.exclusionSummary.fromComments} from comments.
            </div>
          )}
        </div>

        {linkPreview && (
          <div data-testid="wb-link-preview" style={{ background: T.bg, borderRadius: 10, padding: "10px 14px", marginBottom: 12, fontSize: 12.5, color: T.ink }}>
            <strong>{fmtN(linkPreview.linkable)}</strong> of these gifts link to donors already in Steward, {fmtN(linkPreview.byKey?.donorId || 0)} by Donor ID, {fmtN(linkPreview.byKey?.email || 0)} by email, {fmtN(linkPreview.byKey?.name || 0)} by name. {fmtN(linkPreview.refusedCount)} match nothing and will be refused with their rows, never invented as new donors.
          </div>
        )}
        {pledgePays && <PledgePays p={pledgePays} onCount={countPledges} style={{ margin: "0 0 12px" }} />}
        {/* IMPORT-7: every count says what it counts. The receipt called the
            89,681 gift rows it wrote and set aside the rows of the file, and
            this ledger had 92,227 (every gift row in the gift sheets): two
            true counts under one label. Each line names its sheet and its unit, and the
            gift sheets add up to the workbook's line. */}
        <SectionHead>Every row, one disposition, per sheet and for the workbook</SectionHead>
        <div data-testid="wb-ledger" style={{ background: T.bg, borderRadius: 10, padding: "10px 14px", marginBottom: 12, fontSize: 12.5, color: T.ink }}>
          {donorsSheet && (
            <div data-testid="wb-ledger-people" style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "2px 0" }}>
              <span>{donorsSheet.name}</span>
              <span>{countLabel(s.people.rows, "row")} in the {donorsSheet.name} sheet = {countLabel(s.people.fromSheet, "person", "people")} + {fmtN(s.people.folded)} folded into another row{s.people.setAside > 0 && ` + ${fmtN(s.people.setAside)} set aside`} {unbalancedNow.some(x => x.sheet === donorsSheet.name) ? "✗ doesn't add up" : "✓"}</span>
            </div>
          )}
          {added.length > 0 && (
            <div data-testid="wb-ledger-added" style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "2px 0" }}>
              <span>Only on {onlyOn(added)}</span>
              <span>{countLabel(added.length, "person", "people")} added</span>
            </div>
          )}
          {s.reconciliation.perSheet.map(ps => (
            <div key={ps.sheet} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "2px 0" }}>
              <span>{ps.sheet}</span>
              <span>{fmtN(ps.rowsInFile)} gift rows in the {ps.sheet} sheet = {fmtN(ps.imported)} to import + {fmtN(ps.refused)} refused + {fmtN(ps.routed)} routed {ps.balanced ? "✓" : "✗ doesn't add up"}</span>
            </div>
          ))}
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "4px 0 0", fontWeight: 700, borderTop: `1px solid ${T.bg3}`, marginTop: 4 }}>
            <span>Workbook</span>
            <span data-testid="wb-invariant">{fmtN(s.reconciliation.workbook.rowsInFile)} gift rows in the gift sheets = {fmtN(s.reconciliation.workbook.imported)} to import + {fmtN(s.reconciliation.workbook.refused)} refused + {fmtN(s.reconciliation.workbook.routed)} routed {s.reconciliation.workbook.balanced ? "✓ balanced" : "✗"}</span>
          </div>
        </div>

        {Object.keys(flagGroups).length > 0 && (<>
          <SectionHead>Imported with a flag, review later</SectionHead>
          <div style={{ background: T.bg, borderRadius: 10, padding: "10px 14px", marginBottom: 12 }}>
            <div style={{ fontSize: 11.5, color: T.ink3, marginBottom: 6 }}>These rows LANDED. They're listed because the cell said something worth a second look.</div>
            {Object.entries(flagGroups).sort((a, b) => b[1].length - a[1].length).map(([kind, rows]) => (
              <div key={kind} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 12.5, color: T.ink, padding: "3px 0" }}>
                <span>{FLAG_LABEL[kind] || kind}: <strong>{fmtN(rows.length)}</strong> <span style={{ color: T.ink3 }}>e.g. “{String(rows[0].text).slice(0, 70)}”</span></span>
                <button onClick={() => downloadCsv(`flagged-${kind}.csv`, rows, ["sheet", "line", "kind", "text", "dollars"])}
                  style={{ background: "transparent", border: "1px solid " + T.bg3, borderRadius: 7, padding: "3px 10px", fontSize: 11.5, color: T.ink3, cursor: "pointer" }}>Download</button>
              </div>
            ))}
          </div>
        </>)}

        <SectionHead>Set aside, by reason, every row has its sheet, row number and reason</SectionHead>
        <div style={{ background: T.bg, borderRadius: 10, padding: "10px 14px", marginBottom: 12 }}>
          {Object.entries(reasonRows).sort((a, b) => b[1].length - a[1].length).map(([reason, rows]) => (
            <div key={reason} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 12.5, color: T.ink, padding: "3px 0" }}>
              <span>{REASON_LABEL[reason] || reason}: <strong>{fmtN(rows.length)}</strong>{rows.some(r => r.dollars) ? ` (${fmt$(rows.reduce((a, r) => a + (r.dollars || 0), 0))})` : ""}</span>
              <button onClick={() => downloadCsv(`refused-${reason}.csv`, rows, ["sheet", "line", "id", "reason", "detail", "dollars", "formula"])}
                style={{ background: "transparent", border: "1px solid " + T.bg3, borderRadius: 7, padding: "3px 10px", fontSize: 11.5, color: T.ink3, cursor: "pointer" }}>Download</button>
            </div>
          ))}

          {(s.routed.refunds.length + s.routed.inKind.length + s.routed.pledges.length + s.routed.softCredits.length + s.routed.reversals.length) > 0 && (
            <div style={{ fontSize: 12.5, color: T.ink3, padding: "3px 0" }}>
              Routed to their own surfaces (never dropped): {[
                s.routed.refunds.length && `${fmtN(s.routed.refunds.length)} refunds/negatives`,
                s.routed.inKind.length && `${fmtN(s.routed.inKind.length)} in-kind`,
                s.routed.pledges.length && `${fmtN(s.routed.pledges.length)} pledge rows`,
                s.routed.softCredits.length && `${fmtN(s.routed.softCredits.length)} soft credits`,
                s.routed.reversals.length && `${fmtN(s.routed.reversals.length)} positive reversals (need a human)`,
              ].filter(Boolean).join(" · ")}
            </div>
          )}
        </div>

        {s.totalRows.length > 0 && (<>
          <SectionHead>The file's own totals, reconciled</SectionHead>
          <div style={{ background: T.bg, borderRadius: 10, padding: "10px 14px", marginBottom: 12, fontSize: 12.5, color: T.ink }}>
            {s.totalRows.map(tr => {
              // Part 2.5 — four terms and a residual, and the file's own total is
              // never called "stale": it is the source system's figure.
              const unexplained = Math.round((tr.stated - (tr.imported + tr.refusedAbs + tr.routedAbs)) * 100) / 100;
              return (
                <div key={tr.sheet} style={{ padding: "4px 0", lineHeight: 1.55 }}>
                  <strong>{tr.sheet}</strong>: the file says {fmt$(tr.stated)}; imported {fmt$(tr.imported)}; refused {fmt$(tr.refusedAbs)} ({fmtN(tr.refusedCount)} rows); routed {fmt$(tr.routedAbs)} ({fmtN(tr.routedCount)} rows)
                  {Math.abs(unexplained) >= 0.01
                    ? <span style={{ color: T.terraText }}>; unexplained {fmt$(unexplained)}</span>
                    : <span style={{ color: T.ink3 }}>; nothing unexplained</span>}.
                </div>
              );
            })}
            {s.totalRows.some(tr => Math.abs(Math.round((tr.stated - (tr.imported + tr.refusedAbs + tr.routedAbs)) * 100) / 100) >= 0.01) && (
              <div style={{ fontSize: 11.5, color: T.terraText, marginTop: 6 }}>
                Import confidence: reconciled within {fmt$(Math.max(...s.totalRows.map(tr => Math.abs(Math.round((tr.stated - (tr.imported + tr.refusedAbs + tr.routedAbs)) * 100) / 100))))}.
              </div>
            )}
          </div>
        </>)}

        <SectionHead>Largest gifts about to land</SectionHead>
        <div style={{ background: T.bg, borderRadius: 10, padding: "10px 14px", marginBottom: 12, fontSize: 12.5, color: T.ink }}>
          {s.largestGifts.map((g, i) => <div key={i} style={{ display: "flex", justifyContent: "space-between", padding: "2px 0" }}><span>{g.name}</span><span>{fmt$(g.dollars)} · {displayDate(g.date)||g.date}</span></div>)}
        </div>

        {s.merges.length > 0 && (<>
          <SectionHead>Duplicate people folded, review list ({fmtN(s.merges.length)}, undo after import)</SectionHead>
          <div style={{ background: T.bg, borderRadius: 10, padding: "10px 14px", marginBottom: 12, maxHeight: 140, overflowY: "auto" }}>
            {s.merges.slice(0, 300).flatMap((m, i) => (m.folded || []).map((f, j) => (
              <div key={`${i}-${j}`} style={{ fontSize: 11.5, color: T.ink3, padding: "1px 0" }}>
                <strong style={{ color: T.ink }}>{f.label}</strong> (id <span title={`raw cell: ${f.externalDonorId}`}>{normalisedId(f.externalDonorId)}</span>) folds into <strong style={{ color: T.ink }}>{m.surviving}</strong>, {f.via}; {f.giftIds && f.giftIds.length ? `${countLabel(f.giftIds.length, "gift")} come with them and can be split back out.` : "gifts posted to either id land on the surviving record."}
              </div>
            )))}
          </div>
        </>)}

        {s.columnNotes.length > 0 && s.columnNotes.map((n, i) => <div key={i} style={{ fontSize: 11.5, color: T.ink3, marginBottom: 8 }}>{n}</div>)}

        {unbalancedNow.length > 0 && <div role="alert" data-testid="wb-unbalanced" style={{ fontSize: 15, fontWeight: 700, color: T.terraText, margin: "4px 0 10px" }}>
          {unbalancedSentence(unbalancedNow)}</div>}
        {asked && <ImportedBefore q={before} setAnswer={a => setAgain(a.importAgain)} onClose={onClose} disabled={building} />}
        <SavedAnyway state={lost.state} what="workbook" />
        <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: asked ? 12 : 4 }}>
          {btn(building ? "Importing…" : `Import ${fmtN(s.totals.donors)} donors + ${fmtN(s.totals.gifts)} gifts →`, doImport, { disabled: building || !!asked || unbalancedNow.length > 0, testid: "wb-import", commit: true })}
          {btn("← Back", () => setStep("mapper"), { secondary: true, disabled: building })}
          {building && lost.state !== "asking" && <span style={{ fontSize: 12.5, color: T.ink3 }}><Spin /> {progressText}</span>}
        </div>
        {building && lost.state !== "asking" && writeStep > 0 && (
          <div data-testid="wb-progress" role="progressbar" aria-valuemin={0} aria-valuemax={3} aria-valuenow={writeStep - 1}
               style={{ height: 6, background: T.bg3, borderRadius: 3, marginTop: 10, overflow: "hidden" }}>
            <div style={{ width: `${((writeStep - 1) / 3) * 100}%`, height: "100%", background: T.greenDk, transition: "width .3s" }} />
          </div>
        )}
        <div style={{ fontSize: 11.5, color: T.ink3, marginTop: 8 }}>One transaction: if anything fails mid-way, nothing lands, never a half-imported org.</div>
        {err && <div style={{ color: T.terraText, fontSize: 12.5, marginTop: 8 }}>{err}</div>}
      </div>
    );
  }

  if (step === "result" && result) {
    // ── Part 2.1 — SHOWN IS APPLIED. The pre-write summary was a promise; the
    // server read these back from the database after commit. Any mismatch is a
    // data-loss bug and it says so here, in red, with both numbers.
    // ── The receipt (items 2 + 3). The promise is a DECLARED FIELD LIST
    // (shared/importShape.js IMPORT_PROMISE_FIELDS); the receipt is that same
    // list read back from the database after commit. Deriving both from one
    // list is what stops them drifting — a figure added to the summary with no
    // way to read it back shows up here as "not read back", not as silence.
    // FIX-138: what is already here, or waiting for her answer, is accounted for (shared/workbookReceipt.js), never a loss.
    const end = workbookEnd(submission, result, result.semantics || null, lateErrors), { checks, differs: mismatches, unread: notReadBack } = end;
    const fmtVal = (c2, v) => c2.money ? fmt$(v) : fmtN(v);
    // BUILD-87 Part 2 — the sentence, the three numbers and the balance line,
    // all from the ONE reconciliation the write returned.
    const leadSentence = leadSentenceFor(result, result.semantics || null, end);
    const resultRecon = result.reconciliation && result.reconciliation.rows ? result.reconciliation : null;
    const resultBalanced = !!(resultRecon && resultRecon.balanced);
    const noteLine = { fontSize: 13, color: T.ink, lineHeight: 1.5, margin: "0 0 14px" };
    const refusalRows = submission ? submission.refusals : [];
    const monthlyOthers = submission ? submission.recurring.listed : [];   // FIX-292
    const refusalsByReason = {};
    for (const r of refusalRows) (refusalsByReason[r.reason] = refusalsByReason[r.reason] || []).push(r);
    return (
      <div data-testid="wb-result">
        {/* BUILD-87 Part 2 — THE SENTENCE COMES FIRST, BEFORE ANY NUMBER, and
            it is built from the decisions this person made, not from copy. */}
        {/* IMPORT-13: a figure that differs is the headline, never fine print */}
        {receiptDiffHeadline(mismatches, fmtVal) && <div role="alert" data-testid="wb-not-finished" style={{ fontSize: 19, lineHeight: 1.5, fontWeight: 700, color: T.terraText, marginBottom: 12, maxWidth: "52ch" }}>
          {receiptDiffHeadline(mismatches, fmtVal)}</div>}
        <div data-testid="wb-lead-sentence" style={{ fontSize: 19, fontWeight: 300, lineHeight: 1.55, color: T.ink, marginBottom: 16, maxWidth: "46ch" }}>
          {leadSentence}
        </div>
        {result.spouses && <div data-testid="wb-spouses" style={noteLine}>{result.spouses.sentence}</div>}{/* FIX-316 */}
        <RemindersToday list={result.remindersToday} />

        {/* Then the three numbers that matter, large. */}
        <div data-testid="wb-headline-numbers" style={{ display: "flex", gap: 36, flexWrap: "wrap", marginBottom: 14 }}>
          <div>
            <div style={headNumLabel}>{capitalize(t("giver", 2) || "donors")}</div>
            <div data-testid="wb-head-donors" style={headNum}>{fmtN(end.donors)}</div>
          </div>
          <div>
            <div style={headNumLabel}>Gifts</div>
            <div data-testid="wb-head-gifts" style={headNum}>{fmtN(end.gifts)}</div>
          </div>
          <div>
            <div style={headNumLabel}>Dollars</div>
            <div data-testid="wb-head-dollars" style={headNum}>{fmt$(end.dollars)}</div>
          </div>
        </div>

        {/* Then the balance line. */}
        {resultRecon && (
          <div data-testid="wb-result-balance" style={{ fontSize: 12.5, color: resultBalanced ? T.ink3 : T.terraText, marginBottom: 12 }}>
            {fmtN(resultRecon.rows.inFile)} gift rows sent from the gift sheets = {fmtN(end.rows.created)} gift rows written + {fmtN(end.rows.skipped)} set aside + {fmtN(end.rows.errored)} errored {resultBalanced ? "✓" : "✗"}
            {submission && submission.reconciliation && submission.reconciliation.workbook.rowsInFile !== resultRecon.rows.inFile && (
              <> · the other {fmtN(submission.reconciliation.workbook.rowsInFile - resultRecon.rows.inFile)} of the {fmtN(submission.reconciliation.workbook.rowsInFile)} gift rows in the gift sheets were refused or routed before the write, each listed below</>
            )}
          </div>
        )}
        {/* BUILD-87 Part 1 — the run is on the record, by name. A failure to
            record says so: an import nobody can find later is the hole. */}
        {savedRecord && (
          <div data-testid="wb-import-recorded" style={{ fontSize: 12.5, color: savedRecord.error ? T.terraText : T.ink3, marginBottom: 10 }}>
            {savedRecord.error
              ? `Recorded on this screen only, ${savedRecord.error}`
              : <>Saved as <strong style={{ color: T.ink }}>{savedRecord.name}</strong> find it again under Settings → Imports.</>}
          </div>
        )}
        {/* NUMBERS-5: the one Undo, the same as every import receipt's: the
            whole workbook (people, gifts, pledges) comes out together. */}
        {savedRecord && !savedRecord.error && savedRecord.id && (
          <div style={{ marginBottom: 12 }}><ImportUndo importId={savedRecord.id} /></div>
        )}
        {/* FIX-138 item 5: what isn't finished yet, each in the same place */}
        {result.recentQueued > 0 && result.importId && <ImportProgress runId={result.importId} onDone={r => { setLateErrors(r.errors || []); readPaid(result.importId); }} />}
        {paid && <div data-testid="wb-pledges-paid" style={noteLine}><PledgesPaid sentence={paid.pledgesPaidSentence} rows={paid.pledgesPaidRows} /></div>}
        {end.late && <div role="alert" data-testid="wb-late-failed" style={noteLine}>{end.late}</div>}
        {end.waiting && <div data-testid="wb-waiting" style={noteLine}>{end.waiting}</div>}
        {end.toCheck.slice(0, 3).map(x => <div key={x} data-testid="wb-to-check" style={noteLine}>{x}</div>)}
        {end.toCheck.length > 3 && <details data-testid="wb-to-check-more" style={noteLine}>
          <summary style={{ cursor: "pointer" }}>{`See ${fmtN(end.toCheck.length - 3)} more to check`}</summary>
          {end.toCheck.slice(3).map(x => <div key={x} data-testid="wb-to-check" style={{ marginTop: 6 }}>{x}</div>)}
        </details>}
        {checks.length > 0 && (
          <div data-testid="wb-readback" style={{ background: (mismatches.length || notReadBack.length) ? T.terra100 : T.bg, border: `1px solid ${(mismatches.length || notReadBack.length) ? T.terra200 : T.bg3}`, borderRadius: 10, padding: "10px 14px", marginBottom: 12 }}>
            <div style={{ fontSize: 10.5, fontWeight: 700, color: (mismatches.length || notReadBack.length) ? T.terraText : T.ink3, marginBottom: 6 }}>
              {mismatches.length ? "What we showed you does NOT match what was written"
                : notReadBack.length ? "Checked against the database, some figures could not be read back"
                : "Checked against the database after writing"}
            </div>
            {checks.map(c2 => {
              // Red only for a real difference; a check mark only when nothing on the line is left to do.
              const said = receiptLineWords(c2, fmtVal);
              return (
                <div key={c2.key} data-testid={`wb-line-${c2.key}`} style={{ fontSize: 12.5, color: said.bad ? T.terraText : T.ink, display: "flex", justifyContent: "space-between", gap: 8, padding: "2px 0" }}>
                  <span>{c2.label}</span>
                  <span style={{ textAlign: "right" }}>{said.text}{said.mark ? " ✓" : ""}</span>
                </div>
              );
            })}
          </div>
        )}

        {/* item 3 — the set-aside list belongs on the receipt too, with its
            downloads: the pre-write screen is the promise, this is what
            actually happened, and a row nobody can list is a row nobody can
            chase. */}
        {monthlyOthers.length > 0 && <div style={{ background: T.bg, borderRadius: 10, padding: "10px 14px", marginBottom: 12 }}><NotMarked testid="wb-result-monthly-others" rows={monthlyOthers} /></div>}
        {Object.keys(refusalsByReason).length > 0 && (
          <div data-testid="wb-result-refusals" style={{ background: T.bg, borderRadius: 10, padding: "10px 14px", marginBottom: 12 }}>
            <div style={{ fontSize: 10.5, fontWeight: 700, color: T.ink3, marginBottom: 6 }}>Set aside, by reason, every row has its sheet, row number and reason</div>
            {Object.entries(refusalsByReason).sort((a, b) => b[1].length - a[1].length).map(([reason, rows]) => (
              <div key={reason} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 12.5, color: T.ink, padding: "3px 0" }}>
                <span>{REASON_LABEL_RESULT[reason] || reason}: <strong>{fmtN(rows.length)}</strong>{rows.some(r => r.dollars) ? ` (${fmt$(rows.reduce((a, r) => a + (r.dollars || 0), 0))})` : ""}</span>
                <button onClick={() => downloadCsv(`refused-${reason}.csv`, rows, ["sheet", "line", "id", "reason", "detail", "dollars", "formula"])}
                  style={{ background: "transparent", border: "1px solid " + T.bg3, borderRadius: 7, padding: "3px 10px", fontSize: 11.5, color: T.ink3, cursor: "pointer" }}>Download</button>
              </div>
            ))}
          </div>
        )}
        {timing && (
          // BUILD-83 FIX (item 5) — two different measurements, each named.
          <div style={{ fontSize: 12.5, color: T.ink3, marginBottom: 8 }}>
            {timing.toSummary != null && <>Time to summary: {timing.toSummary.toFixed(1)}s (reading the file and reconciling it). </>}
            {timing.write != null && <>Time in the write: {timing.write.toFixed(1)}s.</>}
          </div>
        )}
        {result.semantics && !result.semantics.error && (
          <div style={{ fontSize: 12.5, color: T.ink3, marginBottom: 8 }}>
            {fmtN(result.semantics.counts?.pledges || 0)} pledges recorded as commitments · {fmtN(result.semantics.counts?.merges || 0)} merges logged for undo.
          </div>
        )}
        {/* IMPORT-2: the next file, offered quietly (an outline, not a second primary). */}
        <button type="button" data-testid="wb-bring-notes" onClick={() => { if (onImported) onImported(); else onClose(); setTimeout(() => window.dispatchEvent(new Event("steward:history-import")), 0); }}
          style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 10, padding: "10px 16px", color: T.ink, fontSize: 13.5, fontWeight: 700, cursor: "pointer", marginRight: 8, fontFamily: "inherit" }}>
          Bring your notes and history
        </button>
        {/* ONE primary action. No confetti, no second button competing with it. */}
        {btn(onOpenHome ? "Open Home" : "Done", () => {
          if (onImported) onImported(); else onClose();
          if (onOpenHome) onOpenHome();
        }, { testid: "wb-done" })}
      </div>
    );
  }

  return <div style={{ padding: 20 }}><Spin /> Preparing…</div>;
}

export default WorkbookImport;
