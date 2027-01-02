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

// FIX-270 · What the import's gifts started, before and after. `journeys` and `sequences` are how many are, or were, running.
const count = (k, one, many = one + "s") => `${n(k)} ${k === 1 ? one : many}`;
const stopped = ({ journeys = 0, sequences = 0 }) => [journeys && count(journeys, "journey"), sequences && count(sequences, "email sequence")].filter(Boolean).join(" and ");
const its = gifts => (gifts === 1 ? "its gift" : "their gifts");
// ", and stops 1 journey and 1 email sequence its gift started, and 1 membership goes back to the term before". `by`: whose starting it was.
const willStop = ({ journeys, sequences, terms = 0, by }) => { const s = stopped({ journeys, sequences });
  return (s ? `, and stops ${s} ${by} started` : "") + (terms ? `, and ${count(terms, "membership")} ${terms === 1 ? "goes" : "go"} back to the term before` : ""); };
// An automatic email that already went, or is on its way at this second: `emailed` is a row for each, oldest first.
function emailsGone(emailed, gifts) {
  if (!emailed.length) return "";
  const to = [...new Map(emailed.map(e => [e.donorId, e.name])).values()], shown = to.slice(0, 3), more = to.length - shown.length;
  const last = more > 0 ? `${n(more)} more` : shown.length > 1 ? shown.pop() : "";
  return ` ${count(emailed.length, "email")} ${its(gifts)} started already went, to ${shown.join(", ")}${last ? ` and ${last}` : ""}, and can't be taken back.`;
}
const goesOn = donorIds => { const k = new Set(donorIds).size; return k ? ` An older journey goes on for ${count(k, "person", "people")}.` : ""; };
// `kept`: the people whose new term somebody changed since, so it stays.
const keptTerms = kept => kept.slice(0, 3).map(name => ` ${name}'s membership was changed since, so it stays as it is.`).join("")
  + (kept.length > 3 ? ` ${count(kept.length - 3, "more membership")} ${kept.length === 4 ? "was changed since, so it stays as it is" : "were changed since, so they stay as they are"}.` : "");
const termsBack = (back, kept) => (back ? ` ${count(back, "membership")} ${back === 1 ? "is" : "are"} back to the term before.` : "") + keptTerms(kept || []);

function staysMarked(marked) {
  if (!marked.length) return "";
  const one = marked.length === 1;
  return ` ${names(marked)} ${one ? "stays" : "stay"} marked deceased, as the file said. If that's wrong, open ${one ? `${marked[0].name}'s page` : "each one's page"} and choose Undo: they're not deceased.`;
}

module.exports = { stopped, its, willStop, emailsGone, goesOn, keptTerms, termsBack, keeps, markedByTheFile, staysMarked };
