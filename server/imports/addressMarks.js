// server/imports/addressMarks.js · FIX-189. WHOSE IS AN ADDRESS THAT A FILE SAYS "DO NOT" ABOUT?
//
// A row with only an email names nobody (shared/sheetRead/addressMarks.js). Everybody it belongs to is marked, by the unsubscribe
// link's own rule (server/core/whoseAddress.js). An address nobody on file has is kept (kept_address_marks), never made a person:
// the database puts the marks on whoever is added with it later (server/db/changes/2027-01-02-fix189.js), whatever door they come by.
//
// placeAddresses: the preview and the import both ask it, after matching, so what she reads is what is written. What is kept is
// server/core/keptAddresses.js's.
//
// A client is left as a row with a name leaves them: not marked, not named, and nothing kept. Somebody else who shares the address
// with them is still marked, and the client is not mentioned.
"use strict";
const { whose } = require("../core/whoseAddress");
const { peopleAt } = require("../core/keptAddresses");
const CLIENT = "marked as a client, so Steward keeps nothing about them";
const n = (k, one, many) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;

async function placeAddresses({ query }, { orgId, u, matches, privacy }) {
  const all = u.addressMarks || []; if (!all.length) return;
  const { namesShort } = await import("../../shared/sheetRead/addressMarks.js"), { choiceLines } = await import("../../shared/sheetReadLines.js"), { personFlagText } = await import("../../shared/importPersonFlags.js");
  const owners = await whose(query, orgId, all.map(a => a.email)), ids = [...new Set([...owners.values()].flat())];
  const rec = new Map((await peopleAt(query, orgId, ids)).map(r => [r.id, r]));
  const client = r => privacy.on && (r.is_client === true || privacy.clientIds.has(r.id)), asides = new Map(u.aside.filter(r => r.address).map(r => [r, r.address]));
  const people = new Map(u.people.map(p => [p.key, p])), out = [], gone = [];
  for (const a of all) {
    const inFile = a.inFile.map(k => people.get(k)).filter(Boolean);
    // money under the email, added as somebody new: what the address says is said on them
    const made = u.people.find(p => p.emailNamed && !p.theirs && p.email === a.email);
    if (made) { Object.assign(made.comms, a.comms); continue; }
    const on = new Set(inFile.flatMap(p => matches.get(p.key).members.map(m => m.id).filter(Boolean)));
    const here = (owners.get(a.email) || []).map(id => rec.get(id)).filter(r => r && !on.has(r.id)), them = here.filter(r => !client(r)), live = them.filter(r => r.live);
    const hidden = here.length > them.length || (privacy.on && privacy.clientEmails.has(a.email));
    a.ids = them.map(r => r.id); a.liveIds = live.map(r => r.id); a.here = live.map(r => r.name); a.also = inFile.length > 0; a.inFile = inFile.map(p => p.key);
    if (!a.also && !them.length && hidden) { gone.push(a); continue; }
    a.keep = !a.also && !hidden && !live.some(r => r.e === a.email);   // nobody on file has it as their own email
    if (a.also && !a.ids.length) continue;
    out.push(a);
    if (live.length) for (const q of u.questions) if (q.kind === "personFlag") for (const r of q.rows || [])
      if (r.address === a.email || inFile.some(p => p.key === r.key)) r.name = `${r.name} (${a.also ? "and " : ""}${namesShort(a.here)}${a.also ? ", in Steward" : ""})`;
  }
  // as a client's own row: out of the plan, and out of what she is asked
  if (gone.length) {
    const off = new Set(gone.map(a => a.email));
    for (const [r, e] of asides) if (off.has(e)) { if (r.marked && r.cents == null && u.counts.markedAside) u.counts.markedAside--; r.marked = false; r.reason = CLIENT; }
    for (const q of [...u.questions]) if (q.kind === "personFlag") {
      const less = gone.filter(a => a.says.includes(q.flag)).length; if (!less) continue;
      q.count -= less; q.rows = (q.rows || []).filter(r => !off.has(r.address)); q.text = personFlagText(q.flag, q.count, q.onlyEmails);
      if (q.count <= 0) u.questions.splice(u.questions.indexOf(q), 1);
    }
    for (const a of gone) for (const k of Object.keys(a.comms)) if (u.counts[k + "s"] != null && k === "optOut") u.counts.optOuts--; else if (u.counts[k]) u.counts[k]--;
    u.commsLines = choiceLines([...u.people, ...out.filter(a => !a.also)]).commsLines;
  }
  u.addressMarks = out;
  const list = out.filter(a => !a.also), kept = list.filter(a => a.keep && !a.here.length);
  if (kept.length) u.keptAddresses = { count: kept.length, rows: kept.slice(0, 50).map(a => ({ sheet: a.firstSheet, line: a.firstLine, email: a.email })),
    text: `${kept.length === list.length ? (list.length === 1 ? "This email isn't" : "None of these emails is") : kept.length === 1 ? "1 of these emails isn't" : `${kept.length.toLocaleString("en-US")} of these emails aren't`} anybody in Steward yet.`,
    hint: `Steward remembers ${kept.length === 1 ? "it" : "them"}. If somebody with ${kept.length === 1 ? "that email" : "one of them"} is added later, they start with the same mark. Nobody is added now.` };
}

const doneSentence = list => {
  const people = new Set(list.flatMap(a => a.liveIds)).size, kept = list.filter(a => a.keep && !a.here.length).length;
  return [people ? `Marked ${n(people, "person", "people")} already in Steward.` : "", kept ? `Remembered ${n(kept, "email", "emails")} for later.` : ""].filter(Boolean).join(" ");
};
module.exports = { placeAddresses, doneSentence };
