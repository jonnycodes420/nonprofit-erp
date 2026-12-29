// shared/workbookReceipt.js · FIX-138. WHAT THE WORKBOOK SCREEN SHOWED, BESIDE WHAT ITS IMPORT SAVED.
//
// The end of a workbook import puts each figure it showed (IMPORT_PROMISE_FIELDS) beside what the server read back from the
// database. It compared two numbers, so a gift that was already here read as a loss. THE ONE RULE for every line:
//
//     shown = written + already here + waiting for an answer
//
// Anything else is a real difference, and the screen says "Not finished". The screen and its test both ask this function.
//   · `here` and `waiting` for gifts and dollars come from the import's own ledger (reconciliation.skippedReasons).
//   · For donors, `written` is everyone in the file who is in Steward now, and `here` is how many of those already were.
//   · Monthly donors: `here` is somebody whose card Steward already charges, who isn't put on the list to reconnect.
//   · `toCheck` is a row whose "deceased" was not put on, because the person it matched, or the row it was joined to, has another name. deceasedToCheck names
//     them both, so the line is never `ok`, and it isn't a difference either.
//   · `differs` is a figure that doesn't add up, and the only thing that says "Not finished".
//   · A count that could not be read back is `readBack: false`. It is never `ok`.
//   · `late`: gifts from this month are written after the answer (GET /imports/:id/progress). One that then failed is not written, and
//     one Steward asks about by then is waiting: lateGifts reads them, and the lines and the big numbers follow.
// workbookEnd is everything the finish screen says, in one answer: the lines, the three big numbers, the sentence's totals and the notes.
import { IMPORT_PROMISE_FIELDS, buildImportPromise, importReceiptValue } from "./importShape/workbookSubmission.js";
import { plural } from "./countWords.js";

const HERE = ["external_id_already_imported", "same_gift_answered"], WAITING = ["same_gift_asked"], NOBODY = ["no_donor_match"];
// A gifts sheet with no people sheet writes gifts and nothing else.
const GIFTS_ONLY = ["gifts", "cash", "giftRowsAccounted"];
const tally = (bag, reasons) => reasons.reduce((t, r) => ({ rows: t.rows + (Number(((bag || {})[r] || {}).rows) || 0), dollars: t.dollars + (Number(((bag || {})[r] || {}).dollars) || 0) }), { rows: 0, dollars: 0 });

// The recent gifts that were not saved once their turn came: `errors` is the progress answer's own list.
export function lateGifts(errors) {
  const sum = list => ({ rows: list.length, dollars: list.reduce((t, e) => t + Math.round((Number(e.amount) || 0) * 100), 0) / 100, list });
  const all = Array.isArray(errors) ? errors.filter(Boolean) : [];
  return { failed: sum(all.filter(e => !e.asked)), asked: sum(all.filter(e => e.asked)) };
}

// sub: buildWorkbookSubmission's answer. res: /donors/import-combined's. sem: /donors/import-semantics's, when it was asked.
export function workbookChecks(sub, res, sem, late = lateGifts()) {
  const w = { ...((res && res.written) || {}), ...((sem && sem.written) || {}) }, ledger = (res && res.reconciliation) || {};
  if (w.gifts != null) w.gifts = Number(w.gifts) - late.failed.rows - late.asked.rows;
  if (w.cash != null) w.cash = Math.round((Number(w.cash) - late.failed.dollars - late.asked.dollars) * 100) / 100;
  const here = tally(ledger.skippedReasons, HERE), waiting = tally(ledger.skippedReasons, WAITING), nobody = tally(ledger.erroredReasons, NOBODY);
  waiting.rows += late.asked.rows; waiting.dollars += late.asked.dollars;
  let shown = buildImportPromise(sub).fields;
  if (sub.giftAloneItems) {
    // The rows that match nobody were named as refused before the write, so they are not promised as gifts.
    let cents = 0;
    for (const { gift } of sub.giftAloneItems) cents += Math.round(gift.amount * 100);
    shown = { ...Object.fromEntries(GIFTS_ONLY.map(k => [k, shown[k]])), gifts: sub.giftAloneItems.length - nobody.rows, cash: (cents - Math.round(nobody.dollars * 100)) / 100 };
  }
  const parts = {
    gifts: { here: here.rows, waiting: waiting.rows }, cash: { here: here.dollars, waiting: waiting.dollars },
    pledgePayments: { here: w.pledgePaymentsHere, waiting: w.pledgePaymentsWaiting },
    excluded: { toCheck: (w.notMarked || []).length + (((sub.exclusionSummary || {}).toCheck) || []).length }, sustainers: { here: w.sustainersHere },
    merges: { here: w.mergesHere }, pledges: { here: w.pledgesHere },
  };
  return IMPORT_PROMISE_FIELDS.filter(f => shown[f.key] !== undefined).map(f => {
    const p = parts[f.key] || {}, side = k => Number(p[k]) || 0;
    // every gift row is written, here, waiting, refused or routed: importReceiptValue adds the last two
    const written = f.key !== "giftRowsAccounted" ? w[f.key]
      : w.gifts == null ? undefined : importReceiptValue(f, sub, { gifts: Number(w.gifts) + here.rows + waiting.rows + nobody.rows });
    const readBack = written !== undefined && written !== null && Number.isFinite(Number(written));
    const line = { key: f.key, label: f.label, money: !!f.money, shown: shown[f.key], written, readBack, toCheck: side("toCheck"),
      here: f.key === "donors" ? Number(w.donorsHere) || 0 : side("here"), waiting: side("waiting") };
    // The server's own rows to check were promised as marks. The ones joined inside the file were not (workbookSubmission.js counts the person kept).
    const promised = f.key === "excluded" ? (w.notMarked || []).length : 0;
    const adds = readBack && Math.abs(Number(line.shown) - (Number(written) + side("here") + line.waiting + promised)) < 0.005;
    line.differs = readBack && !adds;
    line.ok = adds && !line.toCheck;
    return line;
  });
}

