// shared/importEnd.js · FIX-260. What an import says when it ends, about the gifts that are not in yet, and "Nothing new" only when it is true.
// Pure, the same on the server, in the browser, on the Imports receipt and its PDF.
const count = n => Number(n).toLocaleString("en-US"), one = n => n === 1;
export const WHERE = "Settings, Connections, Statement imports";
// Shared with a workbook's end screen (shared/workbookReceipt.js, FIX-138).
export const waitingSentence = n => (!n ? null : one(n) ? "1 gift looks like one already in Steward, so it wasn't added. Answer it under Connections, Statement imports."
  : `${count(n)} gifts look like ones already in Steward, so they weren't added. Answer them under Connections, Statement imports.`);
// Before the import runs, beside the button.
export const willWaitSentence = n => (!n ? null : one(n) ? "1 gift looks like one already in Steward. It won't be added until an administrator says if it's the same gift."
  : `${count(n)} gifts look like ones already in Steward. They won't be added until an administrator says if they're the same gifts.`);
// The gifts of this file nobody has answered for, asked now or by an earlier file. `waits` is set by server/connections/sameGiftFile.js.
export function waitingOf(u) { const w = ((u && u.aside) || []).filter(a => a.waits); let cents = 0; for (const a of w) cents += a.cents || 0; return w.length ? { count: w.length, cents } : null; }
// Nothing was added: say so, and why. `updated`: people already here the file changed.
export function nothingAdded({ already = 0, waiting = 0, aside = 0, updated = 0 }) {
  const other = Math.max(0, aside - waiting);
  if (!waiting && !other && !updated) return "Nothing new: every row in this file was already here.";
  const said = [updated && `${count(updated)} ${one(updated) ? "person" : "people"} already here ${one(updated) ? "was" : "were"} updated`, already && `${count(already)} ${one(already) ? "row was" : "rows were"} already here`,
    waiting && `${count(waiting)} ${one(waiting) ? "gift waits" : "gifts wait"} for an answer`, other && `${count(other)} ${one(other) ? "row was" : "rows were"} set aside`].filter(Boolean);
  return `No new gifts or people were added: ${said.length > 1 ? said.slice(0, -1).join(", ") + " and " + said[said.length - 1] : said[0]}.`;
}
// Every row is set aside, so there is nothing to press Import for.
export const NOTHING = "Nothing was imported, because every row in this file is set aside. Each one says why, in the set-aside list.";
