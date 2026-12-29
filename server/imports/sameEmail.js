// server/imports/sameEmail.js · FIX-152. A FILE'S PEOPLE AGAINST THE RECORDS AT THEIR EMAIL.
//
// An email used to be the whole answer: the oldest record at it took the row's gift and its marks, whatever name the row had.
// shared/sheetRead/oneEmail.js now compares the names, both as their files wrote them (asWritten.js), and this uses its answer:
//   · place: each person in the file goes on the record their name fits, two of them never on one record. A close name is asked
//     about, matched unless she says Someone new. Anybody ruled out by their name at the email can't come back in by the name alone.
//   · the old system's ID and her own answer come first, as before (routes/sheetImport.js matchPeople).
//   · heldElsewhere: a gift an earlier import put on somebody else's record at the email stays there, its row says so, and nobody is made for it.
//   · sharedLine: the line under People.
"use strict";

const AW = require("../core/asWritten"), AT = require("../core/atOneEmail"), { sumOf } = require("../../shared/numbers/sumOf"), ME = require("./matchEvidence");
const { moveAside } = require("./knownGifts");
const ONE = () => import("../../shared/sheetRead/oneEmail.js");
const lc = v => String(v || "").trim().toLowerCase();

// The names of everybody already here at the file's emails, for the reader (oneEmail.js emailsOfFile): [[email, [names, ...]], ...]
const EMAILISH = /^[^\s@]+@[^\s@]+$/, MANY = 50;
async function namesHere({ query }, { orgId, sheets }) {
  const mails = new Set();
  for (const s of sheets || []) for (const r of (s && s.grid) || []) for (const v of r || []) if (typeof v === "string" && v.includes("@")) { const e = lc(v); if (EMAILISH.test(e)) mails.add(e); }
  const rows = await AT.peopleAt(query, orgId, [...mails]), at = new Map();
  for (const d of rows) { const e = lc(d.email); if (!at.has(e)) at.set(e, []); at.get(e).push(d); }
  const folded = await AT.foldedNames(query, orgId, rows.map(d => d.id));
  // an email on more records than that is an office's, and names nobody
  return [...at].filter(([, l]) => l.length <= MANY).map(([e, l]) => [e, l.map(d => [AW.nameOf(d), ...(folded.get(d.id) || [])])]);
}
// the names a file has for one person at their email, a whole name before an initial
const namesIn = p => (p.writtenNames && p.writtenNames.length ? p.writtenNames : [p.written || { name: p.name }]);

// the matcher's reads with some records left out
function without(snap, ids) {
  const keep = l => l.filter(r => !ids.has(r.id));
  return { ...snap, byEmail: (e, n) => keep(snap.byEmail(e, n + ids.size)).slice(0, n), byExactName: (x, n) => keep(snap.byExactName(x, n + ids.size)).slice(0, n),
    byLastNames: (l, n) => keep(snap.byLastNames(l, n + ids.size)).slice(0, n), householdOf: (h, id) => keep(snap.householdOf(h, id)) };
}

// -> { of(p): null when nobody in Steward has their email, or { snap, member(name, i) } }. member is null for somebody new.
async function place({ query }, { orgId, u, snap, answers, idFor }) {
  const { placeAtEmail, whoAtEmail, asWritten } = await ONE(), picks = (answers && answers.people) || {};
  const groups = new Map(), answer = new Map();
  for (const p of u.people) if (p.email) {
    const at = snap.byEmail(p.email, 1e6);
    if (at.length) { if (!groups.has(p.email)) groups.set(p.email, { at, people: [] }); groups.get(p.email).people.push(p); }
  }
  const folded = await AT.foldedNames(query, orgId, [...groups.values()].flatMap(g => g.at.map(d => d.id)));
  for (const { at, people } of groups.values()) {
    const here = at.map(d => ({ id: d.id, d, names: [AW.nameOf(d), ...(folded.get(d.id) || [])] })), taken = new Set(), rows = [];
    for (const p of people) {
      const first = (p.people[0] || p).name, pick = picks[`${p.key}|${first}`], id = pick || idFor(p.externalId);
      if (id) taken.add(here.find(x => x.id === id));   // her answer, or the old system's ID
      else rows.push(p);
    }
    const all = new Set(at.map(d => d.id)), rest = without(snap, all), placed = placeAtEmail(rows.map(namesIn), here, taken);
    const joined = (x, by) => ({ status: "matched", id: x.id, by, isClient: x.d.is_client === true });
    people.forEach(p => answer.set(p.key, { snap: rest, nobody: false, member: () => null }));
    rows.forEach((p, i) => {
      const { is, who } = placed[i], couple = p.people.length > 1;
      answer.set(p.key, { snap: rest, nobody: is === "nobody", member(name) {
        if (!who) return null;
        // a couple's row on one record: whichever of them has a record of their own is on it, and the other goes with the first, as before
        if (couple) { const own = whoAtEmail(here, name); return { name, ...joined(own.is === "same" ? own.who : who, "email") }; }
        if (is === "same") return { name, ...joined(who, "email") };
        const [shown, asked] = asWritten([who.names[0], namesIn(p)[0]]), candidates = [{ id: who.id, name: shown, email: who.d.email || null }];
        const v = { ...joined(who, "same email, a different name in your file"), group: "sameEmail", optional: true, candidates, suggested: who.id }, said = ME.groupPick(v, answers);
        return { name, ...(said ? { status: "new", id: null, by: "you", isClient: false } : joined(who, v.by)), askGroup: v.group, candidates, suggested: who.id, asked };
      } });
    });
  }
  return { of: p => answer.get(p.key) || null };
}