// The right side of one line. `fmt(line, n)` writes a figure. `mark`: a check mark, only when nothing on the line is left to do.
export function receiptLineWords(line, fmt) {
  const v = n => fmt(line, n);
  if (!line.readBack) return { text: `shown ${v(line.shown)} · not read back`, mark: false, bad: true };
  if (line.differs) return { text: `shown ${v(line.shown)} · written ${v(line.written)}`, mark: false, bad: true };
  if (line.toCheck) return { text: `${v(line.written)} marked, ${v(line.toCheck)} to check`, mark: false, bad: false };
  const mark = !line.waiting;
  if (line.key === "donors") {
    const made = Number(line.written) - line.here;
    return { text: !line.here ? v(line.written) : made > 0 ? `${v(made)} new, ${v(line.here)} already in Steward` : `${v(line.written)}, already in Steward`, mark, bad: false };
  }
  if (!line.here && !line.waiting) return { text: v(line.written), mark, bad: false };
  return { text: [`${v(line.written)} added`, line.here && `${v(line.here)} already here`, line.waiting && `${v(line.waiting)} waiting for your answer`].filter(Boolean).join(", "), mark, bad: false };
}

// "Your file says Bob Shore is deceased. That row matched Alice Shore, a different name, so nobody was marked deceased. Check Alice Shore's record."
function deceasedToCheck(list) {
  const seen = new Set(), out = [];
  for (const { inFile = "", here = "" } of list) {
    const key = `${inFile}|${here}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const who = inFile.trim(), rec = here.trim() || "somebody with no name", alike = who.toLowerCase() === rec.toLowerCase();
    out.push(`${who ? `Your file says ${who} is deceased.` : "A row in your file says somebody is deceased, and gives no name."} That row matched ${rec}`
      + `${!who ? "" : alike ? ", but their title, middle name or suffix differs" : ", a different name"}, so nobody was marked deceased. Check ${here.trim() ? `${rec}'s` : "that"} record.`);
  }
  return out;
}
const count = n => Number(n).toLocaleString("en-US");
const dollars = n => (n < 0 ? "-$" : "$") + Math.abs(Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function lateSentence({ rows, list }) {
  if (!rows) return null;
  const said = list.slice(0, 5).map(e => `${e.name || "somebody no longer in Steward"}, ${dollars(e.amount)}`);
  return `${count(rows)} recent ${plural(rows, "gift")} couldn't be saved: ${said.join("; ")}${rows > said.length ? `; and ${count(rows - said.length)} more` : ""}.`;
}
const waitingSentence = n => (!n ? null : n === 1 ? "1 gift looks like one already in Steward, so it wasn't added. Answer it under Connections, Statement imports."
  : `${count(n)} gifts look like ones already in Steward, so they weren't added. Answer them under Connections, Statement imports.`);

// -> { checks, differs, unread, donors, gifts, dollars, rows, totals, late, waiting, toCheck }. `totals` is what importLeadSentence takes.
export function workbookEnd(sub, res, sem, errors) {
  const late = lateGifts(errors), checks = sub ? workbookChecks(sub, res, sem, late) : [], at = k => checks.find(c => c.key === k) || {};
  const read = (k, or) => (at(k).readBack ? Number(at(k).written) : or), rec = (res && res.reconciliation) || {}, rows = rec.rows || {}, money = rec.dollars || {};
  const c = v => Math.round((Number(v) || 0) * 100), differs = checks.filter(x => x.differs), unread = checks.filter(x => !x.readBack);
  // A gifts sheet with no people sheet names nobody new: its donors are the people its gifts went to.
  const alone = !!(sub && sub.giftAloneItems), made = Number(res && res.created) || 0;
  const donors = alone ? Number(res && res.donorsUpdated) || 0 : read("donors", made), donorsHere = alone ? donors : at("donors").readBack ? at("donors").here : 0;
  const gifts = read("gifts", Number(res && res.giftsInserted) || 0), cash = read("cash", Number(money.created) || 0);
  const added = checks.some(x => !["donors", "excluded", "giftRowsAccounted"].includes(x.key) && Number(x.written) > 0) || donors > donorsHere;
  const waiting = at("gifts").waiting || 0, giftsHere = at("gifts").here || 0;
  return {
    checks, differs, unread, donors, gifts, dollars: cash,
    rows: { inFile: Number(rows.inFile) || 0, created: (Number(rows.created) || 0) - late.failed.rows - late.asked.rows, skipped: (Number(rows.skipped) || 0) + late.asked.rows, errored: (Number(rows.errored) || 0) + late.failed.rows },
    totals: { donors: alone && !donors ? null : donors, donorsHere, gifts, giftsHere, cents: c(cash),
      nothingNew: !added && !waiting && !unread.length && !differs.length && !Number(rows.errored) && !((sub && sub.refusals) || []).length && donorsHere + giftsHere > 0,
      balanced: !differs.length && !unread.length, unaccountedCents: c(money.inFile) - (c(money.created) + c(money.skipped) + c(money.errored)) },
    late: lateSentence(late.failed), waiting: waitingSentence(waiting),
    toCheck: deceasedToCheck([...((res && res.written && res.written.notMarked) || []), ...(((sub && sub.exclusionSummary) || {}).toCheck || [])]),
  };
}
