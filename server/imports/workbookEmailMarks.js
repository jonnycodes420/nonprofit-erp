// server/imports/workbookEmailMarks.js · FIX-194 item 4. A WORKBOOK'S ROW WITH ONLY AN EMAIL AND A "DO NOT".
//
// The row makes nobody (shared/importShape/workbookPeople.js). What it says goes on everybody the email belongs to, by the
// unsubscribe link's rule (server/core/whoseAddress.js), and an email nobody has is kept for whoever is added with it later
// (server/core/keptAddresses.js). Both are FIX-189's; only the workbook's shape is here. Undo needs nothing of its own: a mark is
// one more thing this import changed on a person, and what was kept is forgotten with the import.
//
//   · here: the preview. Whose each email is, so what she reads is what is written.
//   · write: in the import's own transaction, so a file is never in without its marks.
//   · readBack: how many of the file's emails got what the file said, counted from what was saved.
//
// A client is left alone, as FIX-189 leaves them: not marked, not named, and nothing kept about the email.
"use strict";
const { whose } = require("../core/whoseAddress");
const KEPT = require("../core/keptAddresses");
const COL = { doNotContact: "do_not_contact", doNotSolicit: "do_not_solicit", doNotMail: "do_not_mail", doNotEmail: "do_not_email" };

// The file's own list, one line an email: [{ email, marks: [...] }]
async function listOf(body) {
  const { emailIdentity } = await import("../../shared/importShape.js"), at = new Map();
  for (const r of Array.isArray(body) ? body : []) {
    const email = emailIdentity(r && r.email), marks = (Array.isArray(r && r.marks) ? r.marks : []).filter(k => COL[k]);
    if (email && marks.length) at.set(email, new Set([...(at.get(email) || []), ...marks]));
  }
  return [...at].map(([email, marks]) => ({ email, marks: [...marks] }));
}

// -> each of them with `people`, the records to mark (the Trash too); `live`, the ones on file; `client`, somebody it leaves alone;
//    and `keep`, nobody on file has it as their own email
async function place(q, orgId, body) {
  const list = await listOf(body); if (!list.length) return [];
  const privacy = await require("../shared/clientSafe").privacyFor(orgId), owners = await whose(q, orgId, list.map(a => a.email));
  const rec = new Map((await KEPT.peopleAt(q, orgId, [...new Set([...owners.values()].flat())])).map(r => [r.id, r]));
  return list.map(a => {
    const all = (owners.get(a.email) || []).map(id => rec.get(id)).filter(Boolean), people = all.filter(r => !(privacy.on && (r.is_client === true || privacy.clientIds.has(r.id))));
    const client = people.length < all.length || (privacy.on && privacy.clientEmails.has(a.email)), live = people.filter(r => r.live);
    return { ...a, people, live, client, keep: !client && !live.some(r => r.e === a.email) };
  });
}

// `known`: the records the file's own people with that email are, so nobody is named twice. Map email -> Set of ids
async function here(q, orgId, body, known) {
  return Object.fromEntries((await place(q, orgId, body)).map(a => {
    const on = known.get(a.email) || new Set(), names = a.live.filter(r => !on.has(r.id)).map(r => r.name);
    return [a.email, { names, client: a.client && !a.live.length, kept: a.keep && !a.live.length }];
  }));
}

// `x` runs on the import's transaction. -> the people it marked
async function write(x, { orgId, importId, body, fileName, who }) {
  const list = await place(x, orgId, body); if (!list.length) return [];
  const PEOPLE = require("../core/importPeople"), rows = list.flatMap(a => a.people.map(p => ({ id: p.id, d: Object.fromEntries(a.marks.map(k => [k, true])) }))), ids = [...new Set(rows.map(r => r.id))];
  await PEOPLE.snapshot(x, orgId, importId, ids);
  await require("../core/importSaved").keepMarks(x, orgId, { rows: rows.map(r => r.d), idOf: i => rows[i].id, matched: new Set(ids), names: {} });
  await PEOPLE.said(x, orgId, importId, rows.map(r => ({ id: r.id, flags: PEOPLE.flagsHeld(r.d) })));
  await KEPT.keepAddresses({ run: x }, { orgId, importId, fileName, who, list: list.map(a => ({ email: a.email, keep: a.keep, comms: Object.fromEntries(a.marks.map(k => [k, true])) })) });
  return ids;
}

// -> { emailMarks: the file's rows whose email got every mark it asked for, emailMarksClients: those left alone as a client's }
async function readBack(q, { orgId, importId, body }) {
  const list = await place(q, orgId, body); if (!list.length) return {};
  const now = new Map((await KEPT.marksHeld(q, orgId, [...new Set(list.flatMap(a => a.people.map(p => p.id)))])).map(r => [r.id, r]));
  const kept = new Map((await KEPT.keptBy(q, orgId, importId)).map(r => [r.email, r]));
  const all = (r, a) => !!r && a.marks.every(k => r[COL[k]] === true);
  const good = new Map(list.map(a => [a.email, a.people.every(p => all(now.get(p.id), a)) && (!a.keep || all(kept.get(a.email), a))]));
  const alone = new Set(list.filter(a => a.client && !a.people.length).map(a => a.email)), { emailIdentity } = await import("../../shared/importShape.js");
  const lines = body.map(r => emailIdentity(r && r.email));
  return { emailMarks: lines.filter(e => good.get(e) && !alone.has(e)).length, emailMarksClients: lines.filter(e => alone.has(e)).length };
}

module.exports = { here, write, readBack };
