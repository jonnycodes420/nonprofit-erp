// server/atlas/shortName.js · ATLAS-18 item 4. A SHORT NAME OR A FAMILY RESOLVES, OR IS SAID NOT FOUND.
//
// Jarvis (5 to 6 Dec, the walk org): "Thank Fenwick for me." said "couldn't find Fenwick" while "Fenwick Holdings,
// Inc." worked, and "Show me the Smiths." returned the record being viewed (Fenwick). Reproduced on staging
// (8785f1e, the walker). Causes: the name parser reads "Fenwick Holdings, Inc." as "Last, First" (its comma), so one
// word matched no first or last name; and a step whose name the read left empty fell back to the person on the page.
//
//   orgShort(word, all)   ATLAS-16's short-form key (orgNames.js), its first word: "Fenwick" is every record whose
//                         name, suffixes set aside, starts with the word Fenwick. Two are both offered, never one picked.
//   familyOf(said)        "the Smiths", "the Smith family", "Smiths" → "smith" (the surname), else null.
//   read(text)            "Show me the Smiths", "find the Smith family": a find, in code, AI on or off.
//   notFoundLine(who)     a family no one carries: "No one named Smith is on file." Never the page's record.
"use strict";
const ON = require("./orgNames");

function orgShort(word, all) {
  const w = ON.key(word);
  if (!w || w.includes(" ") || w.length < 3) return [];
  return (all || []).filter(p => p && p.name && /,|\b(?:inc|llc|ltd|corp|co|company|foundation|trust|holdings|group|fund|church|partners)\b/i.test(p.name) && ON.key(p.name).split(" ")[0] === w);
}

// ATLAS-25 item 1: the first whole word of a name, whatever it is made of. "W402" is "W402 Permutation Probe": the name
// parser leaves out a word with a digit in it, so one such word was nobody's first name, last name or short form, and
// "Brief me on W402" said no one was on file. Two are both offered, never one picked.
function leadWord(word, all) {
  const w = ON.key(word);
  if (!w || w.includes(" ") || w.length < 3) return [];
  return (all || []).filter(p => p && p.name && ON.key(p.name).split(" ")[0] === w);
}

// Plural nouns that are not a family: "show me the donors" is a list, not the Donor family.
const STOP = /^(?:donors|people|gifts|tasks|numbers|results|details|campaigns|events|funds|appeals|reports|totals|figures|plans|pledges|grants|members|volunteers|contacts|records|notes|drafts|emails|thanks|thank-yous|names|lists|groups|households|organizations|organisations|orgs|supporters|givers|funders|lapsed|lybunts|sybunts|rows|dates|months|years|weeks|days|journeys|sequences|pages|forms|steps|calls|meetings|letters|receipts|numbers|basics|others|rest|ones|newcomers|regulars|majors|sustainers|monthlies|recurrings)$/i;
const FAMILY = /^(?:the\s+)?([a-z][a-z'-]+?)(?:\s+family|\s+household|(?<=[^s])s|(?<=s)es)$/i;
function familyOf(said) {
  const s = String(said || "").replace(/[’]/g, "'").replace(/[.!?]+$/, "").trim();
  if (!/^the\s+|\s+(?:family|household)$/i.test(s)) return null;   // a bare "Douglas" is a name, never a family
  if (STOP.test(s.replace(/^the\s+/i, ""))) return null;
  const m = FAMILY.exec(s);
  return m ? m[1].toLowerCase() : null;
}

const FIND = /^(?:(?:please|can you|could you)\s+)?(?:show me|find|pull up|look up|open|bring up)\s+(the\s+[A-Za-z][a-z'-]+(?:s|\s+family|\s+household))\s*[.!?]*$/i;
function read(text) {
  const m = FIND.exec(String(text || "").replace(/[’]/g, "'").trim());
  return m && familyOf(m[1]) ? { kind: "find", who: m[1], family: familyOf(m[1]), words: String(text || "").trim() } : null;
}

// "the Smiths" inside her words, for a step whose name the read left empty (it is never the page's record).
function familyIn(words) {
  const m = /\bthe\s+([A-Z][a-z'-]+(?:s|\s+family|\s+household))\b/.exec(String(words || ""));
  return m && familyOf(`the ${m[1]}`) ? `the ${m[1]}` : null;
}

const cap = s => s.replace(/(^|[\s'-])([a-z])/g, (x, a, b) => a + b.toUpperCase());
function notFoundLine(who, fallback) {
  const f = familyOf(who);
  return f && !STOP.test(f + "s") ? `No one named ${cap(f)} is on file, so I didn't open anyone.` : fallback;
}

module.exports = { orgShort, leadWord, familyOf, familyIn, read, notFoundLine };
