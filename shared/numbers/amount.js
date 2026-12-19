// shared/numbers/amount.js · MONEY-1. ONE READER FOR AN AMOUNT, TO THE CENT.
//
// Every amount Steward reads from outside (a file's cell, a pasted figure, a
// deposit slip, a sentence to Atlas, a form field) becomes integer cents HERE,
// and nowhere else. ATLAS-14 found Atlas's reader taking "$6,345.50" as $6,345:
// its pattern for a comma-grouped number had no room for the cents, so it
// stopped at the comma group. The import grammar, money.js's toCents and six
// smaller readers each had their own pattern; now each calls this file.
//
// THE RULES.
//   · Integer cents from the digits as written: never a float multiplied by 100.
//   · "$6,345.50", "6345.5", "6,345", "(1,200.00)" (negative), "-$40", "$0.99",
//     " 1 200,00 " (space thousands), "USD 75", "75." all read exactly.
//   · A European "1.234,56" reads only when the file's other amounts show that
//     format (`convention: "eu"`, from conventionOf below). Anywhere else it is
//     set aside with a reason.
//   · Anything that could be read two ways ("1.234": a dollar or a thousand?)
//     is set aside with a reason, never guessed.
//
// CommonJS with no requires, so the server requires it and the browser and the
// ES-module shared files import it (client/vite.config.js lists it).
"use strict";

const MARK = "couldn't parse amount";
const REASONS = {
  unreadable: v => `${MARK} '${v}'`,
  europeanNoEvidence: v => `'${v}' is written the European way (comma for cents) and the file's other amounts aren't, so it was set aside rather than guessed`,
  threeDecimals: v => `'${v}' has three digits after the point, so it could be a few dollars or a European thousands figure; it was set aside rather than guessed`,
  commaInEuropean: v => `'${v}' could be dollars or cents in a file of European amounts, so it was set aside rather than guessed`,
};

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

// The number part, once signs and currency are off. Returns { cents } or { reason }.
function readBody(s, raw, eu) {
  let m;
  // 1.234,56 · European grouped, comma for cents.
  if ((m = /^(\d{1,3}(?:\.\d{3})+),(\d{1,2})$/.exec(s))) {
    if (!eu) return { reason: REASONS.europeanNoEvidence(raw) };
    return { cents: digitsToCents(m[1].replace(/\./g, ""), m[2]), convention: "comma-decimal" };
  }
  // 1 200,00 · 1 200.00 · space (or no-break space) between the thousands.
  if ((m = /^(\d{1,3}(?:[   ]\d{3})+)(?:[,.](\d{1,2}))?$/.exec(s))) {
    return { cents: digitsToCents(m[1].replace(/[   ]/g, ""), m[2]), convention: "space-thousands" };
  }
  // 2000,00 · 45,5 · a bare comma for cents.
  if ((m = /^(\d+),(\d{1,2})$/.exec(s))) {
    if (!eu) return { reason: REASONS.europeanNoEvidence(raw) };
    return { cents: digitsToCents(m[1], m[2]), convention: "comma-decimal" };
  }
  // 6,345 · 6,345.50 · 6,345. · US grouped.
  if ((m = /^(\d{1,3}(?:,\d{3})+)(?:\.(\d{0,2}))?$/.exec(s))) {
    if (eu && m[2] === undefined) return { reason: REASONS.commaInEuropean(raw) };
    return { cents: digitsToCents(m[1].replace(/,/g, ""), m[2]) };
  }
  // 1.250 · 1.250.000 in a file of European amounts: dots are thousands.
  if (eu && (m = /^(\d{1,3}(?:\.\d{3})+)$/.exec(s))) {
    return { cents: digitsToCents(m[1].replace(/\./g, ""), ""), convention: "comma-decimal" };
  }
  // 6345 · 6345.5 · 75. · .99 · plain.
  if ((m = /^(\d*)(?:\.(\d*))?$/.exec(s)) && /\d/.test(s)) {
    const whole = m[1], frac = m[2] || "";
    // "1.234": a dollar and change, or a European thousand. Never guessed.
    if (frac.length === 3 && whole.length >= 1 && whole.length <= 3 && whole !== "0") return { reason: REASONS.threeDecimals(raw) };
    return { cents: digitsToCents(whole, frac) };
  }
  return { reason: REASONS.unreadable(raw) };
}

const MAX_LENGTH = 200;   // longer than any amount; nothing below reads a page of spaces (FIX-70)

