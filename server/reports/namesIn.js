// server/reports/namesIn.js · FIX-200. WHOSE NAMES ARE IN A PRINTED NAME.
//
// "Ivy, Jon and Kai Moss" names Kai Moss. Two questions read this: does a name about to be printed hold somebody who gave
// only anonymously, and does a remembered one hold somebody who was erased. Whole words, a first name with its last name, so
// "Joann Leeson" doesn't name Ann Lee and "Bea and Max Quill" does name Bea Quill. A name that is one word is never looked for
// inside another. When two people share a name it says yes for both: the caller asks, a person decides.
"use strict";

const SUFFIX = /^(jr|sr|ii|iii|iv|v|md|phd|esq)$/, TITLE = /^(dr|mr|mrs|ms|miss|mx|rev|fr|hon|prof|sir)$/;
const wordsOf = s => String(s || "").toLowerCase().replace(/[’]/g, "'").replace(/\./g, "").match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) || [];

// "June & Tom Farrow" -> [{ first: "june", last: "farrow" }, { first: "tom", last: "farrow" }]. "Smith, John" is John Smith.
function peopleIn(name) {
  let s = String(name || "").replace(/\([^)]*\)|\[[^\]]*\]/g, " ").trim();
  const turned = /^([^,&]+),\s*([^,]+)$/.exec(s);
  if (turned && !SUFFIX.test(wordsOf(turned[2]).join(" ")) && !/\sand\s/i.test(s)) s = `${turned[2]} ${turned[1]}`;
  const parts = s.split(/\s+and\s+|&|,/i).map(p => wordsOf(p).filter(w => !TITLE.test(w) && !SUFFIX.test(w))).filter(p => p.length);
  if (!parts.length) return [];
  const shared = parts[parts.length - 1], family = shared[shared.length - 1];
  return parts.map(p => ({ first: p[0], last: p.length > 1 ? p[p.length - 1] : family })).filter(p => p.first !== p.last);
}

// people: [{ id, name, org }] -> printed name -> the ones it names. Built once, asked for every line.
function finder(people) {
  const byLast = new Map(), orgs = new Map(), add = (m, k, v) => m.set(k, [...(m.get(k) || []), v]);
  for (const p of people) {
    if (p.org) { const w = wordsOf(p.name); if (w.length > 1) add(orgs, w[0], { p, phrase: ` ${w.join(" ")} ` }); }
    else for (const x of peopleIn(p.name)) add(byLast, x.last, { p, first: x.first });
  }
  return printed => {
    const words = wordsOf(printed), has = new Set(words), out = new Map(), line = ` ${words.join(" ")} `;
    for (const w of has) {
      for (const x of byLast.get(w) || []) if (has.has(x.first)) out.set(x.p.id, x.p);
      for (const x of orgs.get(w) || []) if (line.includes(x.phrase)) out.set(x.p.id, x.p);
    }
    return [...out.values()];
  };
}
// Does this printed name hold this one person's?
const names = (printed, person) => finder([{ id: 1, ...person }])(printed).length > 0 || wordsOf(printed).join(" ") === wordsOf(person.name).join(" ");

module.exports = { finder, names, peopleIn, wordsOf };
