// shared/numbers/threshold.js · ATLAS-27 item 2. "MORE THAN" IS STRICT; "AT LEAST" AND "OR MORE" ARE NOT.
//
// Jarvis (17 to 18 Dec): "How many donors gave more than $1,000 in 2026?" counted Wrenfield, who gave $1,000 exactly, and
// never said which reading it used. One reading of the words, here, for every Atlas path:
//   strict      more than, over, above, exceeding, greater than, in excess of           $1,000 itself is left out
//   inclusive   at least, or more, or above, and up, and over, +, no less than, minimum   $1,000 itself counts
// Pure. `said` is the clause the answer carries, so she can see which one was used.
"use strict";
const { amountsIn, usd } = require("./compute");

const INCLUSIVE_BEFORE = /\b(?:at least|no less than|not less than|a minimum of|minimum of|min(?:imum)?\.?)\s*$/i;
const INCLUSIVE_AFTER = /^\s*(?:\+|or (?:more|above|over|higher|greater)\b|and (?:up|above|over|more|higher)\b)/i;
const STRICT_BEFORE = /\b(?:more than|over|above|exceeding|exceeds?|greater than|in excess of|bigger than|larger than|higher than|upwards of)\s*$/i;

// Every amount that is a threshold in her words: [{ cents, strict, words, from, to }], `from`..`to` the words it was read from
// ("more than $1,000", "$1,000 or more"). ATLAS-28: "more than $1,000, and how many gave $1,000 or more?" is two.
function readAll(text) {
  const t = String(text || ""), out = [];
  for (const a of amountsIn(t)) {
    const before = t.slice(Math.max(0, a.at - 24), a.at), after = t.slice(a.at + a.words.length, a.at + a.words.length + 14);
    const end = a.at + a.words.length, aft = INCLUSIVE_AFTER.exec(after), inc = INCLUSIVE_BEFORE.exec(before), str = STRICT_BEFORE.exec(before);
    if (aft || inc) out.push({ cents: a.cents, strict: false, words: a.words, from: inc ? a.at - inc[0].length : a.at, to: end + (aft ? aft[0].length : 0) });
    else if (str) out.push({ cents: a.cents, strict: true, words: a.words, from: a.at - str[0].length, to: end });
  }
  return out;
}
// { cents, strict, words } for the first of them, or null.
function read(text) {
  const [a] = readAll(text);
  return a ? { cents: a.cents, strict: a.strict, words: a.words } : null;
}
const keeps = (th, cents) => (th.strict ? cents > th.cents : cents >= th.cents);
const said = th => (th.strict ? `Counted as strictly more than ${usd(th.cents)}: ${usd(th.cents)} itself is left out.` : `Counted as ${usd(th.cents)} or more: ${usd(th.cents)} itself counts.`);

module.exports = { read, readAll, keeps, said };
