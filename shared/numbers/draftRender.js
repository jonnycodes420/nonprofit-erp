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
//   keyTotal    STEWARD'S OWN words, until she has saved or reviewed them (server/drafts/render.js decides whose they are): the
//               one figure a sentence says is the person's running total (saysTotal) is read as the true total, as TRUTH-2 and
//               TRUTH-3 asked. Every other figure stays as written; the check at Send (server/drafts/figureCheck.js) refuses a
//               total gone stale.
//   blankLost   a waiting draft that lost an amount to the old rule shows [gift amount] ([year total] on a year-end
//               statement's email). Steward can't know it, so she types it, and until then it isn't sent (oneDraft.js).
// ONE QUESTION DECIDES BOTH: does the sentence say THIS figure is what the person has given in all? A total's word somewhere
// in the sentence isn't enough ("Last year you gave $150 in total", "your $211 is your largest so far"). Unsure means no: a
// figure is left alone, and a key the old rule could have written is a blank.
"use strict";

const KEYS = {
  total_giving: F => dollars(F.lifetime),
  giving_this_year: F => dollars(F.thisYear),
  last_gift_amount: F => (F.lastGift ? dollars(F.lastGift.amount) : "your gift"),
  gift_count: F => String(F.giftCount || 0),
};
const TOKEN = /\{\{(total_giving|giving_this_year|last_gift_amount|gift_count)\}\}/g;

// TRUTH-3's own list, kept as it was: the old rule fired on these, so only a sentence with one can have lost an amount.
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
// What the whole organization raised, not this person.
const EVERYBODYS = /\b(raised?|raising|goal|match(?:ed|ing)?)\b/i;
const KEY = "\\{\\{(?:total_giving|giving_this_year)\\}\\}";
const claimsTotal = s => TOTAL_WORDS.test(NOT_A_CLAIM.reduce((t, re) => t.replace(re, " "), String(s || "")));
const isGift = (s, at, len) => GIFT_BEFORE.test(s.slice(0, at)) || GIFT_AFTER.test(s.slice(at + len));
const GIFT_BLANK = "[gift amount]", YEAR_BLANK = "[year total]";


// ── Is this figure the person's running total? ──
const MONTH = "(?:January|February|March|April|June|July|August|September|October|November|December)";
// Another time than "ever" or "this year". May is a month only where it is said as one.
const ANOTHER_TIME = [/\b(?:last|past|previous|prior) (?:\w+ )?(?:year|month|week|quarter|spring|summer|fall|autumn|winter|season|time)s?\b/i, new RegExp(`\\b${MONTH}\\b`), /\b(?:[Ii]n|[Oo]n|[Tt]his|[Ll]ast|of|[Ss]ince|[Bb]y|[Ff]rom|until|through) May\b|\bMay \d/,
  /\b(?:19|20)\d{2}\b/, /\bthis (?:calendar year|month|week|quarter|spring|summer|fall|autumn|winter|season)\b/i, /\bin (?:one|two|three|four|five|six|\d+) (?:year|month|week|day)s?\b/i];