// Take rows out of the plan with their reason -> whose they were. nobodyEmpty then takes out anybody left with nothing at all: a no, a death, a place on a guest list or a row
// on a sheet of people is still theirs, so they come in for that, and their gift stays where it is.
function setAside(u, gifts, pledges, reason) {
  const paid = u.gifts.filter(g => g.kind === "installment" && pledges.some(p => p.sheet === g.sheet && p.line === g.line)), c = u.counts || (u.counts = {});
  const sub = (k, n) => { if (typeof c[k] === "number") c[k] = Math.max(0, c[k] - n); };
  moveAside(u, gifts, g => ({ reason: reason(g) }));
  if (pledges.length) {
    const out = new Set([...pledges, ...paid]), L = u.rowLedger || (u.rowLedger = { setAside: [] });
    u.pledges = u.pledges.filter(p => !out.has(p)); u.gifts = u.gifts.filter(g => !out.has(g));
    sub("pledges", pledges.length); sub("pledgeCents", sumOf(pledges, "pledgeCents")); sub("pledgeOpenCents", sumOf(pledges, "openCents"));
    sub("pledgeThisYearCents", sumOf(pledges, "thisYearCents")); sub("gifts", paid.length); sub("giftCents", sumOf(paid, "cents")); sub("paidInstallmentCents", sumOf(paid, "cents"));
    c.aside = (c.aside || 0) + pledges.length;
    for (const p of pledges) { const a = { sheet: p.sheet, line: p.line, ...(p.part ? { part: p.part } : {}), who: p.who, cents: p.pledgeCents, reason: reason(p) }; u.aside.push(a); (L.setAside || (L.setAside = [])).push(a); }
  }
  return new Set([...gifts, ...pledges].map(g => g.personKey));
}
// Nobody is made to hold nothing: anybody whose rows were set aside above, once every later step has taken out what it takes out
// (knownGifts.js: a refund of a gift that is on somebody else's record).
function nobodyEmpty(u, keys, matches) {
  if (!keys || !keys.size) return;
  const c = u.counts || (u.counts = {}), sub = (k, n) => { if (typeof c[k] === "number") c[k] = Math.max(0, c[k] - n); };
  const lists = new Set((u.tables || []).filter(t => t.kind === "people").map(t => t.sheet));
  const busy = new Set([...u.gifts, ...u.pledges, ...(u.refunds || []), ...(u.softCredits || [])].flatMap(g => [g.personKey, g.donorKey, g.giverKey]));
  const gone = u.people.filter(p => keys.has(p.key) && !busy.has(p.key) && !matches.get(p.key).members.some(m => m.id) && !p.attendance && !(p.deaths || []).length
    && !Object.keys(p.comms || {}).some(k => k !== "optIn") && !p.lines.some(l => lists.has(l.slice(0, l.lastIndexOf(":")))));
  for (const p of gone) {
    sub("records", 1); sub("people", Math.max(1, p.people.length)); sub("persons", Math.max(1, p.people.length));
    for (const [role, k] of [["donor", "donors"], ["pledger", "pledgers"], ["volunteer", "volunteers"]]) if (p.roles.includes(role)) sub(k, 1);
  }
  const off = new Set(gone);
  u.people = u.people.filter(p => !off.has(p));
}

