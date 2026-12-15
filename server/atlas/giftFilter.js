// server/atlas/giftFilter.js · ATLAS-25 item 2. THE AMOUNTS SHE SAID, AND "ANONYMOUS", ARE PART OF THE QUESTION.
//
// Fleet (14 to 15 Dec), reproduced on staging (eec44b01, the walker): "Show me gifts between $10 and $25 this week"
// listed all 20 gifts of the week, $2,500,869.36: giftList.js reads the days out of the words after "gifts" and the
// period reader finds "this week" in "between $10 and $25 this week", so the amounts were dropped without a word.
// "Show me anonymous gifts this week" had no reader and was looked up as a person ("Say their name").
//
// Read in code before giftList.js: gifts in a range of amounts (between, from … to, under, at least, exactly), and
// anonymous gifts, with or without a range. What is left of the words is the period, read as every total's is. Words
// this can't place send the question on, never half answered. The answer is giftList.run over the `gifts` figure
// source with the same filter (min, max, anon), so the count, the sum and the rows the figure opens are one read.
"use strict";
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[–—]/g, "-").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();
const LEAD = /^(?:(?:and|so|ok|okay)[, ]+)?(?:(?:can you |could you |please )?(?:list|show(?: me)?|give me|pull up|find|what(?: are| were)?|which(?: are| were)?|see|how many|how much (?:in|came in from|is in)|do we have|did we get|are there|were there)\s+)?(?:(?:every|all(?: of)?|each|the|our|any|all the|all our)\s+)*(?:single\s+)?/;
const N = "\\$?\\s?([\\d,]+(?:\\.\\d{1,2})?)\\s?(k|thousand)?(?:\\s+dollars)?";
const RANGE = [
  { re: new RegExp(`\\b(?:(?:worth|of|for)\\s+)?(?:between|from)\\s+${N}\\s+(?:and|to|through)\\s+${N}(?![\\w/-])`), of: (a, b) => ({ minCents: Math.min(a, b), maxCents: Math.max(a, b) }) },
  { re: new RegExp(`\\b(?:of|for|worth)\\s+${N}\\s*(?:to|-)\\s*${N}(?![\\w/-])`), of: (a, b) => ({ minCents: Math.min(a, b), maxCents: Math.max(a, b) }) },
  { re: new RegExp(`(?:\\bof\\s+)?\\b(?:at least|no less than)\\s+${N}(?![\\w/-])`), of: a => ({ minCents: a }) },
  { re: new RegExp(`(?:\\bof\\s+)?(?<![\\w$])${N}\\s+(?:or more|or above|and up)\\b`), of: a => ({ minCents: a }) },
  { re: new RegExp(`(?:\\bof\\s+)?\\b(?:under|below|less than|smaller than)\\s+${N}(?![\\w/-])`), of: a => ({ maxCents: a - 1, under: a }) },
  { re: new RegExp(`(?:\\bof\\s+)?\\b(?:at most|no more than|up to)\\s+${N}(?![\\w/-])`), of: a => ({ maxCents: a }) },
  { re: new RegExp(`(?:\\bof\\s+)?(?<![\\w$])${N}\\s+or (?:less|under)\\b`), of: a => ({ maxCents: a }) },
  { re: new RegExp(`(?:\\b(?:of|for)\\s+)?\\bexactly\\s+${N}(?![\\w/-])`), of: a => ({ minCents: a, maxCents: a }) },
];
const OVER = new RegExp(`(?:\\bof\\s+)?\\b(?:over|above|more than|greater than|bigger than|larger than)\\s+${N}(?![\\w/-])`);
const yearish = s => /^(?:19|20)\d{2}$/.test(String(s || "").replace(/,/g, ""));
const MONTH_NEXT = /^(?:st|nd|rd|th)?\s*(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|days?\b|weeks?\b|months?\b)/;
const FILLER = /\b(?:do we have|have we (?:received|got|gotten|had)|did we (?:get|receive|have)|(?:that |which )?(?:we|we've) (?:got|received|had)|are there|were there|came in|come in|(?:that )?(?:were|was|are|is) (?:made|given|received)|on file|in total)\b/g;

// Whole cents from a number she typed ("10", "1,000", "2k"), or null.
function centsOf(n, k) {
  const a = require("../../shared/numbers/amount").readAmount(String(n || "").replace(/,/g, ""));
  return a && a.cents != null && a.cents > 0 ? Math.round(a.cents * (k ? 1000 : 1)) : null;
}

// The amounts in `t`: { filter, rest } or null. A bare pair of years ("from 2024 to 2025") is dates, never dollars.
function readRange(t, withOver) {
  for (const r of withOver ? [...RANGE, { re: OVER, of: a => ({ minCents: a + 1, over: a }) }] : RANGE) {
    const m = r.re.exec(t);
    if (!m) continue;
    const two = m.length > 3, money = /\$|dollars/.test(m[0]);
    if (!money && (yearish(m[1]) || (two && yearish(m[3])))) return null;
    if (!money && MONTH_NEXT.test(t.slice(m.index + m[0].length))) return null;   // "from 1 to 15 December"
    const a = centsOf(m[1], m[2] || (two && m[4] && !/\$/.test(m[0]) ? m[4] : null)), b = two ? centsOf(m[3], m[4]) : null;
    if (a == null || (two && b == null)) return null;
    return { filter: r.of(a, b), rest: (t.slice(0, m.index) + " " + t.slice(m.index + m[0].length)).replace(/\s+/g, " ").trim() };
  }
  return null;
}

const TIMEY = /\b(?:today|yesterday|week|month|quarter|year|ytd|since|last|this|past|\d{4}|jan\w*|feb\w*|mar\w*|apr\w*|may|june?|july?|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*)\b/;

// { kind: "gift_list", filter: { minCents, maxCents, anon }, said, words } or null.
function read(text) {
  let t = norm(text);
  if (!t || t.length > 160) return null;
  const counts = /^(?:(?:and|so|ok|okay)[, ]+)?how (?:many|much)\b/.test(t);   // "How many gifts over $1,000 this year?"; "show me" ones are giftList.js's
  t = t.slice(LEAD.exec(t)[0].length);
  const anonWord = /\banonymous(?:ly)?\b/.test(t);
  if (!/^(?:anonymous (?:gifts?|donations?|giving)|(?:gifts?|donations?))\b/.test(t)) return null;
  t = t.replace(/^anonymous\s+/, "").replace(/^(?:gifts?|donations?|giving)\b\s*/, "")
    .replace(/\b(?:(?:that|which) )?(?:(?:are|were|was|is|came in|given|made|marked|left|received)\s+)*anonymous(?:ly)?\b/, " ");
  const hit = readRange(t, anonWord || counts);
  if (!hit && !anonWord) return null;
  const rest = (hit ? hit.rest : t).replace(FILLER, " ").replace(/^[\s,]+|[\s,]+$/g, "").replace(/\s+/g, " ").trim();
  // Words that are neither the amounts nor a time (a person, a fund) are someone else's question.
  if (rest && !TIMEY.test(rest) && !/^(?:ever|all time|all-time|lifetime|to date|in all)$/.test(rest)) return null;
  if (rest && /^(?:from|by|to|for)\s+(?!the (?:past|last)\b)/.test(rest) && !require("./orgTotal").periodOfWords(rest)) return null;
  return { kind: "gift_list", filter: { ...(hit ? hit.filter : {}), ...(anonWord ? { anon: true } : {}) }, said: rest || null, words: String(text || "").trim() };
}

// The `gifts` source's params for a filter.
const paramsOf = f => ({ ...(f.minCents != null ? { min: String(f.minCents) } : {}), ...(f.maxCents != null ? { max: String(f.maxCents) } : {}), ...(f.anon ? { anon: true } : {}) });

// "of $10 to $25", "of exactly $5", "under $25", "of $100 or more", "of more than $100"; "" for none.
function amountWords(f, usd) {
  if (f.over != null) return `of more than ${usd(f.over)}`;
  if (f.under != null) return `under ${usd(f.under)}`;
  if (f.minCents != null && f.maxCents != null) return f.minCents === f.maxCents ? `of exactly ${usd(f.minCents)}` : `of ${usd(f.minCents)} to ${usd(f.maxCents)}`;
  if (f.minCents != null) return `of ${usd(f.minCents)} or more`;
  return f.maxCents != null ? `of ${usd(f.maxCents)} or less` : "";
}
// How the filter was counted, said under the answer.
function countedWords(f) {
  return [f.minCents != null || f.maxCents != null ? "Counted: each gift at its own amount, both ends included; a gift refunded in full isn't counted and a refund isn't a gift" : "Counted: refunds taken off",
    f.anon ? `anonymous means ${require("../../shared/numbers/anonymousGifts").ANON_SENTENCE}; staff still see who gave` : "", "soft and matching credits left out"].filter(Boolean).join("; ") + ".";
}

module.exports = { read, readRange, paramsOf, amountWords, countedWords };
