// server/imports/personMarks.js · HONOR-1, FIX-144. WHAT A FILE SAYS ABOUT A PERSON, ONCE STEWARD KNOWS WHO THEY ARE.
//
// routes/sheetImport.js calls both. The preview and the import build one plan, so what she reads is what is written.
//   · placeDeaths: the reader asked "N people are marked deceased" before anybody was matched. A husband's row can match his wife by
//     their shared email, so here each row's own name is compared with the record it matched, and the question, the button's number
//     and the "marked Deceased" line are worked out again (shared/sheetRead/deaths.js decides; nothing here does).
//   · heldLines: a row that says somebody died but names two people, or somebody other than the person it matched, marks nobody, and
//     neither does a note that may be about somebody else ("Husband passed away"). It is
//     never dropped in silence: the person's timeline says to check it. The line carries the import, so Undo takes it back.
//   · deathsHeld: the same rows, said before the import too: a box under the question, "3 rows mention a death, and nobody is marked for them."
"use strict";

const { namesOf, alreadyDeceased } = require("../core/importSaved");
const FLAG_COLUMNS = [["deceased", "deceased"], ["doNotContact", "do_not_contact"], ["doNotSolicit", "do_not_solicit"], ["doNotMail", "do_not_mail"], ["doNotCall", "do_not_call"], ["doNotEmail", "do_not_email"], ["optOut", "do_not_email"]];
const COMM_WORDS = { optOut: "Opted out of email", doNotContact: "Do not contact", doNotSolicit: "Do not ask for money", doNotMail: "Do not mail", doNotCall: "Do not call",
                     doNotEmail: "Do not email", deceased: "Marked deceased" };
const QUESTION = "personFlag:deceased";

// put `item` where the old one was, or before the first one `before` matches, or last; no item takes the old one out
function swap(list, isOld, item, before) {
  const at = list.findIndex(isOld);
  if (at >= 0) { list.splice(at, 1, ...(item ? [item] : [])); return; }
  if (!item) return;
  const next = list.findIndex(before);
  list.splice(next < 0 ? list.length : next, 0, item);
}

async function placeDeaths({ query }, { orgId, u, matches, answers, fileName }) {
  const said = u.people.filter(p => (p.deaths || []).length);
  const idOf = p => { const m = matches.get(p.key); return m && m.members.length === 1 ? m.members[0].id || null : null; };
  const here = await namesOf(query, orgId, said.map(idOf).filter(Boolean));
  // FIX-152: the old system's ID, or her own answer, says who it is, so a title nobody kept doesn't matter
  const sure = p => ["you", "the ID in your file"].includes(matches.get(p.key).members[0].by), recordOf = p => { const d = here.get(idOf(p)); return d ? (sure(p) ? { ...d, titleUnknown: false } : d) : null; };
  const { personFlagQuestions } = await import("../../shared/importPersonFlags.js");
  const { choiceLines } = await import("../../shared/sheetReadLines.js");
  const [question] = personFlagQuestions(u.people, answers, String(fileName || "").trim() || "your file", { only: "deceased", here: recordOf });
  swap(u.questions, q => q.id === QUESTION, question, q => q.kind === "personFlag");
  if (u.counts) u.counts.deceased = u.people.filter(p => p.comms.deceased).length;
  u.deathsHeld = await deathsHeld({ query }, { orgId, u, matches });
  if (u.commsLines) swap(u.commsLines, l => l.kind === "deceased", choiceLines(u.people).commsLines.find(l => l.kind === "deceased"), l => l.kind === "optIn");
}

// Somebody already marked, in Steward or by another row of this file, isn't in it: the same rule as heldLines, so the box and the timeline agree.
async function deathsHeld({ query }, { orgId, u, matches }) {
  const held = u.people.filter(p => (p.deathHeld || []).length), idsOf = p => ((matches.get(p.key) || {}).members || []).map(m => m.id).filter(Boolean);
  if (!held.length) return null;
  const ids = [...new Set(held.flatMap(idsOf))];
  const dead = await alreadyDeceased(query, orgId, ids);
  const rows = new Map();
  for (const p of held) for (const h of p.deathHeld) {
    if (h.why !== "other" && (p.comms.deceased || idsOf(p).some(id => dead.has(id)))) continue;
    const key = `${h.sheet || ""}|${h.line}`, words = h.why === "unsure" ? h.value : `${h.header}: ${h.value}`;
    const r = rows.get(key) || { sheet: h.sheet, line: h.line, name: h.name || h.here || "no name", words: [], why: null };
    if (!r.words.includes(words)) r.words.push(words);
    if (h.why !== "unsure") r.why = h.why === "couple" ? "Two people share this row." : h.why === "family" ? "This row names a family." : `This row matched ${h.here || "somebody with no name"}.`;
    rows.set(key, r);
  }
  const n = rows.size;
  if (!n) return null;
  const list = [...rows.values()].sort((a, b) => String(a.sheet || "").localeCompare(String(b.sheet || "")) || Number(a.line) - Number(b.line));
  return { count: n, rows: list.slice(0, 50),
    text: n === 1 ? "1 row mentions a death, and nobody is marked for it." : `${n.toLocaleString("en-US")} rows mention a death, and nobody is marked for them.`,
    hint: "Steward can't be sure the donor died: the note may be about somebody else, two people share the row, or it matched a different name. If one of them did, open their record after the import and mark them deceased." };
}

// -> [{ id, note, metadata }] for the people this row was read into. `already`: "id|flag" on before this file.
function heldLines(p, { ids, fileName, already }) {
  const out = [], seen = new Set(), isDead = id => !!p.comms.deceased || already.has(`${id}|deceased`);
  for (const h of p.deathHeld || []) {
    if (h.why !== "other" && ids.some(isDead)) continue;   // one of the two is already marked: the file repeats what is known
    const words = `${h.header}: ${h.value}`, key = `${h.name.toLowerCase()}|${words}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const id of new Set(ids)) {   // both names on a row can match one record
      const reason = h.why === "couple" ? "Two people share that row" : h.why === "family" ? "That row names a family" : h.why === "unsure" ? "Steward couldn't be sure the note is about them" : `That row matched ${h.here}`;
      out.push({ id, note: `Check this record. From your import of ${fileName}, row ${h.line}: ${h.name || "no name"}, "${words}". ${reason}, so ${isDead(id) ? "that row marked nobody deceased" : "nobody was marked deceased"}.`,
        metadata: JSON.stringify({ source: "sheet-import", kind: "check-deceased", why: h.why, name: h.name, header: h.header, value: h.value, sheet: h.sheet, line: h.line }) });
    }
  }
  return out;
}

module.exports = { FLAG_COLUMNS, COMM_WORDS, placeDeaths, heldLines };
