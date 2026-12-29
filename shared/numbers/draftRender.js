// shared/numbers/draftRender.js · TRUTH-3. A DRAFT STORES ITS FIGURE KEYS, NEVER ITS NUMBERS.
//
// TRUTH-2 made a new draft state the true lifetime and refused a stale Send,
// but a stored draft still read wrong when it was opened: "$12,500" for a
// person at $21,000, "$88,606" for one at $5,001, "$1,300" for one whose
// stated lifetime (an import's "before Steward" total) is $37,206. The words
// were rendered once and stored.
//
// The rule (the way established CRMs keep a merge letter): a draft stores its
// words with figure KEYS in them, and every open, preview and send fills the
// keys from shared/numbers (draftFigures.js). The keys are the merge fields
// the email templates already use:
//   {{total_giving}}      lifetime (lifetime.js LIFETIME: the stated before-
//                         Steward total plus every money row after it)
//   {{giving_this_year}}  this fiscal year to date (givingBetween.js)
//   {{last_gift_amount}}  the latest gift above zero (lastGift.js)
//   {{gift_count}}        gifts counted by the one rule (giftCount.js)
//
// FIX-279: WORDS ARE SAVED AS THEY WERE WRITTEN. From TRUTH-3 until this build, every read and every saved edit turned EVERY
// dollar figure in a sentence with a word like "in all" or "so far" into the lifetime, so "Your gift of $211 means you have
// now given $361" went out saying $361 twice. Now:
//   templatize  what the writers call before they save: the words, unchanged
//   keyTotal    STEWARD'S OWN words only (server/drafts/render.js decides whose they are): in a sentence that claims a total,
//               its one figure is read as the true total, as TRUTH-2 and TRUTH-3 asked. A figure said to be a gift, a
//               threshold ("crossed $10,000"), and any sentence with two figures stay as written; the check at Send
//               (server/drafts/figureCheck.js) refuses a total gone stale.
//   blankLost   a waiting draft that lost its gift's amount to the old rule shows [gift amount] ([year total] on a year-end
//               statement's email). Steward can't know it, so she types it, and until then it isn't sent (oneDraft.js).
"use strict";

const KEYS = {
  total_giving: F => dollars(F.lifetime),
  giving_this_year: F => dollars(F.thisYear),
  last_gift_amount: F => (F.lastGift ? dollars(F.lastGift.amount) : "your gift"),
  gift_count: F => String(F.giftCount || 0),
};
const TOKEN = /\{\{(total_giving|giving_this_year|last_gift_amount|gift_count)\}\}/g;

