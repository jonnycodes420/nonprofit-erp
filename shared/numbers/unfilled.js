// shared/numbers/unfilled.js · FIX-277. THE ONE READER OF A FIELD NOBODY FILLED.
//
// She writes "Dear {first name}," the way her last system, Word or Steward's own Layers list showed it, and the donor read
// exactly that. What an unfilled field looks like is decided here and nowhere else.
//   Found:  one, two or three braces round words ({1st Name} and {Gift Amount $} too, on one line, with no semicolon), {!Contact.FirstName}, <<words>>, *|WORDS|*, %%words%% and %TWO_WORDS%.
//   Paper:  { paper: true }, for a letter, a receipt and a saved template: braces or << >> round anything with a letter or a
//           number in it, over a line's end too. An email's words can hold "{ color: red; }" and "{2026}", so it doesn't ask.
//   Asked:  [words] and «words», with all of paper's, only with { square: true }: "[sic]" and « Merci » are ordinary words.
//   Not:    {{first_name}}, spelled as Steward spells a field. Each letter and email has its own list of the real ones.
//           { raw: true } finds it too: for words after they were filled, and for places nothing fills (a Code block).
// Pure, and CommonJS, so the browser build names it in client/vite.config.js.
"use strict";

// Words start with a letter. The marks after it are the ones other systems put in a field: {{first_name|friend}}, {{contact.first_name}}.
const WORDS = "[ \\u00a0]{0,4}\\p{L}[\\p{L}\\p{M}\\p{N} \\u00a0_'’./|:,\"=&()?!-]{0,80}";
// A letter just inside both: "50%% off and 20%% more" is no field.
const PERCENT = `%%(?=\\p{L})${WORDS}(?<![ \\u00a0])%%`;
const WORD_WORD = "%[A-Z]+(?:_[A-Z]+)+%";
// The same braces round words that start with a number or a sign: {1st Name}, {#name}, {Gift Amount $}.
const SIGNS = "(?=[^{}<>\\n;]{0,80}\\p{L})[^{}<>\\n;]{1,80}";
const FORMS = [`\\{{1,3}!?${WORDS}\\}{1,3}`, `\\{{1,3}${SIGNS}\\}{1,3}`, PERCENT, `<<${WORDS}>>`, `<<${SIGNS}>>`, `\\*\\|${WORDS}\\|\\*`, WORD_WORD];
// On paper, what is inside stays on its line, or the next: a brace in one paragraph and a brace in another are not a pair.
// `not` is what it may not hold; it must hold a letter or a number.
const inside = (not, or = "") => { const c = `(?:[^${not}\\n]|\\n(?![ \\t\\r]*\\n)${or})`; return `(?=${c}*?[\\p{L}\\p{N}])${c}*`; };
// Braces may hold a field of their own: "{Dear {{first_name}}}" would print its outer pair.
// A dollar sign just before one brace goes with it: "${gift amount}" is the amount, sign and all.
const BRACES = `(?:\\$(?=\\{[^{]))?(?:\\{\\s{0,4}){1,4}${inside("{}", "|\\{\\{[^{}\\n]*\\}\\}|\\{[^{}\\n]*\\}")}(?:\\s{0,4}\\}){1,4}`;
const ON_PAPER = [BRACES, PERCENT, `<<${inside("<>")}>>`, `\\*\\|${inside("*|")}(?:\\|${inside("*|")})?\\|\\*`, WORD_WORD];
// Hers to print as written, so nothing above may hide inside: "[{first name}]" is {first name}.
const OWN = "(?:(?!%%|%[A-Z]+_|\\*\\|)[^\\[\\]{}<>«»]){1,80}";
const SQUARE = [`\\[(?=[^\\[\\]]*\\p{L})${OWN}\\]`, `«(?=[^«»]*\\p{L})${OWN}»`];
const reader = forms => new RegExp(forms.join("|"), "gu");
const ALWAYS = reader(FORMS), PAPER = reader(ON_PAPER), WITH_SQUARE = reader([...ON_PAPER, ...SQUARE]);
const REAL = /^\{\{\s*[a-zA-Z0-9_]+\s*\}\}$/;

// Every one in these words, once each, as it was written.
function unfilledIn(text, { square = false, paper = false, raw = false } = {}) {
  const found = String(text == null ? "" : text).match(square ? WITH_SQUARE : paper ? PAPER : ALWAYS) || [];
  return [...new Set(found.filter(f => raw || !REAL.test(f)).map(plain))];
}
// Only the ones that read right: after a fill, what is still here is a {{field}} that fill doesn't have.
const spelledRight = text => unfilledIn(text, { raw: true }).filter(f => REAL.test(f));
const plain = f => f.replace(/\s/g, " ");   // a tab, a new line and a space Word won't break a line at are still a space

