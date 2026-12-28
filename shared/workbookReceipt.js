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
//   · `toCheck` is a row whose "deceased" was not put on, because the person it matched, or the row it was joined to, has another name. Nothing on this screen names
//     that person yet, so the line stays a difference.
//   · A count that could not be read back is `readBack: false`. It is never `ok`.
import { IMPORT_PROMISE_FIELDS, buildImportPromise, importReceiptValue } from "./importShape/workbookSubmission.js";

const HERE = ["external_id_already_imported", "same_gift_answered"], WAITING = ["same_gift_asked"], NOBODY = ["no_donor_match"];
// A gifts sheet with no people sheet writes gifts and nothing else.
const GIFTS_ONLY = ["gifts", "cash", "giftRowsAccounted"];
const tally = (bag, reasons) => reasons.reduce((t, r) => ({ rows: t.rows + (Number(((bag || {})[r] || {}).rows) || 0), dollars: t.dollars + (Number(((bag || {})[r] || {}).dollars) || 0) }), { rows: 0, dollars: 0 });

// sub: buildWorkbookSubmission's answer. res: /donors/import-combined's. sem: /donors/import-semantics's, when it was asked.
export function workbookChecks(sub, res, sem) {
  const w = { ...((res && res.written) || {}), ...((sem && sem.written) || {}) }, ledger = (res && res.reconciliation) || {};
  const here = tally(ledger.skippedReasons, HERE), waiting = tally(ledger.skippedReasons, WAITING), nobody = tally(ledger.erroredReasons, NOBODY);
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
    line.ok = readBack && !line.toCheck && Math.abs(Number(line.shown) - (Number(written) + side("here") + line.waiting)) < 0.005;
    return line;
  });
}
