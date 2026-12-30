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

// Of `ids` (people about to stay, or staying), those THIS import made and marked deceased, with nobody having said so
// since. An import writes its marks as it adds the person, so History (person_changes) has no row for those and one for
// every mark turned on after: by hand, by a later file or by a merge (FIX-104's rule).
async function markedByTheFile(query, orgId, importId, ids) {
  if (!ids.length) return [];
  return query(
    `SELECT d.id, d.name FROM donors d
      WHERE d.org_id = ? AND d.created_import_id = ? AND d.id = ANY(?::text[]) AND d.deleted_at IS NULL AND d.deceased IS TRUE AND d.deceased_marked_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM person_changes p WHERE p.org_id = d.org_id AND p.donor_id = d.id AND p.after ->> 'deceased' = 'true')
      ORDER BY d.name, d.id`, [orgId, importId, ids]);
}

function staysMarked(marked) {
  if (!marked.length) return "";
  const one = marked.length === 1;
  return ` ${names(marked)} ${one ? "stays" : "stay"} marked deceased, as the file said. If that's wrong, open ${one ? `${marked[0].name}'s page` : "each one's page"} and choose Undo: they're not deceased.`;
}

module.exports = { keeps, markedByTheFile, staysMarked };
