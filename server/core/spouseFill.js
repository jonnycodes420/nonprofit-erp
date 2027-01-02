// server/core/spouseFill.js · FIX-316 part 2. A SPOUSE COLUMN FILLS A BLANK FOR SOMEBODY ALREADY HERE, AND NEVER REPLACES.
//
// Both ways a file comes in ask here (routes/sheetImport.js and server/imports/combined.js). What a cell means is partnerIn's alone
// (shared/partnerName.js). A name is filled only when nothing was ever saved there: NULL is "nobody ever said", and "" is somebody
// here taking the name off (PATCH /donors/:id/spouse), which a file never undoes. Somebody linked to a spouse or partner keeps the
// link as the answer, a partner with a row of their own is a person and not a typed name, and an organization has no spouse.
"use strict";

const flat = v => String(v || "").replace(/\s+/g, " ").trim().toLowerCase();
const people = n => `${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"}`;

// Whoever of `ids` is linked to a spouse or partner.
async function linkedOnes(query, orgId, ids) {
  if (!ids.length) return new Set();
  return new Set((await query(`SELECT donor_id_a AS a, donor_id_b AS b FROM donor_relationships WHERE org_id=? AND relationship_type IN ('spouse','partner')
    AND (donor_id_a = ANY(?) OR donor_id_b = ANY(?))`, [orgId, ids, ids])).flatMap(x => [x.a, x.b]));
}

// One import's count (`from`: what an earlier part of the same file said). take(said, before, linked): the name to save, or what is there already.
function counter(from) {
  const n = { added: (from && from.added) || 0, kept: (from && from.kept) || 0 };
  return {
    take(said, before, linked) {
      const was = before.spouse_name ?? null;
      if (!said || before.kind === "organisation" || flat(said) === flat(before.name)) return was;
      if (was === null && !linked) { n.added++; return said; }
      if (was && flat(was) !== flat(said)) n.kept++;
      return was;
    },
    // What the result, the saved receipt and its PDF say; null when there is nothing to say.
    said() {
      const words = [n.added ? `Added a spouse or partner's name for ${people(n.added)} already here.` : "",
        n.kept ? `${n.kept.toLocaleString("en-US")} ${n.kept === 1 ? "name in the file differs" : "names in the file differ"} from the spouse or partner already on the record, which was kept.` : ""];
      return n.added || n.kept ? { ...n, sentence: words.filter(Boolean).join(" ") } : null;
    },
  };
}

// A run that added no gift and nobody new. "Every row was already here" is said only when it is so.
function nothingNew({ aside, rows, spouses }) {
  const rest = rows > aside ? ", and the rest were already here" : "";
  if (aside) return `Nothing new was added. ${aside.toLocaleString("en-US")} ${aside === 1 ? "row was" : "rows were"} set aside${rest}.`;
  return spouses && spouses.added ? "No new people or gifts." : "Nothing new: every row in this file was already here.";
}

// The workbook and the older file screen (combined.js), inside the file's transaction, after its people are in and its Undo has
// read those already here. `rows` are the file's people with `idOf(i)`, and `made` are the rows that became new people (their name was
// saved with them). Gives back what the receipt says.
async function fillRows({ query, run }, { orgId, importId, rows, idOf, matched, who, today, newId, fileName, from }) {
  const { partnerIn } = await import("../../shared/partnerName.js");
  const named = new Set(rows.filter(Boolean).map(d => flat(d.name))), count = counter(from), done = new Set();
  const asked = rows.map((d, i) => ({ d, id: d && d.spouse ? idOf(i) : null })).filter(x => x.id);
  const ids = [...new Set(asked.map(x => x.id))], here = ids.filter(id => matched.has(id)), linked = await linkedOnes(query, orgId, here);
  const was = new Map((here.length ? await query("SELECT id, name, kind, spouse_name FROM donors WHERE org_id=? AND id = ANY(?)", [orgId, here]) : []).map(r => [r.id, r]));
  for (const { d, id } of asked) {
    const said = partnerIn(d.spouse, d.name);
    if (!said || done.has(id)) continue;
    done.add(id);
    if (said.note) {   // somebody who has died is never greeted: the file's words go on the timeline
      await run(`INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name,import_id,metadata) VALUES (?,?,?,?,?,?,?,?,?,?::jsonb)`,
        [newId("int"), orgId, id, "note", `From your import of ${fileName || "your file"}: Spouse or partner: ${said.note}`, today, who.id, who.name, importId, JSON.stringify({ source: "donor-import", kind: "spouse-note", text: said.note })]);
      continue;
    }
    const before = was.get(id);
    if (!before || named.has(flat(said.name))) continue;
    const now = count.take(said.name, before, linked.has(id));
    if (now !== (before.spouse_name ?? null)) await run("UPDATE donors SET spouse_name=?, updated_at=NOW() WHERE id=? AND org_id=?", [now, id, orgId]);
  }
  return count.said();
}

module.exports = { linkedOnes, counter, nothingNew, fillRows };