const TOTAL_WORDS = /\b(now given|have given|you've given|given (?:us )?(?:a total|in total|in all|altogether|so far|to date)|in total|in all|altogether|so far|to date|lifetime|cumulative|total(?:ling|ed)?|has (?:now )?(?:reached|passed|grown to)|now (?:reached|passed|stands at))\b/i;
const THIS_YEAR = /\bthis (?:fiscal )?year\b/i;
// A whole figure: never the "$1.2" of "$1.2 million" or the "$40" of "$40k".
const MONEY = /\$\s?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?(?!\d|,\d{3}|\.\d|\s?(?:hundred|thousand|million|billion|[kmb]n?)\b)/gi;
const THRESHOLD_BEFORE = /\b(crossed|cross|crossing|beyond|over|more than|surpassed)\s*$/i;
// "gift of $211", "$211 gift", "$50 monthly gift". "Your gifts of $361 so far" is a total, so the plural isn't one.
const GIFT_BEFORE = /\b(?:gift|donation|contribution|pledge) of\s*$/i;
const GIFT_AFTER = /^\s+(?:(?!in\b|of\b|as\b)[a-z-]+\s+)?(?:gift|donation|contribution|pledge)\b/i;
// Words that look like a claim about the person's total and aren't one.
const NOT_A_CLAIM = [/\b(?:go|goes|going|gone|went)\s+so far\b/gi, /\b(?:Lifetime|Total)\s+(?:[A-Z][\w'&-]*\s+)*(?:Fund|Campaign|Program|Society|Circle|Club|Project)\b/g];
const EVERYBODYS = /\b(raised?|raising|goal|match(?:ed|ing)?)\b/i;
const KEY = "\\{\\{(?:total_giving|giving_this_year)\\}\\}";
const GIFT_BLANK = "[gift amount]", YEAR_BLANK = "[year total]";

const claimsTotal = s => TOTAL_WORDS.test(NOT_A_CLAIM.reduce((t, re) => t.replace(re, " "), String(s || "")));
const isGift = (s, at, len) => GIFT_BEFORE.test(s.slice(0, at)) || GIFT_AFTER.test(s.slice(at + len));
const bySentence = (text, f) => String(text).split(/((?<=[.!?])[ \t]+|\n+)/).map(f).join("");

// "$21,000" / "$1,050.50": the way a draft writes a figure.
function dollars(v) {
  const n = Number(v || 0);
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
}

const templatize = text => text;

// Pure: Steward's own words, with the one figure that claims the person's total as its key.
function keyTotal(text) {
  if (text == null) return text;
  return bySentence(text, part => {
    if (!claimsTotal(part) || EVERYBODYS.test(part) || new RegExp(KEY).test(part)) return part;
    const figures = [...part.matchAll(MONEY)].filter(m => !THRESHOLD_BEFORE.test(part.slice(0, m.index)));
    if (figures.length !== 1 || isGift(part, figures[0].index, figures[0][0].length)) return part;
    const { index: at, 0: said } = figures[0];
    return part.slice(0, at) + (THIS_YEAR.test(part) ? "{{giving_this_year}}" : "{{total_giving}}") + part.slice(at + said.length);
  });
}

// Pure: an amount the old rule replaced, as a blank. It wrote one key for a whole sentence, so the same key twice in one
// sentence, or a "gift of" a total, is a gift whose amount is gone; the last one left is the total.
function blankLost(text, { yearEnd = false } = {}) {
  if (text == null) return text;
  if (yearEnd) return String(text).split("{{total_giving}}").join(YEAR_BLANK);
  return bySentence(text, part => {
    const keys = [...part.matchAll(new RegExp(KEY, "g"))].map(m => ({ at: m.index, key: m[0], gift: isGift(part, m.index, m[0].length) }));
    const rest = keys.filter(k => !k.gift);
    const lost = new Set([...keys.filter(k => k.gift), ...rest.filter((k, i) => rest.slice(i + 1).some(l => l.key === k.key))].map(k => k.at));
    return part.replace(new RegExp(KEY, "g"), (key, at) => (lost.has(at) ? GIFT_BLANK : key));
  });
}
// The blank a draft row still holds, as it would be read, or null.
const isYearEnd = d => String((d && d.milestone_key) || "").startsWith("template:year_end:");
function blankIn(d) {
  const words = [d && d.subject, d && d.body].map(w => blankLost(w, { yearEnd: isYearEnd(d) }) || "").join("\n");
  return [GIFT_BLANK, YEAR_BLANK].find(b => words.includes(b)) || null;
}

// Pure: the keys filled from figures F (draftFigures.js). Without F, the words as stored.
function fill(text, F) {
  if (text == null || !F) return text;
  return String(text).replace(TOKEN, (_, k) => KEYS[k](F));
}

// Steward's own words, read today.
const render = (text, F) => fill(keyTotal(text), F);
const hasKeys = text => new RegExp(TOKEN.source).test(String(text || ""));

// The header line a draft card shows beside the person: the same lifetime key,
// and, when an import stated a total, that it is in it ("including $37,206
// before Steward").
function lifetimeHeader(F) {
  if (!F) return null;
  const before = F.beforeStewardCents > 0 ? `, including ${dollars(F.beforeStewardCents / 100)} before Steward` : "";
  return `${dollars(F.lifetime)} lifetime giving${before}`;
}

module.exports = { templatize, keyTotal, blankLost, blankIn, isYearEnd, claimsTotal, isGift, MONEY, fill, render, hasKeys, lifetimeHeader, dollars, KEYS, TOTAL_WORDS };
