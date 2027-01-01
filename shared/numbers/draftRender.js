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
//   {{gift_<letters>}}    that one gift (giftKey spells its id) as it is now, less its refunds (server/core/draftText.js reads it, for this organization
//                         and this person only). Gone, refunded in full or not theirs, it is a blank.
//   {{year_total_<letters>}}  what they gave in that calendar year (yearKey), as the year-end template says it
// A KEY IS LETTERS AND UNDERSCORES ONLY. After a Roll back an older server reads these drafts. It can't fill a key it doesn't
// know, and it holds the email only if the key looks like the ones it has always known (brandKit.js placeholdersIn).
//
// FIX-279: WORDS ARE SAVED AS THEY WERE WRITTEN. From TRUTH-3 until this build, every read and every saved edit turned EVERY
// dollar figure in a sentence with a word like "in all" or "so far" into the lifetime, so "Your gift of $211 means you have
// now given $361" went out saying $361 twice. Now:
//   keysAtWrite what the AI wrote, as it is saved: a figure becomes its key only when the sentence says it is the person's
//               total AND it is that total at this moment. Fixed sentences and templates write their keys themselves.
//   keepKeys    what she saves from her edit: her words, with a key put back only in a sentence she left as it was
//   WORDS_RULE  the mark on a draft saved this way (words_rule). A marked draft is only ever filled. The two below are asked
//               only of a draft with no mark, one an older version saved:
//   keyTotal    STEWARD'S OWN words, until she has saved or reviewed them (server/core/draftText.js decides whose they are): the
//               one figure a sentence says is the person's running total (saysTotal) is read as the true total, as TRUTH-2 and
//               TRUTH-3 asked. Every other figure stays as written; the check at Send (server/drafts/figureCheck.js) refuses a
//               total gone stale.
//   blankLost   a waiting draft that lost an amount to the old rule shows [gift amount] ([year total] on a year-end
//               statement's email). Steward can't know it, so she types it, and until then it isn't sent (oneDraft.js).
// ONE QUESTION DECIDES BOTH: does the sentence say THIS figure is what the person has given in all? A total's word somewhere
// in the sentence isn't enough ("Last year you gave $150 in total", "your $211 is your largest so far"). Unsure means no: a
// figure is left alone, and a key the old rule could have written is a blank.
"use strict";
const { THING } = require("./giftText");   // FIX-301: stock and goods as a draft names them

