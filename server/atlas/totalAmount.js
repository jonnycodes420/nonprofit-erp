// server/atlas/totalAmount.js · ATLAS-21 item 2. EVERY "TOTAL AMOUNT" READS THE ONE FIGURE, NET OR GROSS, AND SAYS WHICH.
//
// Jarvis (7 to 8 Dec, on 4872cac): "Net path is exact (today $21, month $936). Gross 'total amount' path: lifetime
// $180,835.70 vs Posted net $180,801.70, 'after refunds' returns gross and ignores the qualifier, past month / since
// / between $28,075.70 vs $28,035.70 net, December list sums $950 vs $936. Basis not disclosed." Reproduced on
// staging (16700305, the walker): "What is the total amount given, after refunds?" was refused as a date ("I couldn't
// read 'amount given after' as dates"); the "total amount" words matched no reader in code, so they went to the
// model, whose path changed with the night (gross, net, or nothing). ATLAS-20 fixed the "how much did we raise"
// family and missed this one.
//
// Read in code before any model (rowsSteps.read, ahead of refundsAsk, so "before refunds" is a basis and never a
// question about refunds):
//   basis     "after refunds", "net of refunds", "net" are net; "before refunds", "gross", "not counting refunds" are
//             gross. The words come off before the period is read.
//   shape     "(what is) the total amount (of all our gifts | given | donated | raised) <period>", "gross total",
//             "net total giving": with no period it is the lifetime total (lifetimeTotal.js, Finance's All gifts on
//             file), with one it is the period total (orgTotal.js, Reports' gifts), each read the way its family is.
// Both answers end with a Counted line (shared/numbers/refunds.js basisLine). Gross is the same figure with the
// refund rows' money added back (refunds.js withBasis): never a second sum.
"use strict";

const NET = /(?:,\s*|\s+)(?:after refunds?|net of refunds?|less refunds?|minus refunds?|with refunds? (?:taken off|taken out|deducted|subtracted|netted(?: out)?)|refunds? (?:taken off|deducted|subtracted|netted(?: out)?))\b/;
const GROSS = /(?:,\s*|\s+)(?:before refunds?|not counting refunds?|ignoring refunds?|without (?:taking off |subtracting |deducting |netting )?refunds?)\b/;
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();

// { text, basis: "net" | "gross" | null }: her words with the basis taken off.
function strip(text) {
  let t = norm(text), basis = null;
  if (NET.test(t)) { basis = "net"; t = t.replace(NET, " "); }
  else if (GROSS.test(t)) { basis = "gross"; t = t.replace(GROSS, " "); }
  if (/\bgross\b/.test(t)) { basis = basis || "gross"; t = t.replace(/\bgross\s+/g, "").replace(/\s+gross\b/g, ""); }
  else if (/\bnet\s+(?:total|amount|giving|raised|donations|gifts)\b/.test(t)) { basis = basis || "net"; t = t.replace(/\bnet\s+/, ""); }
  return { text: t.replace(/\s+,/g, ",").replace(/,\s*$/, "").replace(/\s+/g, " ").trim(), basis };
}

// "what is the total amount given", "the total amount of all our gifts", "what was the amount given": the rest is a period.
const AMOUNT = /^(?:(?:and|so|ok|okay)[, ]+)?(?:(?:what(?:'s| is| was| were)|how much (?:is|was)|give me|tell me|show me)\s+)?(?:the |our )?(?:total |overall |whole )?(?:amount|total|sum)(?: (?:amount|total))?(?: of (?:all )?(?:(?:our|the) )?(?:gifts|giving|donations|money)(?: (?:received|given|raised))?)?(?: (?:(?:that )?(?:we(?:'ve| have)? )?(?:given|donated|raised|received|collected|brought in|given to us|we got|in gifts|in donations)|giving|raised|donated|given|of giving))?(?: (?:to us|from donors|altogether|in total|overall|so far|to date))?(?:\s+(.*))?$/;
const SOMEONE = /\b(?:by|from|of|for|to)\s+(?!(?:the )?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|\d|this|last|past|today|yesterday))[a-z]/;
const ALL_TIME = /^(?:ever|all time|of all time|lifetime|to date|in total|overall|since we started|in our history)?$/;

function read(text, { basisOnly = false } = {}) {
  const s = strip(text);
  if (!s.text || s.text.length > 140) return null;
  const words = String(text || "").trim();
  const withBasis = st => (st ? { ...st, words, ...(s.basis ? { basis: s.basis } : {}) } : null);
  // A question the other total readers already know, with a basis said: theirs, with the basis.
  if (s.basis) {
    const known = require("./lifetimeTotal").read(s.text) || require("./orgTotal").read(s.text);
    if (known) return withBasis(known);
    // ATLAS-22 item 2 (Jarvis: "'How much did we raise after refunds this year?' answers about refunds only and never states
    // the raised total"): "this year" or "last year" with a basis is the fiscal year, the reading Ask gives
    // those words (ATLAS-12), said in words; the total is answered with its refunds beside it, never the refunds alone.
    const fy = /\b(?:this|last) year\b/.test(s.text) ? s.text.replace(/\b(this|last) year\b/, "$1 fiscal year") : null;
    const fiscal = fy && require("./orgTotal").read(fy);
    if (fiscal && fiscal.kind === "period_total" && fiscal.period.kind === "fiscal") return withBasis(fiscal);
  }
  if (basisOnly) return null;
  if (!/\b(?:amount|total|sum)\b/.test(s.text)) return null;
  const m = AMOUNT.exec(s.text);
  if (!m) return null;
  const rest = (m[1] || "").trim();
  if (ALL_TIME.test(rest)) return withBasis({ kind: "lifetime_total" });
  // The rest must be a period the org total reads; anything else (a person, a fund) is another question.
  const p = require("./orgTotal").read(`how much did we raise ${rest}`);
  return p && p.period && !SOMEONE.test(rest) ? withBasis(p) : null;
}

module.exports = { read, strip };
