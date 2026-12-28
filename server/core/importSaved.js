// server/core/importSaved.js · FIX-138. A FILE'S MARKS KEPT ON PEOPLE ALREADY HERE, AND WHAT AN IMPORT SAVED, READ BACK.
//
// server/imports/combined.js calls both, for one request.
//   · keepMarks: a mark the file carries is added to a person it matched, and never taken off: a blank or a No says nothing.
//   · readBack: the "written" side of the receipt (shared/workbookReceipt.js), counted from the database after the commit by the
//     ids this request wrote. It used to count the people the import created, so a gift for somebody already here, or one from
//     this month that is still in the queue, read as a loss.
"use strict";
const { inputCentsOr0, toDollars } = require("../money/cents");

const MARKS = [["deceased", "deceased"], ["doNotContact", "do_not_contact"], ["doNotSolicit", "do_not_solicit"], ["doNotMail", "do_not_mail"], ["doNotEmail", "do_not_email"]];
const yes = v => v === true || v === "true";

// `rows`: the file's people. `idOf(i)`: the person row i is. `matched`: the ones who were already here.
// -> { ids: everyone whose record may have changed, notMarked: [{ row, donorId, inFile, here }] }
// `names`: shared/importShape.js's name rules. `x(sql, params)` runs on the import's own transaction, after PEOPLE.snapshot, so its Undo
// takes off only what this added.
async function keepMarks(x, orgId, { rows, idOf, matched, names }) {
  const carry = rows.map((d, i) => ({ d, i, id: idOf(i) })).filter(r => r.d && matched.has(r.id) && (MARKS.some(([k]) => yes(r.d[k])) || yes(r.d.importedSustainer)));
  if (!carry.length) return { ids: [], notMarked: [] };
  const { matchNameKey, matchNamesCompatible } = names;
  const nameOf = new Map((await x("SELECT id, name FROM donors WHERE org_id=? AND id = ANY(?)", [orgId, [...new Set(carry.map(r => r.id))]])).map(r => [r.id, r.name]));
  // Two people can share one address or one old ID, so "deceased" goes on only when the names fit, and a household's record
  // never takes it from one person's row. The four "do not" marks go on either way: keeping a no is the safe mistake.
  const fits = (a, b) => { const [m, n] = [matchNameKey(a), matchNameKey(b)]; return !!m.household === !!n.household && matchNamesCompatible(m, n); };
  const add = new Map(), notMarked = [];
  for (const { d, i, id } of carry) {
    const m = add.get(id) || {};
    for (const [k, col] of MARKS) if (yes(d[k])) {
      if (k !== "deceased" || fits(nameOf.get(id), d.name)) m[col] = true;
      else notMarked.push({ row: i, donorId: id, inFile: String(d.name || ""), here: nameOf.get(id) || "" });
    }
    if (yes(d.importedSustainer)) { m.sustainer = true; const cents = inputCentsOr0(d.importedSustainerAmount, "importedSustainerAmount"); if (m.amount == null && cents > 0) m.amount = toDollars(cents); }
    if (Object.keys(m).length) add.set(id, m);
  }
  // One statement for the whole file. Only a person it changes is written.
  if (add.size) await x(`UPDATE donors d SET ${MARKS.map(([, c]) => `${c} = COALESCE(d.${c}, false) OR m.${c}`).join(", ")},
        imported_sustainer = COALESCE(d.imported_sustainer, false) OR m.sustainer,
        imported_sustainer_amount = CASE WHEN m.sustainer AND d.imported_sustainer IS NOT TRUE THEN m.amount ELSE d.imported_sustainer_amount END
      FROM (SELECT e.id, ${MARKS.map(([, c]) => `COALESCE((e.j ->> '${c}')::boolean, false) AS ${c}`).join(", ")},
                   COALESCE((e.j ->> 'sustainer')::boolean, false) AS sustainer, (e.j ->> 'amount')::numeric AS amount FROM jsonb_each(?::jsonb) AS e(id, j)) m
     WHERE d.id = m.id AND d.org_id = ?
       AND (${MARKS.map(([, c]) => `(m.${c} AND d.${c} IS NOT TRUE)`).join(" OR ")} OR (m.sustainer AND d.imported_sustainer IS NOT TRUE))`,
    [JSON.stringify(Object.fromEntries(add)), orgId]);
  return { ids: [...add.keys()], notMarked };
}

// The people half of the receipt, by the file's rows, because rows are what the screen showed.
async function readBack(query, orgId, { rows, idOf, matched, notMarked }) {
  const ids = rows.map((d, i) => idOf(i) || null);
  const now = new Map((await query(`SELECT id, imported_sustainer, ${MARKS.map(([, c]) => c).join(", ")} FROM donors
      WHERE org_id=? AND id = ANY(?) AND deleted_at IS NULL`, [orgId, [...new Set(ids.filter(Boolean))]])).map(r => [r.id, r]));
  const out = { donors: 0, donorsHere: 0, excluded: 0, sustainers: 0 }, not = new Set(notMarked.map(n => n.row));
  // a mark counts when the FILE carries it and the person has it
  rows.forEach((d, i) => {
    const p = now.get(ids[i]); if (!p) return;
    out.donors++;
    if (matched.has(p.id)) out.donorsHere++;
    const said = MARKS.filter(([k]) => yes(d[k]));
    if (said.length && said.every(([, c]) => p[c] === true) && !not.has(i)) out.excluded++;
    if (yes(d.importedSustainer) && p.imported_sustainer === true) out.sustainers++;
  });
  return { ...out, notMarked: notMarked.map(({ row, ...n }) => n) };
}

module.exports = { keepMarks, readBack };
