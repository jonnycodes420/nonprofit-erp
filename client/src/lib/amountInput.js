// POLISH-5 · AN AMOUNT IN A BOX READS LIKE MONEY. The award step showed the
// ask as "10000.00", the way a database writes it. A person writes
// "10,000.00", so the box starts that way, and what is sent is the plain
// number again (the commas are only for reading). JSX-free so a suite imports it.

import AMOUNT from "../../../shared/numbers/typedAmount.js";

// 1000000 cents → "10,000.00". Nothing reads as nothing.
export function toAmountInput(cents) {
  const v = Number(cents);
  if (cents == null || cents === "" || !Number.isFinite(v)) return "";
  return (v / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// "10,000.00" or "$10,000" → "10000.00" / "10000": what the server reads.
export function fromAmountInput(text) {
  return String(text == null ? "" : text).replace(/[$,\s]/g, "");
}

// FIX-70 item 4 · THE CHECK EVERY SAVE MAKES FIRST: `if (!amountsOk(f.amount, f.fmv)) return;`. An amount box
// (components/inputs/AmountInput.jsx) hands its form the plain number, or exactly what was typed when that isn't an
// amount. False means one of them isn't: the boxes say so, the first takes the cursor, and nothing is sent.
// A form that keeps cents never hears an unreadable box, so with nothing passed the boxes on screen are asked.
export const AMOUNT_CHECK = "steward:amount-check";
export const TYPED_PROBLEM = AMOUNT.TYPED_PROBLEM;
export const amountReads = v => !AMOUNT.readTyped(v).problem;   // asks without moving the cursor (a save on blur)
export const typedCents = v => AMOUNT.readTyped(v).cents ?? null;   // whole cents, or null for a blank or a misread
export function amountsOk(...values) {
  if (values.length ? values.every(amountReads) : !document.querySelector("input[data-amount-bad]")) return true;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(AMOUNT_CHECK));
    const el = document.querySelector("input[data-amount-bad]");
    if (el) el.focus();
  }
  return false;
}