// ANY amount from outside → { cents, reason, blank, convention }.
//   cents      integer cents, or null when it can't be read
//   reason     why it was set aside (null when read)
//   blank      a deliberate blank ("", "n/a", "TBD", "-"): no amount, not an error
//   convention "comma-decimal" | "space-thousands" when the cell used one
// opts.convention: "eu" when the file's other amounts are European (conventionOf).
function readAmount(input, opts = {}) {
  if (input === null || input === undefined || input === "") return { cents: null, reason: null, blank: true };
  if (typeof input === "number") {
    if (!Number.isFinite(input)) return { cents: null, reason: REASONS.unreadable(String(input)) };
    return { cents: roundHalfUp(input * 100), reason: null };
  }
  if (typeof input === "bigint") return { cents: Number(input) * 100, reason: null };
  const raw = String(input).trim();
  if (raw.length > MAX_LENGTH) return { cents: null, reason: REASONS.unreadable(raw.slice(0, 40) + "...") };   // text, not an amount
  let s = raw;
  if (!s || /^(n\/a|na|tbd|-|—|unknown)$/i.test(s)) return { cents: null, reason: null, blank: true };
  const refuse = () => ({ cents: null, reason: REASONS.unreadable(raw) });
  if (s.startsWith("'")) s = s.slice(1).trim();                       // Excel forcing text
  let sign = 1, marks = 0;
  const paren = s.match(/^\((.*)\)$/);                                // (1,200.00) accounting negative
  if (paren) { s = paren[1].trim(); sign = -1; marks++; }
  if (/^CR\s+/i.test(s)) { s = s.replace(/^CR\s+/i, ""); sign = -1; marks++; }
  // A sign may sit before or inside the currency mark: "-$40", "$-40", "+ $50.00".
  const takeSign = () => {
    if (s.startsWith("+")) { s = s.slice(1).trim(); return marks++ ? false : true; }
    if (s.startsWith("-")) { s = s.slice(1).trim(); sign = -1; return marks++ ? false : true; }
    return true;
  };
  if (!takeSign()) return refuse();
  s = s.replace(/^[A-Za-z]{3}\s+(?=[\d($.+-])/, "");                 // USD 75
  s = s.replace(/^(?:US)?\$\s*/i, "");
  if (!takeSign()) return refuse();
  s = s.replace(/(?<=[\d.)])\s*(USD|CAD|EUR|GBP|AUD|NZD|CHF|MXN)$/i, "");   // 125.00 USD
  s = s.replace(/\s+dollars?$/i, "").trim();
  if (s.endsWith("-")) { s = s.slice(0, -1).trim(); if (marks++) return refuse(); sign = -1; }
  // "5k", "1.5 K": thousands, the point shifted exactly (scaledCents).
  const km = s.match(/^(\d+(?:\.\d{1,3})?)\s*[kK]$/);
  if (km) return { cents: sign * scaledCents(km[1], 1000) || 0, reason: null };
  if (!s) return refuse();
  const body = readBody(s, raw, opts.convention === "eu");
  if (body.cents == null) return { cents: null, reason: body.reason };
  const out = { cents: sign * body.cents || 0, reason: null };
  if (body.convention) out.convention = body.convention;
  return out;
}

// Cents or null: the short form for a reader that only needs the number.
const centsOf = (input, opts) => readAmount(input, opts).cents;

// A FILE'S CONVENTION. Evidence, not hope: "eu" only when some amount uses a
// comma for cents and none uses a point for cents.
function conventionOf(values = []) {
  let commaDecimal = 0, spaceThousands = 0, usDecimal = 0, plain = 0;
  for (const v of values) {
    const s = String(v ?? "").trim();
    if (!s || !/\d/.test(s)) continue;
    if (/\d[   ]\d{3}/.test(s)) spaceThousands++;
    else if (/\d{1,3}(\.\d{3})+,\d{2}/.test(s) || (/\d,\d{2}\)?$/.test(s) && !/\d,\d{3}/.test(s))) commaDecimal++;
    else if (/\.\d{1,2}\)?$/.test(s)) usDecimal++;
    else plain++;
  }
  return { commaDecimal, spaceThousands, usDecimal, plain, columnConvention: commaDecimal > 0 && usDecimal === 0 ? "eu" : "us" };
}

// AN AMOUNT IN A SENTENCE. "$6,345.50", "6,345.50 dollars", "10k", "$2.5 million",
// "five grand" is not here (Atlas's number words). Returns integer cents or null.
// The number is read by readAmount's digits rule; a scale word multiplies the
// exact cents, so "$2.5 million" is 250,000,000 cents and never a float.
const SCALE = { k: 1000, thousand: 1000, grand: 1000, m: 1e6, million: 1e6 };
const NUM = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)`;
const IN_TEXT = [
  new RegExp(String.raw`\$\s?${NUM}\s*(k|thousand|grand|m|million)?(?![\w,.]\d)\b`, "i"),
  new RegExp(String.raw`\bUSD\s?${NUM}\s*(k|thousand|grand|m|million)?(?![\w,.]\d)\b`, "i"),
  new RegExp(String.raw`\b${NUM}\s*(k|thousand|grand|million)\b`, "i"),
  new RegExp(String.raw`\b${NUM}\s*(?:dollars|bucks|usd)\b()`, "i"),
];
function scaledCents(num, scale) {
  const [whole, frac = ""] = String(num).replace(/,/g, "").split(".");
  if (!scale || scale === 1) return digitsToCents(whole, frac);
  // Shift the point by the scale's zeros, then read the digits exactly.
  const zeros = String(scale).length - 1;
  const f = (frac + "0".repeat(zeros)).slice(0, zeros), rest = frac.slice(zeros);
  return digitsToCents(String(Number(whole || "0")) + f, rest);
}
function amountInText(text) {
  const t = String(text || "").replace(/[–—]/g, "-");
  for (const re of IN_TEXT) {
    const m = re.exec(t);
    if (!m) continue;
    const scale = m[2] ? SCALE[m[2].toLowerCase()] : 1;
    const c = scaledCents(m[1], scale);
    if (Number.isFinite(c) && c > 0) return { cents: c, words: m[0].trim() };
  }
  return null;
}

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

module.exports = { readTyped, TYPED_PROBLEM, readAmount, centsOf, conventionOf, amountInText, scaledCents, REASONS, MARK };
