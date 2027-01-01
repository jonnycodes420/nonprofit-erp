// server/core/importSaved.js · FIX-138. A FILE'S MARKS KEPT ON PEOPLE ALREADY HERE, AND WHAT AN IMPORT SAVED, READ BACK.
//
// server/imports/combined.js calls both, for one request.
//   · keepMarks: a mark the file carries is added to a person it matched, and never taken off: a blank or a No says nothing.
//   · alreadyDeceased: which of these people are marked already, for a file's rows that mention a death (personMarks.js).
//   · readBack: the "written" side of the receipt (shared/workbookReceipt.js), counted from the database after the commit by the
//     ids this request wrote. It used to count the people the import created, so a gift for somebody already here, or one from
//     this month that is still in the queue, read as a loss.
"use strict";
const { PLANS } = require("../../shared/numbers/recurringPlans");
const { inputCentsOr0, toDollars } = require("../money/cents");

const MARKS = [["deceased", "deceased"], ["doNotContact", "do_not_contact"], ["doNotSolicit", "do_not_solicit"], ["doNotMail", "do_not_mail"], ["doNotEmail", "do_not_email"]];
// FIX-292: how the file says a monthly giver stopped (shared/monthlyGivers.js). Kept with the mark, and only with a new one.
const STOPPED_TAGS = ["card-failed", "stale-frequency"];
const yes = v => v === true || v === "true";

// The monthly mark means "gave monthly in the old system, no card here yet", and puts a person on the list to ask to reconnect. Somebody
// whose card Steward already charges would be charged twice, so the mark never goes on them. A paused plan can start again: it counts.
async function chargedNow(x, orgId, ids) {
  if (!ids.length) return new Set();
  return new Set((await x(`SELECT id FROM donors d WHERE org_id=? AND id = ANY(?)
      AND ((stripe_subscription_id IS NOT NULL AND COALESCE(stripe_subscription_status, 'active') NOT IN ('canceled','cancelled'))
        OR EXISTS (SELECT 1 FROM ${PLANS()} p WHERE p.org_id = d.org_id AND p.donor_id = d.id AND p.source = 'card' AND p.standing <> 'ended'))`, [orgId, ids])).map(r => r.id));
}

// Every part of a person's name that can say a row is somebody else's, the title their file wrote included (FIX-152): id -> { name, salutation, middleName, suffix }. FIX-144 asks too.
async function namesOf(x, orgId, ids) {
  if (!ids.length) return new Map();
  return new Map((await x("SELECT id, name, salutation, middle_name, suffix, created_import_id, file_name_as_written, imported_sustainer FROM donors WHERE org_id=? AND id = ANY(?)", [orgId, [...new Set(ids)]])).map(r => [r.id, { ...require("./asWritten").seen(r), monthly: r.imported_sustainer === true }]));
}

