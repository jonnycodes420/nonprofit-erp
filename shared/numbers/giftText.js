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
// given: [what each gift of property is called, or null for money] (FIX-301), pledgeProperty: true when a payment on its pledge was property, general: true when the gift went to the org's general fund, known: [its campaign's and event's names] (FIX-236) }.
"use strict";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const usd = c => {
  const n = (Number(c) || 0) / 100;
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
};
const listWords = w => {
  return w.length <= 1 ? (w[0] || "") : `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}`;
};
const longDay = d => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ""));
  return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : null;
};

// FIX-236: one way to read an amount. With two ("$5" as either half), a list of them doubled the work with each one.
const AMT = String.raw`\$(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?(?!\d|,\d|\.\d)`;
const LIST = `(?:${AMT})(?:(?:, | and )(?:${AMT}))*`;
const DAY = String.raw` on (?:${MONTHS.join("|")}) \d{1,2}, \d{4}`;
// FIX-301: stock and goods, as a draft names them (server/receipts/receiptParts.js namedWords): never a figure. Each begins its own
// way and a description holds no round brackets, so a list of them still reads one way.
const TICKER = "[A-Z0-9][A-Z0-9&/-]*(?:[. ][A-Z0-9&/-]+)*";
const THING = `(?:\\d[\\d,]*(?:\\.\\d+)? shares?(?: of ${TICKER})?|shares of ${TICKER}|(?:stock|property)(?: \\([^()\\n]*\\))?)`;
const ITEM = `(?:${AMT}|${THING})`, ITEMS = `${ITEM}(?:(?:, | and )${ITEM})*`;
const GENERAL = ", which will go where it's needed most";
// "gift of $X[ on <day>][ to <fund>|, which will go where it's needed most]" up to the sentence's end
const clauseOf = list => new RegExp(`(\\bgifts? of )(${list})((?:${DAY})?)((?: to [^.\\n]+?|${GENERAL.replace(/[.']/g, m => "\\" + m)})?)(?=\\.)`, "g");
const CLAUSE = clauseOf(LIST), CLAUSE_ANY = clauseOf(ITEMS);
const FIRST_ANY = new RegExp(`\\byour first gift, (${ITEM})(?=${DAY}| to |, which|\\.)`, "g"), SHARES = /^(?:\d|shares )/;
const MADE_IT = new RegExp(`\\b(gift)((?: to |, which will go)[^\\n]{1,300}?)?, and for making it ${AMT}`, "g");   // an old draft's words
const PLEDGE_OF = /\b(finishing your pledge )of (?=\$)/g;
const MAKING = new RegExp(`(\\bmaking it )(${AMT})`, "g");

// FIX-70: "gifts of $25 and $0" restated to the one gift left reads "gift of $25", and back; the sentence after it agrees.
const leadFor = (lead, n) => (n > 1 ? lead.replace(/gift of $/, "gifts of ") : lead.replace(/gifts of $/, "gift of "));
const EACH_ONE = "Each one is a real help", IT_IS = "It is a real help";