// -> the keys of the people whose rows it set aside
async function heldElsewhere({ query }, { orgId, u, idOf, matches }) {
  const { whoAtEmail, asWritten } = await ONE(), mail = new Map(u.people.filter(p => p.email).map(p => [p.key, p.email]));
  // only an email, and two people in Steward have it
  const nobodys = new Set(u.people.filter(p => matches.get(p.key).nobody).map(p => p.key)), at = matches.snap;
  const theirs = new Set(), took = l => { for (const k of l) theirs.add(k); };
  if (nobodys.size) took(setAside(u, u.gifts.filter(g => g.kind !== "installment" && nobodys.has(g.personKey)), u.pledges.filter(g => nobodys.has(g.personKey)),
    g => { const l = asWritten(at.byEmail(mail.get(g.personKey), 1e6).map(AW.nameOf)); return `only an email, and ${l.length} people in Steward share it: ${list(l)}`; }));
  const gifts = u.gifts.filter(g => g.kind === "gift" && mail.has(g.personKey)), pledges = u.pledges.filter(g => mail.has(g.personKey));
  if (!gifts.length && !pledges.length) return theirs;
  const keyOf = g => `sheet:${g.rowId}`, ids = gifts.flatMap(g => [g.externalId, g.fileGiftId]).filter(Boolean).map(String);
  const held = await AT.giftsHeld(query, orgId, gifts.map(keyOf), ids), promised = await AT.pledgesHeld(query, orgId, pledges.map(p => keyOf(p) + ":pledge"));
  const byKey = new Map([...held, ...promised].filter(h => h.k).map(h => [h.k, h])), byId = new Map(held.filter(h => h.ext).map(h => [String(h.ext), h]));
  const on = new Map();   // the row -> the record its gift is on, when that is somebody else. Its key has the row's own name and email in it, so whoever has it now, it is this row's
  const look = (g, h) => { const d = h && h.donor_id !== idOf(g.personKey) && at.byId(h.donor_id); if (d) on.set(g, d); };
  for (const g of gifts) {
    const h = byId.get(String(g.externalId)) || byId.get(String(g.fileGiftId));   // a gift ID with another amount or day is "changed since your last import" (knownGifts.js)
    look(g, g.externalId ? h && h.cents === String(g.cents) && (h.day || null) === (g.date || null) && h : byKey.get(keyOf(g)));
  }
  for (const p of pledges) look(p, byKey.get(keyOf(p) + ":pledge"));
  if (on.size) took(setAside(u, gifts.filter(g => on.has(g)), pledges.filter(p => on.has(p)), g => `already in Steward from an earlier import, on ${on.get(g).name}'s record`));
  return theirs;
}

const list = l => (l.length < 3 ? l.join(" and ") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`);
const N = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
async function sharedLine(u, matches) {
  const { asWritten } = await ONE(), by = new Map(), rows = [];
  for (const p of u.people) if (p.email) { if (!by.has(p.email)) by.set(p.email, []); by.get(p.email).push(p); }
  for (const [email, ps] of by) {
    if (ps.length > 1) {
      // one of a couple who has a row and a record of their own as well is one person
      const lone = ps.filter(p => p.people.length < 2), ids = new Set(lone.flatMap(p => matches.get(p.key).members.map(m => m.id)).filter(Boolean)), said = new Set(lone.map(p => lc(p.name)));
      const who = ps.flatMap(p => { const l = p.people.length > 1 && matches.get(p.key).members.filter(m => !ids.has(m.id) && !said.has(lc(m.name)));
        return l && l.length < p.people.length ? l.map(m => ({ n: 1, name: m.name })) : [{ n: Math.max(1, p.people.length), name: namesIn(p)[0] }]; });
      const n = who.reduce((k, x) => k + x.n, 0);
      rows.push({ email, sentence: `${list(asWritten(who.map(x => x.name)))} share an email. They stay ${N[n] || n} ${ps.some(p => p.kind === "organization") ? "records" : "people"}.` });
      continue;
    }
    const [p] = ps, here = matches.snap.byEmail(email, 50);
    if (!here.length || !matches.get(p.key).members.every(m => m.status === "new")) continue;
    const [who, ...theirs] = asWritten([namesIn(p)[0], ...here.map(AW.nameOf)]), two = p.people.length > 1;
    rows.push({ email, sentence: `${who} ${two ? "have" : "has"} the same email as ${list(theirs)}, already in Steward. ${who} ${two ? "come in as new people" : p.kind === "organization" ? "comes in as a new record" : "comes in as someone new"}.` });
  }
  return rows.length ? { count: rows.length, rows, sentence: rows.length === 1 ? rows[0].sentence : `${rows.length.toLocaleString("en-US")} emails are shared by people with different names. Each person keeps their own record and gifts.` } : null;
}

module.exports = { place, namesHere, heldElsewhere, nobodyEmpty, sharedLine, namesIn };
