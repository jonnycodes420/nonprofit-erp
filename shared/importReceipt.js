// shared/importReceipt.js · TYPES-1 item 4. ONE RECEIPT FUNCTION.
//
// The fleet, one file: "Read 12 rows" (the browser, counting the header), then
// "11 rows = 8 + 3" (the preview: gifts + pledges + set aside, but not the
// person-only rows or the soft-credit row), then "10 rows, 8 + 2" (the
// receipt: the same parts, the pledge read a third way). Each surface added
// its own parts. Now one function counts the file from the typed rows
// (shared/importRowKind.js typedRows), and the preview's headline, the
// receipt, its PDF and the check page render what it returns:
//
//   rows in the file (the header and blank lines are not rows)
//     = gifts + pledge payments + refunds + pledges (their own line)
//       + soft credits (recognition, never money) + people only
//       + already here + set aside (a total line and an email alone are set aside, with their reasons)
//
// Dollars stay the footing's (server/imports/footing.js): money in the file =
// imported + set aside + errored, a soft credit never in it. Pure.
import { typedRows, lineKey } from "./importRowKind.js";

const n = (k, one, many) => `${Number(k).toLocaleString("en-US")} ${k === 1 ? one : many}`;
const MONEY = new Set(["gift", "pledge_payment", "refund", "pledge"]);

// u: the one reader's plan. already: Set of line keys (importRowKind.js lineKey) the database already held (the commit's dupLines).
// FIX-260 (was FIX-187 item 1): before the import runs, the lines Steward already has are the ones knownGifts.js marked.
export const alreadyHereLines = u => new Set([...((u && u.gifts) || []), ...((u && u.refunds) || [])].filter(g => g.alreadyHere).map(lineKey));
export function receiptOf(u, { already = alreadyHereLines(u) } = {}) {
  const t = typedRows(u || {});
  const parts = { gift: 0, pledge_payment: 0, refund: 0, pledge: 0, soft_credit: 0, monthly: 0, person: 0, already: 0, aside: 0 };
  const cents = { gift: 0, pledge_payment: 0, refund: 0, pledge: 0, soft_credit: 0, monthly: 0, person: 0, already: 0, aside: 0 };
  for (const r of t.rows) {
    const k = MONEY.has(r.kind) && already.has(lineKey(r)) ? "already" : r.kind;
    parts[k] = (parts[k] || 0) + 1;
    cents[k] = (cents[k] || 0) + (Number(r.cents) || 0);
  }
  const file = (u && u.rowLedger && u.rowLedger.read) || 0;
  const counted = Object.values(parts).reduce((a, b) => a + b, 0);
  const written = counted - parts.aside - parts.already;
  const two = t.second;   // FIX-112: lines that hold two gifts, a person's and their company's match
  const balanced = file + two === counted && !t.conflicts.length && !t.missing.length;
  return { file, written, parts, cents, balanced, ...(two ? { two } : {}), conflicts: t.conflicts, missing: t.missing, sentence: receiptSentence(file, parts, balanced, two) };
}
// The receipt's one line from its parts. ATLAS-14: a set-aside row fixed later (server/imports/setAsideFix.js)
// moves one row from set aside to gifts, and the line is said again from the same words.
export function receiptSentence(file, parts, balanced, two = 0) {
  const words = [
    [parts.gift, n(parts.gift, "gift", "gifts")],
    [parts.pledge_payment, n(parts.pledge_payment, "pledge payment", "pledge payments")],
    [parts.refund, n(parts.refund, "refund", "refunds")],
    [parts.pledge, n(parts.pledge, "pledge", "pledges")],
    [parts.soft_credit, n(parts.soft_credit, "soft credit", "soft credits")],
    [parts.monthly, n(parts.monthly, "row of monthly giving", "rows of monthly giving")],
    [parts.person, `${parts.person.toLocaleString("en-US")} ${parts.person === 1 ? "person" : "people"} only`],
    [parts.already, `${parts.already.toLocaleString("en-US")} already here`],
    [parts.aside, `${parts.aside.toLocaleString("en-US")} set aside`],
  ].filter(([k]) => k).map(([, w]) => w);
  return `${n(file, "row", "rows")} in the file${two ? `, ${two.toLocaleString("en-US")} of them ${two === 1 ? "a gift and its match" : "with a gift and its match"}` : ""} = ${words.join(" + ") || "nothing"} ${balanced ? "✓" : "✗"}`;
}