// FIX-236: A DONOR READS A FUND'S PUBLIC NAME OR NONE. Saved drafts hold the fund's own name, or one it had before. Wherever a draft
// says a gift went " to <name>", that is now the fund's public name, the general fund's words, or the gift's own campaign or event;
// anything else is a name nobody chose for donors, and goes. `g.names`: every name the organization's funds have, longest first.
// Only the name goes: the sentence after it is never read past (nameEnd), and a person's own words that aren't a place a gift went
// ("your gifts of $500 to date") stay as they are.
const GIFT_SAID = new RegExp(`\\b(?:gifts? of |first gift, |pledge of |making it )(?:${ITEMS})(?:${DAY})?|\\byour (?:first |monthly )?gift${DAY}|\\byour (?:first )?gift(?=(?: to |, which will go)[^\\n]{1,300}?, and for making it \\$)`, "g");
const AND_MAKING = ", and for making it $";
const DRAFT_NEXT = /^\.(?: (?:Giving every|Starting here|It is|It has been|That makes|That is \d|A gift this|You have given|Each one|We are honored)|[ \t]*(?:\n|$))/;   // draftNote.js's sentences, or the line's end
const OPENS = /^(?:It|That|This|These|Those|You|Your|We|Our|I|The|They|Their|A|An|Each|Giving|Starting|Thanks?|And|But|With|In|On|My|He|She|What|When|Because|Every)\b/;
const BEFORE_A_NAME = /(?:^|\s)(?:St|Ste|Mt|Ft|Dr|Mr|Mrs|Ms|Fr|Rev)$/;
// Where the name at the start of `s` ends. Its own full stops stay inside it: "St. Anselm's", or capitals up to a full stop that a draft's own sentence follows.
function nameEnd(s, names) {
  for (const n of names) if (n && s.startsWith(n) && /^(?:[.,;!?\n]|$| [a-z])/.test(s.slice(n.length))) return n.length;
  const line = s.slice(0, 300).split("\n")[0];
  for (let i = 0; i < line.length; i++) {
    const rest = line.slice(i + 1);
    if (/[;!?]/.test(line[i])) return i;
    if (line[i] === "," && /^ [a-z]/.test(rest) && !DRAFT_NEXT.test(line.slice(Math.max(i, line.indexOf(".", i))))) return i;
    if (line[i] !== "." || !/^(?: |$)/.test(rest)) continue;
    const next = rest.trimStart();
    if (!next || OPENS.test(next) || DRAFT_NEXT.test(line.slice(i))) return i;
    const run = /^(?:(?:[A-Z0-9][\w'’&-]*|of|the|and|for|&)(?: |(?=\.)))+(?=\.)/.exec(next);   // "Merry Christmas." is hers, unless a draft's sentence follows
    if (!BEFORE_A_NAME.test(line.slice(0, i)) && !(run && DRAFT_NEXT.test(next.slice(run[0].length)))) return i;
  }
  return line.length;
}
function restateFund(text, g) {
  if (text == null || !g || !Array.isArray(g.known)) return text;
  const t = String(text), names = [...(g.names || []), ...g.known, g.fund].filter(Boolean).sort((a, b) => b.length - a.length);
  let out = "", at = 0, named = false, place = -1;   // `place`: where a draft that names no fund says the one it has now
  for (const m of t.matchAll(GIFT_SAID)) {
    const end = m.index + m[0].length;
    if (end <= at) continue;
    const s = t.slice(end, end + 400), making = /gift$/.test(m[0]) ? s.indexOf(AND_MAKING) : -1;
    out += t.slice(at, end); at = end;
    let was = "";
    if (s.startsWith(GENERAL)) was = GENERAL;
    else if (s.startsWith(" to ")) {
      const name = s.slice(4), n = making > 0 ? making - 4 : nameEnd(name, names), said = name.slice(0, n);
      if (making > 0 || names.includes(said) || /^(?:[^a-z]|(?:our|the|my|an?|his|her|their|this) )/.test(said) || (/^\. /.test(name.slice(n)) && DRAFT_NEXT.test(name.slice(n)))) was = ` to ${said}`;
    }
    if (!was) { if (place < 0 && DRAFT_NEXT.test(s)) place = out.length; continue; }
    at += was.length;
    if (g.fund) { out += ` to ${g.fund}`; named = true; }
    else if (was !== GENERAL && g.known.includes(was.slice(4))) out += was;
    else if (g.general) out += GENERAL;
  }
  out += t.slice(at);
  return g.fund && !named && place >= 0 ? `${out.slice(0, place)} to ${g.fund}${out.slice(place)}` : out;
}

function restateGift(text, g) {
  if (text == null || !g || !Array.isArray(g.cents) || !g.cents.length) return text;
  if (g.pledgeProperty) text = String(text).replace(PLEDGE_OF, "$1with your gift of ");   // the pledge's figure would say what its property counted for
  text = restateFund(text, g);
  const own = Array.isArray(g.given) ? g.given : [], amount = listWords(g.cents.map((c, i) => own[i] || usd(c)));
  // FIX-301: goods nobody has described are "your gift", with nothing after it; "your first gift, $5,000" of stock names it too
  const said = lead => (amount === "property" ? lead.replace(/ of $/, "") : `${lead}${amount}`);
  if (own.some(Boolean)) text = String(text).replace(FIRST_ANY, () => (g.cents.length > 1 ? `your gifts of ${amount}` : SHARES.test(amount) ? `your first gift, ${amount}` : said("your first gift of ")));
  if (own.some(Boolean)) text = text.replace(MADE_IT, (m, lead, to) => `${said(leadFor(`${lead} of `, g.cents.length))}${to || ""}`);
  const day = longDay(g.date);
  const fundPart = old => {
    if (!old || g.known) return old;   // FIX-236: restateFund has said it
    if (g.general) return GENERAL;
    if (g.fund) return ` to ${g.fund}`;
    return old;
  };
  return (g.cents.length === 1 ? String(text).replace(EACH_ONE, IT_IS) : String(text))
    .replace(Array.isArray(g.given) ? CLAUSE_ANY : CLAUSE, (m, lead, _amt, oldDay, oldFund) => `${said(leadFor(lead, g.cents.length))}${oldDay && day ? ` on ${day}` : oldDay}${fundPart(oldFund)}`)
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
  let out = String(text).replace(/\byour first gift, and for making it (?=\$)/, "your gift of ").replace(/\byour first gift, (?=\$|\d[\d,.]* shares?\b|shares of )/, "your gift of ").replace(/\byour first gift\b/g, "your gift");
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

module.exports = { THING, restateFirst, saysFirst, restateGift, restateFund, staleFigures, usd, longDay };
