// server/imports/fileIds.js · IMPORT-15. WHOSE AN ID IN THE EVERYDAY READER'S FILE IS (shared/sheetRead/whoseId.js decides).
//
// Read before anybody is matched, so the people at an email (sameEmail.js) and the people by name are found with the same answer.
// An ID that is not the row's: the row goes by its email and its name, as if it had none. Nobody found: they come in as someone
// new, and she is asked, since a person or a company can also have changed its whole name.
"use strict";
const AT = require("../core/atOneEmail"), AW = require("../core/asWritten"), ME = require("./matchEvidence");

// -> { of(p): null | { is, rec, at }, idFor(externalId, p), settle(p, members, answers) }   at: which name on the row the ID goes with
async function read({ query }, { orgId, u, snap }) {
  const { whoseId } = await import("../../shared/sheetRead/whoseId.js");
  const held = new Map();
  for (const p of u.people) if (p.externalId) { const l = snap.byExternalId(p.externalId, 50); if (l.length) held.set(p, l); }
  const folded = await AT.foldedNames(query, orgId, [...new Set([...held.values()].flat().map(d => d.id))]), said = new Map();
  for (const [p, l] of held) {
    const holders = l.map(d => ({ d, names: [AW.nameOf(d), ...(folded.get(d.id) || [])], email: d.email, kin: [d.spouse_name, d.hh_name] }));
    const names = p.people.length ? p.people.map(x => x.name) : [p.name], written = p.writtenNames && p.writtenNames.length ? p.writtenNames : p.written ? [p.written] : [];
    // a couple's row: the ID goes with whichever of them it is
    const tries = names.length > 1 ? names.map((name, at) => ({ name, at })) : [...written, names[0]].map(name => ({ name, at: 0 }));
    const all = tries.map(t => ({ at: t.at, ...whoseId(holders, { name: t.name, email: p.email }) }));
    const v = all.find(x => x.is === "same") || all.find(x => x.is === "ask");
    said.set(p, v ? { is: v.is, rec: v.who.d, at: v.at } : { is: "different", rec: holders[0].d, at: 0 });
  }
  const of = p => said.get(p) || null;
  return {
    of,
    // for who is spoken for at an email: an ID that is surely theirs
    theirs: p => { const v = of(p); return v && v.is === "same" ? v.rec.id : null; },
    // Once the email and the name have been tried: a close name is the ID's person unless the row was somebody else; a name that
    // doesn't fit, found nowhere, is someone new. Both are asked about.
    settle(p, members, answers) {
      const v = of(p), x = v && members[v.at];
      if (x && x.id && x.id !== v.rec.id) p.idElsewhere = true;   // somebody here already is not taught an ID that is another's
      if (!x || v.is === "same" || x.by === "you" || x.askGroup) return;
      if (x.status === "matched" || (x.status === "ambiguous" && v.is === "different")) return;
      const q = { group: "sameId", optional: true, candidates: [{ id: v.rec.id, name: v.rec.name, email: v.rec.email || null }], suggested: v.is === "ask" ? v.rec.id : null };
      const no = ME.groupPick(q, answers);
      members[v.at] = { name: x.name, ...(v.is === "ask" && !no ? { status: "matched", id: v.rec.id, by: "the ID in your file", isClient: v.rec.is_client === true } : { status: "new", id: null, ...(no ? { by: "you" } : {}) }),
        askGroup: q.group, candidates: q.candidates, suggested: q.suggested };
    },
  };
}

// Does a row fit one record with its ID? For the people in the Trash, who are looked up one by one.
async function fits() {
  const { whoseId } = await import("../../shared/sheetRead/whoseId.js");
  return (d, names, row) => whoseId([{ names, email: d.email }], row).is !== "different";
}
module.exports = { read, fits };
