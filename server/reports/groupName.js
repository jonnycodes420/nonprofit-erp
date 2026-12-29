// server/reports/groupName.js · FIX-192. WHAT A GROUP MADE FROM A REPORT IS CALLED.
//
// "Mailing: Everyone who gave to the spring, Dec 28, 2026", and the next one that day ends "(2)". A group's name
// is at most 60 letters, and two in one organization can't share one (audiences_org_name_uk, any case), so what is
// cut is the report's name, at a whole word: never the day, and never the number that tells two of them apart.
"use strict";
const MAX = 60, NUMBER = " (99)".length;   // the room a number needs is kept free, so the first and the second read alike

const letters = s => [...String(s == null ? "" : s).replace(/\s+/g, " ").trim()];   // whole characters: a cut never leaves half of one
function cutAtWord(text, room) {
  const all = letters(text);
  if (all.length <= room) return all.join("");
  const words = all.slice(0, room + 1).join("").replace(/\s+\S*$/, "").replace(/[\s,;:.(&-]+$/, "");
  const cut = [...words].length <= room && words ? words : all.slice(0, room).join("");   // one very long word has no space to cut at
  return cut;
}

const groupName = (lead, label, dayWords) => `${lead}${cutAtWord(label, MAX - NUMBER - lead.length - dayWords.length - 2)}, ${dayWords}`;
const ownName = typed => cutAtWord(typed, MAX);   // a name a person chose is kept as typed, up to the length a name can be

// Save it under this name or, when the organization already has a group called that, the next number. The database
// is what decides (its unique index), so two made at the same moment get two names. Answers the name it was saved as.
async function savedOnce(name, insert) {
  for (let n = 1; ; n++) {
    const tail = n === 1 ? "" : ` (${n})`, as = n === 1 ? name : `${cutAtWord(name, MAX - tail.length)}${tail}`;
    try { await insert(as); return as; }
    catch (e) { if (e.code !== "23505" || e.constraint !== "audiences_org_name_uk") throw e; }
  }
}

module.exports = { groupName, ownName, savedOnce };