const SINCE = /\bsince\b(?! (?:your|their|his|her) first gift\b| (?:you|they) (?:first )?(?:joined|began|started|gave)\b)/i;
const PER = /^\s*(?:(?:a|an|per|each|every|apiece|monthly|weekly|quarterly|yearly|annually)\b|\/)/i;
const NOT_WHOLE = /^\s*(?:hundred|thousand|million|billion|[kmb]n?)\b/i;
const NOT_THEIRS = [/\b(?:largest|biggest|highest|smallest|record|most generous|new high)\b/i, /\b(?:tickets?|dinner|raffle|auction|table|seats?|paid|costs?|price)\b/i, /\bour goal\b/i, /\b(?:company|employer|business|household|family|parents|church|school|class|team|foundation) (?:has (?:now )?given|have (?:now )?given|gave)\b/i, /\b(?:together|everyone|community giving|giving day|our (?:total|lifetime|giving|donors|supporters|neighbors))\b/i,
  /\bto (?:the|our|a) (?:[\w'&-]+ )*(?:fund|campaign|program|project|appeal|drive|scholarship|fair|event)\b/i];
const WE = /\bwe\b(?!.*\byou)/i;
const NOUN = "(?:giving|generosity|support|contributions|donations|gifts)";
const LINK = "(?:\\s+(?:is|are|now|has|have|reached|passed|stands?|at|comes?|to|of|up|grown|about))*[\\s:(,]*$";
const FOR_US = "(?: (?:to|with|for) (?:us|(?:the )?[A-Z][\\w'&.-]*(?: (?:[A-Z&][\\w'&.-]*|of|the|for|and))*))?";
// What stands right before the figure …
const SAID_BEFORE = [
  new RegExp(`\\b(?:[Tt]otal|[Ll]ifetime|[Cc]umulative|[Oo]verall)(?: lifetime)? ${NOUN}${FOR_US}(?: (?:to date|so far|in all|this (?:fiscal )?year))*${LINK}`),
  new RegExp(`\\b[Ll]ifetime(?: total)?${FOR_US}${LINK}`), new RegExp(`\\b(?:[Yy]our|[Tt]heir) ${NOUN}${FOR_US} (?:to date|so far)${LINK}`), new RegExp(`\\btotal given(?: to date)?${LINK}`, "i"),
  new RegExp(`(?:\\b(?:your|their|his|her)|['’]s)\\b.*\\b${NOUN}\\b.*\\b(?:(?:has|have) (?:now )?(?:reached|passed|grown to|risen to)|now (?:reached|passed|stands at))\\s*$`, "i"),
  /\bthis (?:fiscal )?year(?:'s (?:giving|total|gifts))?(?: (?:is|so far|comes to|you(?:['’]ve| have)?|given|gave))*[\s:,(]*$/i,
];
// … or a verb before it, with the words after it saying the rest.
const GIVEN = /(?:\b(?:you|they)(?:['’]ve| have)? |\bhas |^\s*)(?:now |already |just )*given(?: us| to us)?(?: a (?:grand )?total of)?\s*$/i;
const GIVEN_ENDS = /^\s*(?:$|[.,;:!?)–—-]|and\b|(?:to|with) us\b|to (?:the )?[A-Z]|in (?:total|all)\b|altogether\b|so far\b|to date\b|over the years\b|across (?:all|\d|\{)|lifetime\b|total\b|since\b|this (?:fiscal )?year\b)/;
const GAVE = /\byou(?:['’]ve| have)?\b.*\b(?:gave|given|donated|contributed)\b|\b(?:brings?|brought|takes?|makes?) (?:you|it|that)\b|\bthat(?:['’]s| is| makes)\b|\b(?:your|their)\b.*\bgiving\b/i;
const IN_ALL = /^\s*(?:to us |with us )?(?:in (?:total|all)\b|altogether\b|so far\b|to date\b|over the years\b|in (?:total|lifetime) giving\b|this (?:fiscal )?year\b)/i;
// "You gave $90 in total at the gala": some of it, not all of it.
const FOR_SOMETHING = /\b(?:at|for|towards?|from|online|via|in (?:honor|memory) of)\b/i;
const LIFETIME_AFTER = /^\s*lifetime\s*(?:$|[.,;:!?)]|(?:giving|total|support)\b)/i;

// The words that belong to the figure at `at`: back to the figure before it (without that one's own date), on to the next one.
const FIGURE = new RegExp(`${MONEY.source}|\\{\\{(?:total_giving|giving_this_year|last_gift_amount)\\}\\}`, "gi");
function around(s, at, len) {
  const others = [...s.matchAll(FIGURE)].map(m => ({ from: m.index, to: m.index + m[0].length })).filter(m => m.from !== at);
  const last = others.filter(m => m.to <= at).pop(), next = others.find(m => m.from >= at + len);
  let before = s.slice(last ? last.to : 0, at);
  const after = s.slice(at + len, next ? next.from : s.length);
  if (last) { const own = before.search(/,|\b(?:brings?|brought|means|makes?|takes?|and|you|your)\b/i); if (own > 0) before = before.slice(own).replace(/^,/, ""); }
  // The clause it is in, and one that opens the sentence with a time ("In 2025, you gave …").
  const clauses = before.split(/[,;]\s|\s[–—-]\s|\band\b(?= )/), clause = clauses.pop();
  const opens = clauses.filter(c => /^\s*(?:in|last|during|this|since|for|over|on|by)\b/i.test(c)).join(" ");
  const tail = after.split(/[;:(]|\s[–—-]\s|,(?!\s(?:in|last|during|this|since|on)\b)|\band\b/)[0];
  return { before, after, near: `${opens} ${clause} · ${tail}`, tail };
}
const anotherTime = near => ANOTHER_TIME.some(re => re.test(near));
// "lifetime", "this year", or null: which total the sentence says this figure is.
function saysTotal(s, at, len) {
  if (!claimsTotal(s) || isGift(s, at, len) || THRESHOLD_BEFORE.test(s.slice(0, at))) return null;
  const { before, after, near, tail } = around(s, at, len);
  if (PER.test(after) || NOT_WHOLE.test(after) || /\b(?:every|each)\s*$/i.test(before) || anotherTime(near) || SINCE.test(near)) return null;
  if (EVERYBODYS.test(near) || WE.test(before) || NOT_THEIRS.some(re => re.test(near) || re.test(after))) return null;
  const said = SAID_BEFORE.some(re => re.test(before)) || LIFETIME_AFTER.test(after)
    || (!FOR_SOMETHING.test(tail) && ((GIVEN.test(before) && GIVEN_ENDS.test(after)) || (GAVE.test(s.slice(0, at)) && IN_ALL.test(after))));
  return !said ? null : THIS_YEAR.test(near) ? "giving_this_year" : "total_giving";
}
// A figure that is plainly for another time, or for each of something, so the check at Send doesn't hold it to today's total:
// "Last year you gave $150 in total". Never one said to be a total so far ("As of May 2026 you have given $150").
function isAnotherTimes(s, at, len) {
  const { before, after, near } = around(s, at, len);
  if (PER.test(after) || /\b(?:every|each)\s*$/i.test(before)) return true;
  return anotherTime(near) && /\b(?:gave|donated|contributed)\b/i.test(near) && !/\b(?:lifetime|reached|passed|given|so far|to date|cumulative|total giving)\b/i.test(near);
}
const bySentence = (text, f) => String(text).split(/((?<=[.!?])[ \t]+|\n+)/).map(f).join("");

// "$21,000" / "$1,050.50": the way a draft writes a figure.
function dollars(v) {
  const n = Number(v || 0);
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
}

const templatize = text => text;

// Pure: Steward's own words, with the one figure that is said to be the person's total as its key.
function keyTotal(text) {
  if (text == null) return text;
  return bySentence(text, part => {
    if (new RegExp(KEY).test(part)) return part;
    const figures = [...part.matchAll(MONEY)].filter(m => !THRESHOLD_BEFORE.test(part.slice(0, m.index)));
    if (figures.length !== 1) return part;
    const { index: at, 0: said } = figures[0], key = saysTotal(part, at, said.length);
    return key ? `${part.slice(0, at)}{{${key}}}${part.slice(at + said.length)}` : part;
  });
}

// Pure: an amount the old rule replaced, as a blank. It wrote its key over every figure in a sentence with a total's word, so
// there a key stays only where the sentence says it is that very total. A sentence without such a word was never touched.
function blankLost(text, { yearEnd = false } = {}) {
  if (text == null) return text;
  if (yearEnd) return String(text).split("{{total_giving}}").join(YEAR_BLANK);
  return bySentence(text, part => {
    const touched = TOTAL_WORDS.test(part.replace(new RegExp(KEY, "g"), ""));
    return part.replace(new RegExp(KEY, "g"), (key, at) => ((touched ? `{{${saysTotal(part, at, key.length)}}}` !== key : isGift(part, at, key.length)) ? GIFT_BLANK : key));
  });
}
// Pure: a quote from a person's file. Whatever key is in it, the old rule put it there.
const blankAll = text => (text == null ? text : String(text).replace(new RegExp(KEY, "g"), GIFT_BLANK));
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

module.exports = { templatize, keyTotal, blankLost, blankAll, blankIn, isYearEnd, claimsTotal, isGift, isAnotherTimes, MONEY, fill, render, hasKeys, lifetimeHeader, dollars, KEYS, TOTAL_WORDS };
