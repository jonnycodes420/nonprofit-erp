// shared/pledgeDates.js · FIX-91 item 2. A PLEDGE HAS TWO DAYS: THE DAY IT WAS PROMISED AND THE DAY IT IS DUE.
//
// A sheet with "Pledge Date" and "Due Date" was read by its first date column, so a pledge was due on the day it was
// promised, and late the day after. Every door that reads pledges from a file asks this module which column is which: the
// sheet reader (sheetRead/columns.js), the workbook screen (importShape/workbookRows.js) and the gift ledger
// (importShape/ledger.js). Pledges have no column for the day they were promised, so it is kept on the pledge's note.
// With only a promised day, no due date was given, and none is made up. Pure: no DB, no clock.
const norm = h => String(h == null ? "" : h).toLowerCase().replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
const DUE = /^((pledge|payment|first payment|next payment|installment|instalment)( is)? )?due( date| on| by)?$|^(pledge )?date due$|^when due$/;
const PLEDGED = /^(pledge|pledged|promise|promised|commitment)( made)? date$|^date (pledged|promised|committed|of (pledge|promise|commitment))$|^(pledged|promised|committed|pledge made)( on)?$/;

export const isDueHeader = h => DUE.test(norm(h));
export const isPledgedOnHeader = h => PLEDGED.test(norm(h));

// The sheet reader's columns, once read: on a sheet with an amount, the due column and the promised column each take their
// own role, and "date" goes back to the first other column that read as one. `fits(col)`: its cells are dates.
export function placePledgeDates(cols, fits) {
  if (!cols.some(c => c.role === "amount" || c.role === "pledgeTotal")) return cols;
  const free = c => c.role == null || c.role === "date";
  const find = is => cols.find(c => free(c) && is(c.header) && fits(c));
  const due = find(isDueHeader), pledged = find(isPledgedOnHeader);
  const place = (c, role, reason) => { if (c) Object.assign(c, { role, by: "header", reason, mismatch: null, duplicateOf: null }); };
  place(due, "dueDate", `the header "${due && due.header}": the day each pledge is due`);
  place(pledged, "pledgedOn", `the header "${pledged && pledged.header}": the day each pledge was promised, never its due date`);
  if ((due || pledged) && !cols.some(c => c.role === "date")) {
    const next = cols.find(c => c.role == null && c.duplicateOf === "date");
    if (next) Object.assign(next, { role: "date", by: "header", reason: `the header "${next.header}"`, duplicateOf: null });
  }
  return cols;
}

// What the check page says about a promised-day column, or null. `dueHeader`: the due column's header, when there is one.
export function pledgedOnLine(header, dueHeader) {
  return `"${header}" is the day each pledge was promised. It is kept on the pledge's note, not used as its due date. `
    + (dueHeader ? `Each pledge is due on its "${dueHeader}".` : "Your file gives no due date for them, so none is set. You can set one on each pledge.");
}
