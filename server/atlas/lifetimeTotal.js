// server/atlas/lifetimeTotal.js · ATLAS-18 item 1. THE ORG'S LIFETIME TOTAL IS FINANCE'S ALL TIME, AND IT OPENS.
//
// Jarvis (5 to 6 Dec, the walk org): "What is our lifetime total giving, all time?" answered "$180,700.70 in 290
// gifts" eleven times over seven hours while Donors, Finance and both exports said $180,670.70 in 290 gifts, and
// Tell me more said the answer had no rows. Reproduced on staging (8785f1e, the walker): the words went to the model's
// read and on to Ask's query plan, which summed gifts above zero (money.js GIFT) and never took off the -$30 refund
// row that every screen nets. It was not a cache: the plan's own rule, a second way to add the same gifts.
//
// Read in code before any model, AI on or off: the organization's total with a lifetime word (lifetime, all time,
// ever, since we started). The figure is shared/numbers/allGifts.js, the one function Finance's All gifts on file
// and Reports' All time read, computed on every ask (never kept), and its source `gifts-all` is the rows it opens.
"use strict";

const ORG = /\b(?:our|we|we've|us|the org(?:ani[sz]ation)?|the nonprofit|org(?:ani[sz]ation)?(?:'s)?)\b/;
const LIFE = /\b(?:lifetime|all[- ]time|of all time|ever|since (?:we started|the (?:start|beginning))|in our history)\b/;
const MONEY = /\b(?:total|giving|given|raised|raise|donations?|gifts?|revenue|brought in|received|collected)\b/;
const NOT = /\b(?:donors?|people|givers?|who|which|top|biggest|largest|rank|average|each|per|campaign|fund|appeal|event|goal|recurring|monthly)\b/;
const tidy = s => String(s || "").toLowerCase().replace(/[’']/g, "'").replace(/[?.!]+\s*$/, "").replace(/\s+/g, " ").trim();

// { kind: "lifetime_total", words } or null.
function read(text) {
  const t = tidy(text);
  if (!t || t.length > 140) return null;
  if (!LIFE.test(t) || !MONEY.test(t) || NOT.test(t)) return null;
  // The organization is the subject, or no one is ("lifetime total giving, all time?"); a name is a person's total.
  if (!ORG.test(t) && !/^(?:(?:what(?:'s| is| are| was)|how much is|give me|tell me|show me)\s+)?(?:the\s+)?(?:lifetime|all[- ]time)\b/.test(t)) return null;
  if (/\b[a-z]+'s\b/.test(t.replace(/\b(?:what|that|it|org|organization|organisation|organisation|nonprofit|who|there|here)'s\b/g, ""))) return null;
  return { kind: "lifetime_total", words: String(text || "").trim() };
}

const SOURCE = { key: "gifts-all", params: {} };

async function run(st, { query, orgId }) {
  const AG = require("../../shared/numbers/allGifts");
  const a = await AG.allGifts(query, orgId);
  const usd = c => require("../money/cents").formatCentsPlain(Math.round(c));
  const gifts = `${a.n.toLocaleString("en-US")} ${a.n === 1 ? "gift" : "gifts"}`;
  // ATLAS-21 item 2: the basis she asked for, and the Counted line that says it (shared/numbers/refunds.js).
  const RF = require("../../shared/numbers/refunds");
  const b = RF.withBasis(a.cents, a.refunds), counted = RF.basisLine(b, st.basis, usd);
  if (st.basis === "gross" && (a.cents || a.n)) {
    return { line: `Before refunds (gross), ${usd(b.gross)} has been given in ${gifts}, all time. ${counted}`, link: { tab: "reports" },
      answer: { type: "figure", topic: "total", basis: "gross", parts: [{ label: "Given all time, before refunds", cents: b.gross }, { label: "Refunds", cents: b.returned }, { label: "After refunds (net)", cents: b.net, source: SOURCE }],
        sources: { raised: SOURCE }, period: { words: "all time" }, giftCount: a.n, definition: AG.SENTENCE } };
  }
  const line = a.cents || a.n
    ? `Your lifetime total is ${usd(a.cents)} in ${gifts}, the same figure as Finance's All gifts on file and Reports' All time: ${AG.SENTENCE.charAt(0).toLowerCase()}${AG.SENTENCE.slice(1)} The figure opens the gifts behind it.${a.erased.cents ? ` ${AG.erasedLine(a, "finance").sentence}` : ""} ${counted}`
    : "Nothing has been given yet: no gift is on file.";
  return { line, link: { tab: "reports" },
    answer: { type: "figure", topic: "total", parts: [{ label: "Raised all time", cents: a.cents, source: SOURCE }], sources: { raised: SOURCE },
      period: { words: "all time" }, giftCount: a.n, definition: AG.SENTENCE } };
}

module.exports = { read, run, SOURCE };