// `rows`: the file's people. `idOf(i)`: the person row i is. `matched`: the ones who were already here.
// -> { ids: everyone whose record may have changed, notMarked: [{ row, donorId, inFile, here }] }
// `names`: shared/importShape.js's name rules. `x(sql, params)` runs on the import's own transaction, after PEOPLE.snapshot, so its Undo
// takes off only what this added.
async function keepMarks(x, orgId, { rows, idOf, matched, names }) {
  const carry = rows.map((d, i) => ({ d, i, id: idOf(i) })).filter(r => r.d && matched.has(r.id) && (MARKS.some(([k]) => yes(r.d[k])) || yes(r.d.importedSustainer)));
  if (!carry.length) return { ids: [], notMarked: [], charged: new Set(), had: new Set() };
  const here = await namesOf(x, orgId, carry.map(r => r.id));
  const live = await chargedNow(x, orgId, carry.filter(r => yes(r.d.importedSustainer)).map(r => r.id));
  // Two people can share one address or one old ID, so "deceased" goes on only when they are surely one person (title, middle
  // initial and Jr. included), and a household's record never takes it from one person's row. The four "do not" marks go on either way: keeping a no is the safe mistake.
  const add = new Map(), notMarked = [];
  for (const { d, i, id } of carry) {
    const m = add.get(id) || {};
    for (const [k, col] of MARKS) if (yes(d[k])) {
      if (k !== "deceased" || names.surelySamePerson(here.get(id), d)) m[col] = true;
      else notMarked.push({ row: i, donorId: id, inFile: String(d.name || ""), here: (here.get(id) || {}).name || "" });
    }
    if (yes(d.importedSustainer) && !live.has(id)) { m.sustainer = true; const cents = inputCentsOr0(d.importedSustainerAmount, "importedSustainerAmount"); if (m.amount == null && cents > 0) m.amount = toDollars(cents);
      if (!m.last && /^\d{4}-\d{2}-\d{2}$/.test(String(d.importedSustainerLastGift || ""))) m.last = d.importedSustainerLastGift;
      m.tags = [...new Set([...(m.tags || []), ...(Array.isArray(d.tags) ? d.tags : []).filter(t => STOPPED_TAGS.includes(t))])]; }
    if (Object.keys(m).length) add.set(id, m);
  }
  // One statement for the whole file. Only a person it changes is written.
  if (add.size) await x(`UPDATE donors d SET ${MARKS.map(([, c]) => `${c} = COALESCE(d.${c}, false) OR m.${c}`).join(", ")},
        imported_sustainer = COALESCE(d.imported_sustainer, false) OR m.sustainer,
        imported_sustainer_amount = CASE WHEN m.sustainer AND d.imported_sustainer IS NOT TRUE THEN m.amount ELSE d.imported_sustainer_amount END,
        imported_sustainer_last_gift = CASE WHEN m.sustainer AND d.imported_sustainer IS NOT TRUE THEN m.last ELSE d.imported_sustainer_last_gift END,
        tags = CASE WHEN m.sustainer AND d.imported_sustainer IS NOT TRUE AND NOT lower(steward_text_list(d.tags)::text)::jsonb @> m.tags THEN
          (steward_text_list(d.tags) || COALESCE((SELECT jsonb_agg(t.v) FROM jsonb_array_elements(m.tags) AS t(v) WHERE NOT lower(steward_text_list(d.tags)::text)::jsonb @> t.v), '[]'::jsonb))::text ELSE d.tags END
      FROM (SELECT e.id, ${MARKS.map(([, c]) => `COALESCE((e.j ->> '${c}')::boolean, false) AS ${c}`).join(", ")},
                   COALESCE((e.j ->> 'sustainer')::boolean, false) AS sustainer, (e.j ->> 'amount')::numeric AS amount,
                   e.j ->> 'last' AS last, COALESCE(e.j -> 'tags', '[]'::jsonb) AS tags FROM jsonb_each(?::jsonb) AS e(id, j)) m
     WHERE d.id = m.id AND d.org_id = ?
       AND (${MARKS.map(([, c]) => `(m.${c} AND d.${c} IS NOT TRUE)`).join(" OR ")} OR (m.sustainer AND d.imported_sustainer IS NOT TRUE))`,
    [JSON.stringify(Object.fromEntries(add)), orgId]);
  return { ids: [...add.keys()], notMarked, charged: live, had: new Set([...here].filter(([, p]) => p.monthly).map(([id]) => id)) };
}

// The people half of the receipt, by the file's rows, because rows are what the screen showed.
async function readBack(query, orgId, { rows, idOf, matched, notMarked }) {
  const ids = rows.map((d, i) => idOf(i) || null);
  const now = new Map((await query(`SELECT id, imported_sustainer, ${MARKS.map(([, c]) => c).join(", ")} FROM donors
      WHERE org_id=? AND id = ANY(?) AND deleted_at IS NULL`, [orgId, [...new Set(ids.filter(Boolean))]])).map(r => [r.id, r]));
  const live = await chargedNow(query, orgId, rows.map((d, i) => (yes(d.importedSustainer) ? ids[i] : null)).filter(Boolean));
  const out = { donors: 0, donorsHere: 0, excluded: 0, sustainers: 0, sustainersHere: 0 }, not = new Set(notMarked.map(n => n.row));
  // a mark counts when the FILE carries it and the person has it
  rows.forEach((d, i) => {
    const p = now.get(ids[i]); if (!p) return;
    out.donors++;
    if (matched.has(p.id)) out.donorsHere++;
    const said = MARKS.filter(([k]) => yes(d[k]));
    if (said.length && said.every(([, c]) => p[c] === true) && !not.has(i)) out.excluded++;
    if (yes(d.importedSustainer)) { if (p.imported_sustainer === true) out.sustainers++; else if (live.has(p.id)) out.sustainersHere++; }
  });
  return { ...out, notMarked: notMarked.map(({ row, ...n }) => n) };
}

// Of these people, the ones already marked deceased.
async function alreadyDeceased(x, orgId, ids) {
  if (!ids.length) return new Set();
  return new Set((await x("SELECT id FROM donors WHERE org_id=? AND id = ANY(?) AND deceased = true", [orgId, ids])).map(r => r.id));
}

module.exports = { keepMarks, readBack, namesOf, alreadyDeceased };