const KEYS = {
  // FIX-301: a donor reads what they gave of stock or goods by name or by count, never a value. A total nobody can split is a blank.
  total_giving: F => (F.said && F.said.unsure ? GIFT_BLANK : (F.said && F.said.life) || dollars(F.lifetime)),
  giving_this_year: F => (F.said && F.said.thisYear) || dollars(F.thisYear),
  last_gift_amount: F => (!F.lastGift ? "your gift" : F.lastGift.given === "property" ? GIFT_BLANK : F.lastGift.given || dollars(F.lastGift.amount)),
  gift_count: F => String(F.giftCount || 0),
};
const TOKEN = /\{\{(total_giving|giving_this_year|last_gift_amount|gift_count|gift_((?:[a-p]{2})+)|year_total_([a-j]{4}))\}\}/g;
const WORDS_RULE = 1;
// An id as letters a to p, two for each byte, and back; a year as letters a to j.
const letters = id => Buffer.from(String(id), "utf8").toString("hex").replace(/./g, h => "abcdefghijklmnop"[parseInt(h, 16)]);
const idOf = l => Buffer.from(l.replace(/./g, c => "abcdefghijklmnop".indexOf(c).toString(16)), "hex").toString("utf8");
const yearOf = l => l.replace(/./g, c => "abcdefghij".indexOf(c));
const giftKey = id => `{{gift_${letters(id)}}}`;
const yearKey = year => `{{year_total_${String(year).replace(/\d/g, n => "abcdefghij"[n])}}}`;
const giftIdsIn = (...texts) => texts.flatMap(t => [...String(t || "").matchAll(TOKEN)].map(m => m[2]).filter(Boolean).map(idOf));
const asksYear = text => /\{\{year_total_/.test(String(text || ""));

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
const KEY = "\\{\\{(?:total_giving|giving_this_year)\\}\\}";
const claimsTotal = s => TOTAL_WORDS.test(NOT_A_CLAIM.reduce((t, re) => t.replace(re, " "), String(s || "")));
const isGift = (s, at, len) => GIFT_BEFORE.test(s.slice(0, at)) || GIFT_AFTER.test(s.slice(at + len));
const GIFT_BLANK = "[gift amount]", YEAR_BLANK = "[year total]";

// ── Is this figure the person's running total? ──
// Only when the sentence is one of a few sure forms, whole, from its subject to its end: "you have (now) given N", "your (total,
// lifetime) giving has (now) reached N" or "is N", "lifetime total: N", "(N total)". Everything else is left to the check at
// Send. A list of what a total is NOT was tried first and can't be finished: "your late husband has given $150 in total".
// In them ¤ is the figure asked about, ¢ any other, and ⌂ this organization's own name (named, below).
const US = "(?: (?:to|with) (?:us|(?:the )?⌂\\d+⌂))?", YEAR = "this (?:fiscal )?year", ALL = "in total|in all|altogether|so far|to date|over the years";
const TOTAL_GIVING = "(?:(?:total|lifetime|total lifetime|cumulative|overall) )?(?:giving|generosity|support)";
const OPENS = `(?:(?:^\\s*(?:Dear [^,]{1,60}, )?(?:(?:[Ii]n total|[Ii]n all|[Aa]ltogether|[Tt]o date|[Ss]o far|[Oo]ver the years|[Aa]s of today|[Ww]ith this(?: gift)?|[Ww]ith your latest gift|[Ss]ince your first gift|(?:[Ss]o far )?[Tt]his (?:fiscal )?year),? )?(?:[Ww]e(?: are|['’]re) (?:so |very |truly )?(?:grateful|thankful) that )?)|, and |\\b(?:means|know) (?:that )?)`;
const ENDS = `${US}(?:,? (?:${ALL}|${YEAR}))*(?: across (?:¢|\\{\\{gift_count\\}\\}|\\d+) gifts)?(?=\\s*$|[.!?;:)]|,? (?:and|with your latest|including)\\b|, ¢ of (?:it|that)\\b|, (?:which|thank you|over the years)\\b)`;
const SURE = [
  `${OPENS}[Yy]ou(?:['’]ve| have) (?:now |already )?given(?: us)?(?: a (?:grand )?total of)? ¤${ENDS}`,
  `${OPENS}[Yy]our ${TOTAL_GIVING}${US}(?: (?:so far|to date))? (?:has (?:now )?(?:reached|passed|grown to)|now stands at|stands at|is(?: now)?|totals) ¤${ENDS}`,
  `${OPENS}[Yy]our (?:total )?gifts (?:so far|to date) (?:come to|total) ¤${ENDS}`,
  `\\b(?:brings|bringing|bring) your ${TOTAL_GIVING}${US} to ¤${ENDS}`, `\\bbrings you to ¤ in (?:all|total)${ENDS}`,
  `${OPENS}[Yy]our lifetime giving of ¤ (?:has|is|means)\\b`,
  `^\\s*(?:[Yy]our )?(?:[Ll]ifetime|[Tt]otal|[Ll]ifetime total|[Tt]otal lifetime|[Ll]ifetime giving|[Tt]otal giving|[Tt]otal given|[Tt]otal lifetime giving|[Tt]otal gifts)${US}(?: (?:so far|to date))?(?:: | is (?:now )?)¤${ENDS}`,
  `^\\s*(?:Milestone: )?¤ lifetime(?: giving)?\\s*[.!]?\\s*$`, `^\\s*[Nn]ow given ¤ total\\b\\s*[.!]?\\s*$`, `\\blifetime giving \\(¤ total\\)`,
  `^\\s*(?:Dear [^,]{1,60}, )?[Yy]ou(?:['’]ve given| have given| gave) ¢ (?:so far )?${YEAR},(?: and)? ¤ in (?:all|total)${ENDS}`,
].map(f => new RegExp(f));
const SURE_YEAR = [`${OPENS}[Yy]ou(?:['’]ve given| have given| gave) ¤ (?:so far )?${YEAR}(?=\\s*$|[.!?;:]|,)`, `\\bincluding ¤ (?:so far )?${YEAR}(?=\\s*$|[.!?;:])`,
  `^\\s*(?:Dear [^,]{1,60}, )?(?:[Ss]o far )?[Tt]his (?:fiscal )?year,? you(?:['’]ve given| have given| gave) ¤(?: (?:${ALL}))*(?=\\s*$|[.!?;:,])`,
  `^\\s*(?:[Gg]iving t|T)his (?:fiscal )?year: ¤`].map(f => new RegExp(f));
const FIGURE = new RegExp(`${MONEY.source}|\\{\\{(?:total_giving|giving_this_year|last_gift_amount)\\}\\}`, "gi");
// "giving_this_year", "total_giving", or null: which total the sentence says the figure at `at` is.
function saysTotal(s, at) {
  const asked = s.replace(FIGURE, (_, i) => (i === at ? "¤" : "¢"));
  if (SURE_YEAR.some(re => re.test(asked))) return "giving_this_year";
  const m = SURE.map(re => asked.match(re)).find(Boolean);
  return !m ? null : THIS_YEAR.test(m[0].replace(/¢ (?:so far )?this (?:fiscal )?year/i, "")) ? "giving_this_year" : "total_giving";
}
// Steward's own three sentences, as it writes them, whatever name is inside: a milestone's, and the two letters in brandKit.js.
// Read across the whole text, because "St. Mary's" ends a sentence for every rule that splits on a full stop.
const ANY = "[^\\n$¤¢{}]{1,120}?", SAYS = `(?<figure>${MONEY.source}|${KEY})`;
const OWN = [`Your giving to ${ANY} has now (?:reached|passed) ${SAYS}, and we wanted to thank you for every gift that got it there\\.`, `You have given ${SAYS} to ${ANY} over the years, and it mattered\\.`];
const OWN_WITH_GIFT = `means you have now given ${SAYS} to ${ANY}, and every year of it has counted\\.`;
const ownTotals = (text, frames) => new Set(frames.flatMap(f => [...text.matchAll(new RegExp(f, "dg"))].map(m => m.indices.groups.figure[0])));
// The organization's name where a gift is "to" it, out of the way while the words are judged: a name can hold a full stop, a
// number or a word like "Fund". Pure: f reads the words without it, and gets the way to put it back.
function named(text, name, f) {
  const n = String(name || "").trim(), kept = [];
  const back = w => w.replace(/⌂(\d+)⌂/g, (whole, i) => (kept[i] == null ? whole : kept[i]));
  if (n.length < 2) return f(text, back);
  const re = new RegExp(`(?<=\\bto (?:the )?)${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`, "gi");
  return back(f(text.replace(re, w => `⌂${kept.push(w) - 1}⌂`), back));
}

// A figure that is plainly for another time, or for each of something, so the check at Send doesn't hold it to today's total:
// "Last year you gave $150 in total". Never one said to be a total so far ("As of May 2026 you have given $150").
const MONTH = "(?:January|February|March|April|June|July|August|September|October|November|December)";
const ANOTHER_TIME = [/\b(?:last|past|previous|prior) (?:\w+ )?(?:year|month|week|quarter|spring|summer|fall|autumn|winter|season|time)s?\b/i, new RegExp(`\\b${MONTH}\\b`), /\b(?:[Ii]n|[Oo]n|[Tt]his|[Ll]ast|of|[Ss]ince|[Bb]y|[Ff]rom|until|through) May\b|\bMay \d/, /\b(?:19|20)\d{2}\b/];
const PER = /^\s*(?:(?:a|an|per|each|every|apiece|monthly|weekly|quarterly|yearly|annually)\b|\/)/i;
function isAnotherTimes(s, at, len) {
  const others = [...s.matchAll(FIGURE)].filter(m => m.index !== at), last = others.filter(m => m.index < at).pop(), next = others.find(m => m.index > at);
  const before = s.slice(last ? last.index + last[0].length : 0, at), after = s.slice(at + len, next ? next.index : s.length);
  if (PER.test(after) || /\b(?:every|each)\s*$/i.test(before)) return true;
  const near = `${before} · ${after}`;
  return ANOTHER_TIME.some(re => re.test(near)) && /\b(?:gave|donated|contributed)\b/i.test(near) && !/\b(?:lifetime|reached|passed|given|so far|to date|cumulative|total giving)\b/i.test(near);
}
// f(sentence, where it starts), over every sentence of the text.
function bySentence(text, f) {
  let at = 0;
  return text.split(/((?<=[.!?])[ \t]+|\n+)/).map(part => { const out = f(part, at); at += part.length; return out; }).join("");
}

// "$21,000" / "$1,050.50": the way a draft writes a figure.
function dollars(v) {
  const n = Number(v || 0);
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
}

// Pure: Steward's own words, with the one figure that is said to be the person's total as its key. `orgName` is the
// organization's name today, so "to Riverside Fund" is read as "to us".
function keyTotal(text, orgName = null) {
  if (text == null) return text;
  return named(String(text), orgName, words => {
    const own = ownTotals(words, OWN);
    return bySentence(words, (part, from) => {
      if (new RegExp(KEY).test(part)) return part;
      const figures = [...part.matchAll(MONEY)].filter(m => !THRESHOLD_BEFORE.test(part.slice(0, m.index)));
      if (figures.length !== 1) return part;
      const { index: at, 0: said } = figures[0], key = own.has(from + at) ? "total_giving" : claimsTotal(part) && saysTotal(part, at);
      return key ? `${part.slice(0, at)}{{${key}}}${part.slice(at + said.length)}` : part;
    });
  });
}

// Pure: an amount the old rule replaced, as a blank. It wrote its key over every figure in a sentence with a total's word, so
// there a key stays only where the sentence says it is that very total. A sentence without such a word was never touched.
function blankLost(text, { yearEnd = false, orgName = null } = {}) {
  if (text == null) return text;
  if (yearEnd) return String(text).split("{{total_giving}}").join(YEAR_BLANK);
  return named(String(text), orgName, (words, back) => {
    const own = ownTotals(words, [...OWN, OWN_WITH_GIFT]);
    return bySentence(words, (part, from) => {
      if (!new RegExp(KEY).test(part)) return part;
      const touched = TOTAL_WORDS.test(back(part).replace(new RegExp(KEY, "g"), ""));
      return part.replace(new RegExp(KEY, "g"), (key, at) => {
        const lost = own.has(from + at) ? key !== "{{total_giving}}" : touched ? `{{${saysTotal(part, at)}}}` !== key : isGift(part, at, key.length);
        return lost ? GIFT_BLANK : key;
      });
    });
  });
}
// Pure: a quote from a person's file. Whatever key is in it, the old rule put it there.
const blankAll = text => (text == null ? text : String(text).replace(new RegExp(KEY, "g"), GIFT_BLANK));
// The blank a draft row still holds, as it would be read, or null. A row not yet read (core/draftText.js) carries org_name, so
// the send plan answers as the screen does.
const isYearEnd = d => String((d && d.milestone_key) || "").startsWith("template:year_end:");
function blankIn(d) {
  const words = [d && d.subject, d && d.body].map(w => blankLost(w, { yearEnd: isYearEnd(d), orgName: d && d.org_name }) || "").join("\n");
  return [GIFT_BLANK, YEAR_BLANK].find(b => words.includes(b)) || null;
}

// Pure: the keys filled from figures F (draftFigures.js; F.giftAmount(id) is one gift in dollars and F.yearTotal(year) a year's, or null). Without F, the
// words as stored.
const say = (v, blank) => (v > 0 ? dollars(v) : blank);
// FIX-301: F.giftGiven(id) is what a gift of property is called, "" when nobody described it, or null for money.
const sayGift = (F, id) => { const given = F.giftGiven ? F.giftGiven(id) : null; return given == null ? say(F.giftAmount && F.giftAmount(id), GIFT_BLANK) : given || GIFT_BLANK; };
const sayYear = (F, year) => { const v = F.yearTotal && F.yearTotal(year); return (F.said && v != null && F.said.year(year, Math.round(v * 100))) || say(F.said ? 0 : v, YEAR_BLANK); };
function fill(text, F) {
  if (text == null || !F) return text;
  return String(text).replace(TOKEN, (_, k, gift, year) => (gift ? sayGift(F, idOf(gift)) : year ? sayYear(F, yearOf(year)) : KEYS[k](F)));
}

// Pure: words the AI has just written for figures F. A figure becomes a key only when its sentence says it is the person's
// running total (saysTotal) and it is that total now, to the cent. Two that both are stay figures: the check at Send judges them.
function keysAtWrite(text, F, orgName = null) {
  if (text == null || !F) return text;
  const now = { total_giving: Math.round(Number(F.lifetime || 0) * 100), giving_this_year: Math.round(Number(F.thisYear || 0) * 100) };
  return named(String(text), orgName, words => {
    const own = ownTotals(words, OWN);
    return bySentence(words, (part, from) => {
      const hits = [...part.matchAll(MONEY)].filter(m => !THRESHOLD_BEFORE.test(part.slice(0, m.index)))
        .map(m => ({ at: m.index, said: m[0], key: own.has(from + m.index) ? "total_giving" : claimsTotal(part) && saysTotal(part, m.index) }))
        .filter(h => h.key && now[h.key] > 0 && Math.round(Number(h.said.replace(/[$,\s]/g, "")) * 100) === now[h.key]);
      return hits.filter(h => hits.filter(x => x.key === h.key).length === 1).reverse()
        .reduce((out, h) => `${out.slice(0, h.at)}{{${h.key}}}${out.slice(h.at + h.said.length)}`, part);
    });
  });
}

// Pure: what is saved when she saves `typed`. `keyed` is the draft with its keys, F the figures today, and `opened` the words
// the editor opened with: a gift can land, or be corrected, while it is open, and the figure she left alone is the one she was
// shown, not today's. Without them (an older tab), she was shown today's.
// A key goes back only where the sentence around it is the one she was shown, whole, with that figure still in its place;
// another figure in it may be changed. A sentence she reworded keeps the figures she typed: a key put back there by its amount
// alone would turn "Last year you gave $361" into next month's total.
const reEsc = w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SLOT = new RegExp(`${MONEY.source}|${TOKEN.source}|\\[(?:gift amount|year total)\\]`, "gi");
const IN_A_SLOT = `(?:${MONEY.source} in money and )?\\d+ gifts? of property|${THING}|${MONEY.source}|\\[gift amount\\]|\\[year total\\]`;
const sentences = text => { const parts = []; bySentence(String(text == null ? "" : text), part => { parts.push(part); return part; }); return parts; };
function keepKeys(keyed, F, typed, opened = null) {
  if (typed == null || keyed == null || !F) return typed;
  const shown = new Map();   // the sentence as a pattern → the ones it stands for, in order: [the key, or null for a figure, …]
  for (const p of sentences(keyed).map(x => x.trim()).filter(hasKeys)) {
    const slots = []; let at = 0, like = "";
    for (const m of p.matchAll(SLOT)) {
      const isKey = m[0].startsWith("{{"), said = isKey ? fill(m[0], F) : "";
      like += reEsc(p.slice(at, m.index)) + (m[0] === "{{gift_count}}" ? "(\\d+)" : `(${IN_A_SLOT}${isKey && !new RegExp(`^(?:${IN_A_SLOT})$`, "i").test(said) ? `|${reEsc(said)}` : ""}${m[0] === "{{last_gift_amount}}" ? "|your gift" : ""})`);
      slots.push(isKey ? m[0] : null); at = m.index + m[0].length;
    }
    like = `^${like}${reEsc(p.slice(at))}$`;
    shown.set(like, [...(shown.get(like) || []), slots]);
  }
  if (!shown.size) return typed;
  const parts = sentences(typed), was = sentences(opened), today = sentences(fill(keyed, F));
  for (const [like, were] of shown) {
    const re = new RegExp(like, "d"), found = ps => { const f = ps.map((p, i) => [i, p.length - p.trimStart().length, p.trim().match(re)]).filter(x => x[2]); return f.length === were.length ? f : null; };
    const mine = found(parts), read = found(was) || found(today);
    if (!mine || !read) continue;   // one of two alike is gone: which one can't be told
    mine.forEach(([i, lead, m], n) => were[n].map((key, k) => [key, m.indices[k + 1], m[k + 1] === read[n][2][k + 1]]).reverse().forEach(([key, [from, to], same]) => {
      if (key && same) parts[i] = parts[i].slice(0, lead + from) + key + parts[i].slice(lead + to);
    }));
  }
  return parts.join("");
}

// Steward's own words, read today.
const render = (text, F, orgName = null) => fill(keyTotal(text, orgName), F);
const hasKeys = text => new RegExp(TOKEN.source).test(String(text || ""));

// The header line a draft card shows beside the person: the same lifetime key,
// and, when an import stated a total, that it is in it ("including $37,206
// before Steward").
function lifetimeHeader(F) {
  if (!F) return null;
  const before = F.beforeStewardCents > 0 ? `, including ${dollars(F.beforeStewardCents / 100)} before Steward` : "";
  return `${dollars(F.lifetime)} lifetime giving${before}`;
}

module.exports = { WORDS_RULE, giftKey, yearKey, giftIdsIn, asksYear, keysAtWrite, keepKeys, keyTotal, blankLost, blankAll, blankIn, isYearEnd, claimsTotal, isGift, isAnotherTimes, MONEY, fill, render, hasKeys, lifetimeHeader, dollars, KEYS, TOTAL_WORDS };
