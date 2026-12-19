// shared/numbers/typedAmount.js · FIX-70. DIGITS TO CENTS, AND AN AMOUNT TYPED IN A BOX. The part of amount.js every money box
// needs, on its own: a donor's giving page downloads this and not the reader for spreadsheets, deposit slips and sentences.
// amount.js builds on it and hands both out, so there is still one rule. CommonJS with no requires (client/vite.config.js).
"use strict";

// Half-up on the magnitude, so 1.005 is 101 cents and -1.005 is -101.
function roundHalfUp(cents) {
  const eps = Math.abs(cents) * Number.EPSILON * 4;
  return Math.round(cents + (cents >= 0 ? eps : -eps));
}

// Whole digits and fraction digits (as written) → cents, exactly. A fraction
// longer than two digits rounds half up on its third digit.
function digitsToCents(whole, frac) {
  const w = Number(whole || "0");
  const f = String(frac || "");
  let c = w * 100 + Number((f + "00").slice(0, 2));
  if (f.length > 2 && Number(f[2]) >= 5) c += 1;
  return c;
}

const MAX_LENGTH = 200;   // longer than any amount, so no pattern reads a page of spaces

// FIX-70 item 4 · AN AMOUNT TYPED IN A BOX. Stricter than a file's cell: a box takes digits, commas in the right
// places, a point and up to two decimals, with or without a $. Nothing is taken out of what was typed, so "abc123" is
// refused and never becomes 123. Returns { blank } | { cents, plain } | { problem }. `plain` is the number a save
// sends ("$1,250.00" is "1250.00"); `problem` is what the box says beside it.
const TYPED_PROBLEM = "Type the amount in numbers, like 1,250.00. Nothing is saved yet.";
const TYPED = /^(-)?\s*\$?\s*(-)?(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d{0,2}))?$/;
function readTyped(input) {
  if (typeof input === "number" && Number.isFinite(input)) return { cents: roundHalfUp(input * 100), plain: String(input) };
  const s = String(input ?? "").trim();
  if (!s) return { blank: true };
  if (s.length > MAX_LENGTH) return { problem: TYPED_PROBLEM };
  const m = TYPED.exec(s);
  if (!m || (m[1] && m[2]) || !/\d/.test(s)) return { problem: TYPED_PROBLEM };
  const minus = m[1] || m[2] ? "-" : "", whole = (m[3] || "0").replace(/,/g, "");
  return { cents: (minus ? -1 : 1) * digitsToCents(whole, m[4]) || 0, plain: minus + whole + (m[4] ? "." + m[4] : "") };
}

module.exports = { roundHalfUp, digitsToCents, readTyped, TYPED_PROBLEM, MAX_LENGTH };
