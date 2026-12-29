// shared/numbers/unfilled.js · FIX-277. THE ONE READER OF A FIELD NOBODY FILLED.
//
// She writes "Dear {first name}," the way her last system, Word or Steward's own Layers list showed it, and the donor read
// exactly that. What an unfilled field looks like is decided here and nowhere else.
//   Found:  one, two or three braces round words, <<words>>, *|WORDS|* and %TWO_WORDS%.
//   Asked:  [words] and «words» only with { square: true }: "[sic]" and « Merci » are ordinary words.
//   Not:    {{first_name}}, spelled as Steward spells a field. Each letter and email has its own list of the real ones.
// Pure, and CommonJS, so the browser build names it in client/vite.config.js.
"use strict";

// Words start with a letter. The marks after it are the ones other systems put in a field: {{first_name|friend}}, {{contact.first_name}}.
const WORDS = "[ \\u00a0]{0,4}\\p{L}[\\p{L}\\p{M}\\p{N} \\u00a0_'’./|:,\"=&-]{0,80}";
const FORMS = [`\\{{1,3}${WORDS}\\}{1,3}`, `<<${WORDS}>>`, `\\*\\|${WORDS}\\|\\*`, "%[A-Z]+(?:_[A-Z]+)+%"];
const SQUARE = [`\\[${WORDS}\\]`, `«${WORDS}»`];
const ALWAYS = new RegExp(FORMS.join("|"), "gu"), WITH_SQUARE = new RegExp([...FORMS, ...SQUARE].join("|"), "gu");
const REAL = /^\{\{\s*[a-zA-Z0-9_]+\s*\}\}$/;

// Every one in these words, once each, as it was written.
function unfilledIn(text, { square = false } = {}) {
  const found = String(text == null ? "" : text).match(square ? WITH_SQUARE : ALWAYS) || [];
  return [...new Set(found.filter(raw => !REAL.test(raw)).map(raw => raw.replace(/\u00a0/g, " ")))];
}

// An email's HTML as the words a person reads: its style sheet is full of braces, and a word can be half in bold.
// "<<First Name>>" typed as HTML is not a tag, so it stays.
const ENTITY = { nbsp: " ", lt: "<", gt: ">", quot: "\"", apos: "'", rsquo: "’", lsquo: "‘", laquo: "«", raquo: "»", lbrace: "{", lcub: "{", rbrace: "}", rcub: "}", amp: "&" };
const letter = n => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : " ");
function wordsOfHtml(html) {
  return String(html == null ? "" : html)
    .replace(/<!--[\s\S]*?-->/g, " ").replace(/<(style|script)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/(?<!<)<\/?(?:p|div|br|hr|h[1-6]|ul|ol|li|table|tbody|tr|td|th|blockquote)\b[^<>]*>/gi, "\n")
    .replace(/(?<!<)<\/?[a-z][^<>]*>/gi, "")
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (all, d, x, name) => (d ? letter(Number(d)) : x ? letter(parseInt(x, 16)) : ENTITY[name.toLowerCase()] || all));
}

const andList = a => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
// "{first name} would reach people as it is written."
const wouldReach = raws => `${andList(raws)} would reach people as ${raws.length === 1 ? "it is" : "they are"} written.`;

module.exports = { unfilledIn, wordsOfHtml, wouldReach };
