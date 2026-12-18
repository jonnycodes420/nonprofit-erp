// shared/numbers/compute.js · ATLAS-27 item 1. THE ARITHMETIC A DIRECTOR DOES EVERY DAY, IN WHOLE CENTS.
//
// Jarvis (17 to 18 Dec): "Annual Fund 2026 has raised $250 of its $20,000 goal. How much is left to raise?" was not
// answered, nor "Fundraising shows $2,659,246.62 and Finance shows $2,559,189.06. How much more…". Atlas never adds in
// its head (ATLAS-19), so it had no way to do the sum at all. This is the way: one calculator, five operations, integer
// cents in and out, and the working written beside every result so a person can check it by eye.
//
//   compute({ op, a, b })    a and b are integer cents (a figure Atlas fetched, or an amount she typed)
//     add          a + b                  "$250 + $20,000"
//     subtract     a − b                  "$20,000 − $250"   (can go below zero, and says so)
//     difference   the larger less the smaller, and which was larger
//     remaining    b (the goal) less a (raised so far); past the goal it says by how much
//     percent      a as a share of b, to one decimal place, worked in integers ("$250 ÷ $20,000")
//   → { ok, op, cents | percent, working, words } or { ok: false, why }
//
// The minus sign is U+2212 and the division sign U+00F7, written as escapes (polish2-voice reads every dash in shared/).
// Pure: no database, no clock, no model. The agent's `compute` tool and the code reader typedSums.js both call it.
"use strict";
const { scaledCents } = require("./amount");

const MINUS = "−", DIVIDE = "÷";
const OPS = ["add", "subtract", "difference", "remaining", "percent"];

// "$20,000" or "$2,659,246.62": whole dollars when the cents are zero.
function usd(cents) {
  const c = Math.trunc(Number(cents) || 0), abs = Math.abs(c);
  const s = (abs / 100).toLocaleString("en-US", abs % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 });
  return `${c < 0 ? "-" : ""}$${s}`;
}
const whole = n => Number.isSafeInteger(n);

function compute({ op, a, b } = {}) {
  if (!OPS.includes(op)) return { ok: false, why: `op is one of ${OPS.join(", ")}.` };
  if (!whole(a) || !whole(b)) return { ok: false, why: "Both amounts must be whole cents." };
  if (op === "add") return { ok: true, op, cents: a + b, working: `${usd(a)} + ${usd(b)}`, words: "together" };
  if (op === "subtract") { const c = a - b; return { ok: true, op, cents: c, working: `${usd(a)} ${MINUS} ${usd(b)}`, words: c < 0 ? "below zero" : "left" }; }
  if (op === "difference") {
    const hi = Math.max(a, b), lo = Math.min(a, b);
    return { ok: true, op, cents: hi - lo, working: `${usd(hi)} ${MINUS} ${usd(lo)}`, larger: a === b ? null : a > b ? "a" : "b", words: a === b ? "the same" : "more" };
  }
  if (op === "remaining") {   // a: raised so far, b: the goal
    if (a > b) return { ok: true, op, cents: 0, over: a - b, working: `${usd(a)} ${MINUS} ${usd(b)}`, words: "past the goal" };
    return { ok: true, op, cents: b - a, over: 0, working: `${usd(b)} ${MINUS} ${usd(a)}`, words: "left to raise" };
  }
  // percent: a of b, rounded half up to one decimal, in integers so 1/3 is 33.3 and never 33.29999.
  if (b === 0) return { ok: false, why: "A share of nothing can't be worked out." };
  const tenths = Math.floor((Math.abs(a) * 1000 * 2 + Math.abs(b)) / (2 * Math.abs(b))) * Math.sign(a) * Math.sign(b);
  return { ok: true, op, percent: tenths / 10, working: `${usd(a)} ${DIVIDE} ${usd(b)}`, words: "of" };
}

// Every dollar amount written in a sentence, in order: [{ cents, at, words }]. "$2,659,246.62", "$20,000", "$1.2 million".
const NUM = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)`;
const DOLLARS = new RegExp(String.raw`\$\s?${NUM}(?:\s*(k|thousand|million)\b)?`, "gi");
const SCALE = { k: 1000, thousand: 1000, million: 1e6 };
function amountsIn(text) {
  const out = [];
  for (const m of String(text || "").matchAll(DOLLARS)) {
    const c = scaledCents(m[1], m[2] ? SCALE[m[2].toLowerCase()] : 1);
    if (Number.isSafeInteger(c)) out.push({ cents: c, at: m.index, words: m[0].trim() });
  }
  return out;
}

module.exports = { compute, amountsIn, usd, OPS, MINUS, DIVIDE };
