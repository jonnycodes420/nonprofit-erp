// server/imports/undoSays.js · FIX-319. WHAT UNDO SAYS ABOUT THE PEOPLE IT KEEPS.
//
// The confirm and the result read this one file. Who stays is undoPeople.js's rule, never a second copy of it.
// Nothing here writes: somebody the file made and Undo keeps stays exactly as they are, deceased mark included,
// because the note added since may be a condolence and mail to a family can't be taken back. She is told instead.
"use strict";

const n = k => k.toLocaleString("en-US");
const list = (xs, say) => xs.slice(0, 5).map(say).join("; ") + (xs.length > 5 ? `; and ${n(xs.length - 5)} more` : "");
const names = xs => {
  const shown = xs.slice(0, 5).map(p => p.name), more = xs.length - shown.length;
  if (more > 0) shown.push(`${n(more)} more`);
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}` : shown[0];
};

// The confirm's words for the people the file made that Undo keeps. `kept` is undoPeople.peopleWithActivity's rows.
function keeps(kept) {
  const since = kept.filter(p => p.movable !== false), here = kept.filter(p => p.movable === false), say = p => `${p.name} (${p.why})`;
  return (since.length ? ` Undo keeps ${n(since.length)} ${since.length === 1 ? "person" : "people"} with activity since the import: ${list(since, say)}.` : "")
    + (here.length ? ` Undo keeps ${n(here.length)} ${here.length === 1 ? "record that was" : "records that were"} here before the import: ${list(here, say)}.` : "");
}

// Of `ids` (people about to stay, or staying), those this import made and marked deceased, with nobody having said so since.
const markedByTheFile = (query, orgId, importId, ids) => require("../donors/personChanges").fileMarkedDeceased(query, orgId, importId, ids);

function staysMarked(marked) {
  if (!marked.length) return "";
  const one = marked.length === 1;
  return ` ${names(marked)} ${one ? "stays" : "stay"} marked deceased, as the file said. If that's wrong, open ${one ? `${marked[0].name}'s page` : "each one's page"} and choose Undo: they're not deceased.`;
}

module.exports = { keeps, markedByTheFile, staysMarked };
