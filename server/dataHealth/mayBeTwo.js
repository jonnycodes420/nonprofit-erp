// server/dataHealth/mayBeTwo.js · FIX-307. TWO NAMES NEARLY ALIKE THAT MAY BE TWO PEOPLE.
//
// dataHealth.js nameRelation calls two names alike when they are a letter or two apart, one is cut short, or only the middle differs.
// That is reason enough to show a pair. It isn't reason enough to be sure of it: a pair is sure only when the two first names are
// surely one person's (shared/nearNames.js surelyOneFirst) and the middle names, if both have one, agree. Otherwise it is at most
// medium, and says which. The pair is still offered: "Theresa" and "Teresa" are usually one person, and a person can see it.
//
//   mayBeTwo(a, b, oneFirst, merged)   the reason, or null. `merged(d)`: the names of records merged into d (writtenApart.js), so
//                                      a middle name or a longer first name that a merge set aside still counts
// Pure: nothing here touches the database.
"use strict";
const W = require("../core/asWritten");
const MIDDLES = "the middle names are different", COUPLE = "one record names two people";
// "Pat Orr, MD": what stands after the comma isn't a first name
const DEGREES = new Set("md phd esq cpa rn dds dvm mba jd do edd psyd lcsw pe ret".split(" "));

// { first, firstWritten, middle } of one name. "Reed, Paul A." is read last name first, as many exports write it.
function read(name) {
  const { nameTokens, normName } = require("./dataHealth");
  const raw = String(name || ""), comma = raw.indexOf(","), before = nameTokens(raw.slice(0, Math.max(comma, 0))), after = comma < 0 ? [] : nameTokens(raw.slice(comma + 1));
  const turned = before.length > 0 && after.length > 0 && !(before.length > 1 && after.every(t => DEGREES.has(t)));
  const t = turned ? [...after, ...before] : nameTokens(raw), first = t[0] || "";
  const word = raw.split(/[\s,]+/).find(w => normName(w) === first);
  const last = raw.split(/\s+/).map(nameTokens).filter(w => w.length).pop() || [];   // "Sanders-Johnson" is one surname
  return { words: t.length, first, middle: t.slice(1, turned ? after.length : -last.length || 1).join(" "),
    firstWritten: word ? word.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "") : first.charAt(0).toUpperCase() + first.slice(1) };
}
// the middle name from its own column, else from the name, else from what the file gave while the record is still called that
function middleOf(d) {
  const { normName, nameRelation } = require("./dataHealth"), own = normName(d.middle_name) || read(d.name).middle;
  if (own) return own.replace(/^and /, "");
  const f = W.filed(d);
  return f && nameRelation(d.name, f.saved) ? normName(f.middleName) || read(f.name).middle : "";
}
// "A." and "Alan" agree. "Paul" and "Paula" don't: the first word may be "Pastor" or "J."
const agree = (p, q, oneFirst) => p === q || ((p.length === 1 || q.length === 1) && p[0] === q[0]) || oneFirst(p, q);
const apart = (x, y, oneFirst) => { const p = x.split(" "), q = y.split(" "); return !!x && !!y && p.slice(0, q.length).some((w, i) => !agree(w, q[i], oneFirst)); };
// "Paul and Mary Reed" is two people's record. Beside "Paul Reed" it isn't surely his.
const COUPLE_RE = /[\p{L}.)]\s*(?:&|\+|\/)\s*\p{L}|\s(?:and)\s+\p{L}/iu;
const couple = d => COUPLE_RE.test(String(d.name || ""));

function mayBeTwo(a, b, oneFirst, merged = () => []) {
  const { isOrgPerson } = require("./dataHealth");
  if (isOrgPerson(a) && isOrgPerson(b)) return null;   // an organization has no first name
  const x = read(a.name), y = read(b.name);
  if (!x.first || !y.first || (x.words === 1) !== (y.words === 1)) return null;
  if (couple(a) !== couple(b)) return COUPLE;
  if (!oneFirst(x.first, y.first)) return `${x.firstWritten} and ${y.firstWritten} may be two people`;
  // "Ted" that Edward was merged into isn't surely Theodore. Only a merged name that is surely this one's counts: a slip she
  // merged by hand is settled.
  const all = (d, me) => [d, ...merged(d).filter(m => oneFirst(read(m.name).first, me.first))], as = all(a, x), bs = all(b, y);
  for (const p of as) for (const q of bs) {
    const f = read(p.name), g = read(q.name);
    if (!oneFirst(f.first, g.first)) return `${f.firstWritten} and ${g.firstWritten} may be two people`;
  }
  return as.some(p => bs.some(q => apart(middleOf(p), middleOf(q), oneFirst))) ? MIDDLES : null;
}
module.exports = { mayBeTwo, MIDDLES, COUPLE };