// For a letter from Word, where she says what goes in each.
const ONLY_SQUARE = new RegExp(`^(?:${SQUARE.join("|")})$`, "u");
const isSquare = raw => ONLY_SQUARE.test(String(raw));                                        // may be her own words
const spansIn = text => [...String(text).matchAll(WITH_SQUARE)].map(m => [m.index, m.index + m[0].length]);
const nameOf = raw => String(raw).replace(/^[{<«[*|%!\s]+|[}>»\]*|%\s]+$/g, "").split("|")[0];   // "{{first_name|friend}}" is first_name
// Every one at once: one after the other, {first_name} would take the middle out of the {{first_name}} beside it.
const putFields = (text, chosen) => String(text).replace(WITH_SQUARE, m => (Object.hasOwn(chosen, plain(m)) ? `{{${chosen[plain(m)]}}}` : m));

// An email's HTML as the words a person reads: its style sheet is full of braces, and a word can be half in bold.
// "<<First Name>>" typed as HTML is not a tag, so it stays.
const ENTITY = { nbsp: " ", lt: "<", gt: ">", quot: "\"", apos: "'", rsquo: "’", lsquo: "‘", laquo: "«", raquo: "»", lbrace: "{", lcub: "{", rbrace: "}", rcub: "}", amp: "&" };
const letter = n => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : " ");
const LINES = new Set("p div hr h1 h2 h3 h4 h5 h6 ul ol li table tbody tr td th blockquote".split(" "));
const PIECE = /<!--|<(style|script)\b|(?<!<)<\/?([a-z][a-z0-9]*)[^<>]*>|&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi;
// Where a browser ends each: --!> closes a comment too, <!--> is a whole one, and </style x> closes a style sheet.
// It looks 200 characters for the end of that tag, no further, so a long run of them stays quick to read.
const CLOSES = { comment: /--!?>/g, style: /<\/style(?=[\s/>])(?:[^>]{0,200}>)?/gi, script: /<\/script(?=[\s/>])(?:[^>]{0,200}>)?/gi };
// Read once, left to right, so nothing taken out can make a tag of what is around it. For searching: never put on a page.
// A comment or a style sheet that is never closed is read as words: better to find too much than to miss a field.
function wordsOfHtml(html) {
  const text = String(html == null ? "" : html), piece = new RegExp(PIECE), open = new Set();
  let out = "", at = 0, m;
  while ((m = piece.exec(text))) {
    const [all, sheet, tag, dec, hex, name] = m;
    let end = m.index + all.length, words;
    if (all === "<!--" || sheet) {
      const kind = sheet ? sheet.toLowerCase() : "comment", close = CLOSES[kind];
      close.lastIndex = sheet ? end : m.index + 2;
      const shut = open.has(kind) ? null : close.exec(text);
      if (shut) { end = shut.index + shut[0].length; words = " "; } else { open.add(kind); words = all; }
    } else if (tag) words = LINES.has(tag.toLowerCase()) ? "\n" : /^br$/i.test(tag) ? " " : "";
    else if (dec || hex) words = letter(dec ? Number(dec) : parseInt(hex, 16));
    else words = ENTITY[name.toLowerCase()] || all;
    out += space(text.slice(at, m.index)) + words;
    at = piece.lastIndex = end;
  }
  return out + space(text.slice(at));
}
const space = s => s.replace(/\s+/g, " ");   // a new line in the HTML is a space on the page

// What would still show once an email is filled. `fill` is the send's own; without one, every {{word}} counts as filled.
// It finds what a send can't fill though it reads right: {{first_<b>name</b>}}, or a {{field}} that send doesn't have.
const FIELD = /\{\{\s*[a-zA-Z0-9_]+\s*\}\}/g;
function unfilledAfter(html, fill = s => s.replace(FIELD, "x")) {
  const typed = unfilledIn(wordsOfHtml(html)), after = spelledRight(wordsOfHtml(fill(String(html == null ? "" : html))));
  return [...new Set([...typed, ...after])];
}

const asHtml = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");   // words, to be read by wordsOfHtml as they are
const andList = a => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
// "{first name} would reach people as it is written."
const wouldReach = raws => `${andList(raws)} would reach people as ${raws.length === 1 ? "it is" : "they are"} written.`;

// "Your message has {first name} in it, which would print as it is written."
const wouldPrint = raws => `${andList(raws)} in it, which would print as ${raws.length === 1 ? "it is" : "they are"} written.`;

module.exports = { unfilledIn, asHtml, spelledRight, unfilledAfter, wordsOfHtml, wouldReach, wouldPrint, andList, isSquare, spansIn, nameOf, putFields };
