// shared/numbers/giftText.js · LEDGER-1 item 4. TEXT THAT NAMES A GIFT READS THE GIFT ROW WHEN SHOWN.
//
// The fleet (29 Nov): "Flavia's thank-you draft thanks her for $2,608; her gift was $2,686.20", and
// one $15,000 gift named three ways (Gala Reserve; April 2026, General Operating; Sep 26, 2026). A
// thank-you draft is written once, when the gift is recorded, and stored. An edit to the gift (its
// amount, its date, its fund) never reached the words. TRUTH-3 (draftRender.js) already re-reads a
// person's TOTALS at render; this does the same for the GIFT a draft is about: every open, list and
// send restates the gift clause the draft was written with ("your gift of $X on <day> to <fund>",
// "your gifts of $A and $B", "making it $X") from the gift rows as they are now.
//
// Pure. `g` is { cents: [each gift's cents, in order], date: "YYYY-MM-DD" | null, fund: name | null,
// general: true when the gift went to the org's general fund, known: [its campaign's and event's names] (FIX-236) }.
"use strict";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const usd = c => {
  const n = (Number(c) || 0) / 100;
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
};
const listWords = cents => {
  const w = cents.map(usd);
  return w.length <= 1 ? (w[0] || "") : `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}`;
};
const longDay = d => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ""));
  return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : null;
};

const AMT = String.raw`\$\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\$\d+(?:\.\d{1,2})?`;
const LIST = `(?:${AMT})(?:(?:, | and )(?:${AMT}))*`;
const DAY = String.raw` on (?:${MONTHS.join("|")}) \d{1,2}, \d{4}`;
const GENERAL = ", which will go where it's needed most";
// "gift of $X[ on <day>][ to <fund>|, which will go where it's needed most]" up to the sentence's end
const CLAUSE = new RegExp(`(\\bgifts? of )(${LIST})((?:${DAY})?)((?: to [^.\\n]+?|${GENERAL.replace(/[.']/g, m => "\\" + m)})?)(?=\\.)`, "g");
const MAKING = new RegExp(`(\\bmaking it )(${AMT})`, "g");

// FIX-70: "gifts of $25 and $0" restated to the one gift left reads "gift of $25", and back; the sentence after it agrees.
const leadFor = (lead, n) => (n > 1 ? lead.replace(/gift of $/, "gifts of ") : lead.replace(/gifts of $/, "gift of "));
const EACH_ONE = "Each one is a real help", IT_IS = "It is a real help";

// FIX-236: A DONOR READS A FUND'S PUBLIC NAME OR NONE. Saved drafts hold the fund's own name, or one it had before. After the
// gift's amount and day, " to <name>" is now the fund's public name, the general fund's words, or the gift's own campaign or event;
// anything else is a name nobody chose for donors, and goes. A name can hold a full stop ("St. Anselm's"), so it ends where the
// draft's next sentence starts (draftNote.js), and only failing that at the first full stop.
const GENERAL_RE = GENERAL.replace(/[.']/g, m => "\\" + m);
const NEXT = "(?=\\.(?:[ \\t]*(?:\\n|$)| (?:Giving every|Starting here|It is|It has been|That makes|A gift this|You have given|Each one|We are honored)))";
const GIFT_AT = `(\\b(?:gifts? of |first gift, |pledge of |making it )(?:${LIST})(?:${DAY})?)`;
const FUND_AT = [new RegExp(`${GIFT_AT}( to [^\\n]{1,200}?|${GENERAL_RE}|)${NEXT}`), new RegExp(`${GIFT_AT}( to [^.\\n]+?)(?=\\.)`)];
function restateFund(text, g) {
  if (text == null || !g || !Array.isArray(g.known)) return text;
  const at = FUND_AT.find(r => r.test(text));
  return !at ? text : String(text).replace(at, (m, gift, was) => {
    if (g.fund) return `${gift} to ${g.fund}`;
    if (was.startsWith(" to ") && g.known.includes(was.slice(4))) return m;
    return gift + (g.general && was ? GENERAL : "");
  });
}

function restateGift(text, g) {
  if (text == null || !g || !Array.isArray(g.cents) || !g.cents.length) return text;
  text = restateFund(text, g);
  const amount = g.cents.length > 1 ? listWords(g.cents) : usd(g.cents[0]);
  const day = longDay(g.date);
  const fundPart = old => {
    if (!old || g.known) return old;   // FIX-236: restateFund has said it
    if (g.general) return GENERAL;
    if (g.fund) return ` to ${g.fund}`;
    return old;
  };
  return (g.cents.length === 1 ? String(text).replace(EACH_ONE, IT_IS) : String(text))
    .replace(CLAUSE, (m, lead, _amt, oldDay, oldFund) => `${leadFor(lead, g.cents.length)}${amount}${oldDay && day ? ` on ${day}` : oldDay}${fundPart(oldFund)}`)
    .replace(MAKING, (m, lead) => `${lead}${amount}`);
}

// FIX-73 item 1 · "YOUR FIRST GIFT" IS SAID ONCE. The fleet: one person held several open drafts, each thanking them for
// "your first gift": an older gift was typed or imported after the draft was written. A draft whose gift is no longer the
// first one on file (`before`: giftCount.js's gifts on or before its day) is shown with the words for a later gift.
const FIRST_LINES = [" It is the beginning of something, and we are glad you chose us to begin it with.",
  " Starting here, and this generously, means a great deal, and we would like you to see what it does.",
  " Starting here means a great deal, and we would like you to see what it does."];
const AGAIN_LINE = " You have given before, and choosing to do it again is the part we are most grateful for.";
const saysFirst = text => /\byour first gift\b/.test(String(text || ""));
function restateFirst(text, before) {
  if (!(Number(before) > 0) || !saysFirst(text)) return text;
  let out = String(text).replace(/\byour first gift, and for making it (?=\$)/, "your gift of ").replace(/\byour first gift, (?=\$)/, "your gift of ").replace(/\byour first gift\b/g, "your gift");
  for (const l of FIRST_LINES) out = out.replace(l, AGAIN_LINE);
  return out;
}

// The figures a stored text names for a gift that are not the gift's own (the dry run, the truth
// check): [] when every gift figure in the clause is the row's.
function staleFigures(text, g) {
  if (text == null || !g || !Array.isArray(g.cents) || !g.cents.length) return [];
  const want = new Set(g.cents.map(usd));
  const out = [];
  for (const m of String(text).matchAll(CLAUSE)) for (const a of m[2].split(/, | and /)) if (!want.has(a)) out.push(a);
  for (const m of String(text).matchAll(MAKING)) if (g.cents.length === 1 && !want.has(m[2])) out.push(m[2]);
  const day = longDay(g.date);
  for (const m of String(text).matchAll(CLAUSE)) if (m[3] && day && m[3] !== ` on ${day}`) out.push(m[3].trim());
  return out;
}

module.exports = { restateFirst, saysFirst, restateGift, restateFund, staleFigures, usd, longDay };
