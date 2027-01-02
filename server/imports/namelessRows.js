// server/imports/namelessRows.js · FIX-212. A GIFT IN A FILE WITH AN EMAIL AND NO NAME.
//
// These rows used to be set aside, though the person was often on file. The reader (shared/sheetRead/onlyEmail.js) now hands every one
// on with `onlyEmail`, and this says whose it is, in this order:
//   1. its payment is already in Steward: it is on that gift's donor, and nothing is asked;
//   2. one person in the file has the email, or the same Stripe customer number (the reader puts it on them);
//   3. one person in Steward has it, as their first or second address, by the one rule for whose an address is (whoseAddress.js);
//   4. two or more people have it, the file's and Steward's counted together: set aside, both named;
//   5. it is somebody's in the Trash, or a client's: as every other row of theirs;
//   6. nobody has it: she says whether to add them under the email, marked "needs name", or leave the gift out.
// Steward never makes up a name, and such a row changes nothing on anybody's record.
"use strict";
const SE = require("./sameEmail"), AT = require("../core/atOneEmail"), WHO = require("../core/emailNamed"), { namesOf } = require("../core/orgRow");
const { onDay } = require("./knownGifts");
const { formatCents: usd } = require("../money/cents"), { formatCivil } = require("../../shared/numbers/orgTime");
const civil = d => (d ? formatCivil(String(d).slice(0, 10)) : null);
const lc = v => String(v || "").trim().toLowerCase();
const list = l => (l.length < 3 ? l.join(" and ") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`);
const n = (k, one, many = one + "s") => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;
const SHOW = 50, NEEDS_NAME = "needs-name";
const centsOf = g => (g.kind === "pledge" ? g.pledgeCents : g.cents);
const things = l => { const p = l.filter(g => g.kind === "pledge").length; return !p ? "gift" : p === l.length ? "pledge" : "gifts and pledges"; };
const many = l => (things(l).includes(" ") ? things(l) : things(l) + (l.length === 1 ? "" : "s"));

// The gifts and pledges Steward already has for these rows -> Map(row -> { id, name, is_client })
async function alreadyOn(query, orgId, rows) {
  const out = new Map(), gifts = rows.filter(g => g.kind !== "pledge"), pledges = rows.filter(g => g.kind === "pledge");
  const ids = [...new Set(gifts.flatMap(g => [g.externalId, g.fileGiftId]).filter(Boolean).map(String))], pays = [...new Set(gifts.map(g => g.paymentId).filter(Boolean))], keys = gifts.map(g => `sheet:${g.rowId}`);
  const held = gifts.length ? await require("../core/savedGiftFacts").underRows(query, orgId, { keys, ids, pays }) : [];
  const byKey = new Map(), byId = new Map(), byPay = new Map();
  for (const h of held) { if (h.k) byKey.set(h.k, h); if (h.stripe_payment_id) byPay.set(String(h.stripe_payment_id), h); for (const x of [...(h.also_external_ids || []), h.external_id]) if (x) byId.set(String(x), h); }
  for (const g of gifts) {
    // the ID as the file wrote it is this gift only when it is long enough to be nobody else's, or everything about the gift agrees (knownGifts.js)
    const raw = g.fileGiftId && byId.get(String(g.fileGiftId)), h = g.externalId ? byId.get(String(g.externalId)) || (raw && (String(g.fileGiftId).length >= 12 || (raw.cents === String(g.cents) && onDay(g, raw.day))) ? raw : null) || byPay.get(String(g.paymentId)) : byPay.get(String(g.paymentId)) || byKey.get(`sheet:${g.rowId}`);
    if (h) out.set(g, h);
  }
  if (pledges.length) {
    const p = new Map((await AT.pledgesHeld(query, orgId, pledges.map(g => `sheet:${g.rowId}:pledge`))).map(h => [h.k, h.donor_id]));
    const who = new Map((await WHO.living(query, orgId, [...new Set(p.values())])).map(d => [d.id, d]));
    for (const g of pledges) { const d = who.get(p.get(`sheet:${g.rowId}:pledge`)); if (d) out.set(g, d); }
  }
  return out;
}
// Map address -> the people on file who have it now. An address somebody had before is theirs to be asked about, never for money.
async function peopleAt(query, orgId, emails) {
  const whose = await require("../core/whoseAddress").whose(query, orgId, emails), ids = [...new Set([...whose.values()].flat())];
  const who = new Map((await WHO.living(query, orgId, ids)).map(d => [d.id, d]));
  return new Map([...whose].map(([e, l]) => [e, l.map(id => who.get(id)).filter(d => d && (d.e1 === e || d.e2 === e))]));
}

// FIX-269: an ID that came with an email and no name, lent to the person who has the email. Somebody else's in Steward, it is never theirs.
function keepLent(people, idFor, snap) {
  for (const p of people) if (p.lentIds) {
    const not = new Set(p.lentIds.filter(x => { const d = idFor(x), r = d && snap.byId(d); return r && lc(r.email) !== lc(p.email); }).map(lc));
    if (!not.size) continue;
    const ids = [p.externalId, ...(p.otherIds || [])].filter(x => x && !not.has(lc(x)));
    p.externalId = ids[0] || null; p.otherIds = ids.length > 1 ? ids.slice(1) : null;
  }
}
// Map old ID -> the living people in Steward who have it
async function idsHere(query, orgId, rows) {
  const ids = [...new Set(rows.map(g => lc(g.oldId)).filter(Boolean))];
  if (!ids.length) return new Map();
  const had = await WHO.byFileIds(query, orgId, ids);
  const who = new Map((await WHO.living(query, orgId, [...new Set(had.map(r => r.id))])).map(d => [d.id, d]));
  const out = new Map();
  for (const r of had) if (who.has(r.id)) (out.get(r.v) || out.set(r.v, []).get(r.v)).push(who.get(r.id));
  return out;
}
// Whose ID it is. Two people can have one: then it is the one with the row's email, and when that isn't one person the ID says nothing.
function byId(held, g) {
  const all = [...new Set(held.get(lc(g.oldId)) || [])], e = lc(g.onlyEmail), at = all.length > 1 ? all.filter(d => d.e1 === e || d.e2 === e) : all;
  return at.length === 1 ? at[0] : null;
}

async function place(query, { orgId, u, matches, answers = {}, privacy = { on: false } }) {
  const rows = [...u.gifts.filter(g => g.kind !== "installment"), ...u.pledges].filter(g => g.onlyEmail);
  if (!rows.length) return;
  const people = new Map(u.people.map(p => [p.key, p])), held = await alreadyOn(query, orgId, rows), here = await peopleAt(query, orgId, [...new Set(rows.map(g => lc(g.onlyEmail)))]);
  const byOldId = await idsHere(query, orgId, rows);
  const on = new Map(), to = new Map(), shared = new Map(), nobody = [];   // on: donor -> the person of the file who is them
  for (const p of u.people) if (!p.emailNamed) for (const m of matches.get(p.key).members) if (m.id && !on.has(m.id)) on.set(m.id, p.key);
  const client = d => !!(privacy.on && (d.is_client || (privacy.clientIds && privacy.clientIds.has(d.id))));
  const theirs = (g, d, by) => {
    if (!on.has(d.id)) {
      const p = people.get(g.personKey), mine = p.emailNamed && !p.theirs, q = mine ? p : { ...p, key: `on:${d.id}`, name: g.onlyEmail, emailNamed: true, people: [{ name: "" }], comms: {}, kept: {}, tags: [], personNotes: [], deaths: [], household: null, spouseName: null, externalId: null, otherIds: null, lines: [], roles: [], personTypes: ["donor"] };
      q.theirs = true;
      if (!mine) { u.people.push(q); people.set(q.key, q); count(u, q, 1); }
      matches.set(q.key, { members: [{ name: q.name, status: "matched", id: d.id, by, isClient: d.is_client === true }], client: client(d) });
      on.set(d.id, q.key);
    }
    if (on.get(d.id) !== g.personKey) to.set(g, on.get(d.id));
  };
  for (const g of rows) {
    if (held.has(g)) { theirs(g, held.get(g), "a payment already here"); continue; }
    const whose = g.oldId && byId(byOldId, g);
    if (whose) { theirs(g, whose, "the ID in your file"); continue; }   // the ID before the email, as a row with a name is read
    const p = people.get(g.personKey), m = matches.get(p.key), at = here.get(lc(g.onlyEmail)) || [];
    if (p.emailNamed && p.theirs) { if (at.length === 1) theirs(g, at[0], "same email"); else (at.length ? shared.set(g, { file: p.sharedBy || [], at }) : nobody.push(g)); continue; }
    if (m.client || m.members.some(x => x.status === "ambiguous" || x.status === "deleted")) continue;
    if (!p.emailNamed) {
      const ids = new Set(m.members.map(x => x.id)), others = at.filter(d => !ids.has(d.id));
      if (others.length && lc(p.email) === lc(g.onlyEmail)) shared.set(g, { file: [p.name], at: others });
      continue;
    }
    if (p.sharedBy) { const said = new Set(p.sharedBy.map(lc)); shared.set(g, { file: p.sharedBy, at: at.filter(d => !said.has(lc(d.name))) }); continue; }
    if (m.members[0].id && !at.length) continue;   // by the customer number, or back from the Trash after an Undo
    if (at.length > 1) shared.set(g, { file: [], at }); else if (at.length) theirs(g, at[0], "same email"); else nobody.push(g);
  }
  move(u, to, people);
  const aside = l => SE.setAside(u, l.filter(g => g.kind !== "pledge"), l.filter(g => g.kind === "pledge"), l.why);
  // a client is never named, so neither is whoever shares the email with them
  if (shared.size) aside(Object.assign([...shared.keys()], { why: g => {
    const { file, at } = shared.get(g), names = [...file, ...at.map(d => d.name)];
    return at.some(client) ? "marked as a client, so Steward keeps nothing about them" : `only an email, and ${names.length} people ${!at.length ? "in this file " : !file.length ? "in Steward " : ""}share it: ${list(names)}`;
  } }));
  if (nobody.length) {
    const a = answers.emailGifts === "email" || answers.emailGifts === "aside" ? answers.emailGifts : null, keys = new Set(nobody.map(g => lc(g.onlyEmail))), one = keys.size === 1, single = nobody.length === 1, what = many(nobody);
    u.questions.push({ id: "emailGifts", kind: "emailGifts", optional: !!a, answer: a, chosen: !!a, count: nobody.length, people: keys.size, rows: nobody.slice(0, SHOW).map(rowOf), more: Math.max(0, nobody.length - SHOW),
      text: `${nobody.length.toLocaleString("en-US")} ${what}, ${usd(nobody.reduce((c, g) => c + centsOf(g), 0))}, ${single ? "has" : "have"} an email and no name, and nobody in Steward has ${one ? "that email" : "those emails"}. Add ${one ? "this person under the email" : `these ${keys.size.toLocaleString("en-US")} people under their emails`}, or leave the ${what} out?`,
      hint: one ? `Added under the email, they are marked "needs name", and the name fills in when a later file has it. Left out, the ${what} ${single ? "is" : "are"} listed on the receipt and nothing is saved.`
        : `Added under the email, each is marked "needs name", and the name fills in when a later file has it. Left out, the ${what} are listed on the receipt and nothing is saved.`,
      options: [{ key: "email", label: one ? "Add under the email" : "Add under their emails" }, { key: "aside", label: `Leave the ${what} out` }] });
    if (a === "email") for (const g of nobody) { const p = people.get(g.personKey); p.tags = [...new Set([...(p.tags || []), NEEDS_NAME])]; }
    if (a === "aside") aside(Object.assign(nobody, { why: g => `an email and no name (${g.onlyEmail}), left out as you chose` }));
  }
  // somebody made only for rows that are elsewhere now is nobody
  const busy = new Set([...u.gifts, ...u.pledges, ...(u.softCredits || [])].map(g => g.personKey)), gone = u.people.filter(p => p.emailNamed && !busy.has(p.key) && rows.some(g => lc(g.onlyEmail) === p.email));
  if (gone.length) { const off = new Set(gone); for (const p of gone) count(u, p, -1); u.people = u.people.filter(p => !off.has(p)); u.flags = (u.flags || []).filter(f => !gone.some(p => p.key === f.personKey)); }
}

function count(u, p, by) {
  const c = u.counts || {}, add = k => { if (typeof c[k] === "number") c[k] = Math.max(0, c[k] + by); };
  for (const k of ["records", "people", "persons"]) add(k);
  for (const [role, k] of [["donor", "donors"], ["pledger", "pledgers"], ["volunteer", "volunteers"]]) if ((p.roles || []).includes(role)) add(k);
}
// Rows onto somebody else, with what rides on them
function move(u, to, people) {
  if (!to.size) return;
  const byRow = new Map([...to].map(([g, key]) => [g.rowId, key]));
  for (const l of [u.gifts, u.pledges]) for (const g of l) if (byRow.has(g.rowId)) {
    const key = byRow.get(g.rowId), p = people.get(key), role = g.kind === "pledge" ? "pledger" : "donor";
    g.personKey = key; if (!p.roles.includes(role)) { p.roles.push(role); if (typeof (u.counts || {})[role + "s"] === "number") u.counts[role + "s"]++; } if (p.emailNamed && !p.lines.includes(`${g.sheet}:${g.line}`)) p.lines.push(`${g.sheet}:${g.line}`);
  }
  for (const r of u.refunds || []) if (byRow.has(r.refundOf)) r.personKey = byRow.get(r.refundOf);
  u.softCredits = (u.softCredits || []).filter(c => byRow.get(c.giftRowId) !== c.personKey || !byRow.has(c.giftRowId));   // nobody is credited for their own gift
}
const rowOf = g => ({ sheet: g.sheet, line: g.line, email: g.onlyEmail, ...(g.said ? { said: g.said } : {}), cents: centsOf(g), date: g.date ? String(g.date).slice(0, 10) : null, day: civil(g.date) });

// Once what Steward already has is known: the line that says whose these rows are, on the page and on the receipt.
async function sayWhere(query, { orgId, u, matches }) {
  const people = new Map(u.people.map(p => [p.key, p])), rows = [...u.gifts.filter(g => g.kind !== "installment"), ...u.pledges].filter(g => g.onlyEmail && !g.alreadyHere && people.has(g.personKey) && (matches.get(g.personKey).members[0].id || !people.get(g.personKey).emailNamed));
  u.emailRows = null;
  if (!rows.length) return;
  const idOf = g => (matches.get(g.personKey).members.find(m => m.id) || {}).id || null, ids = [...new Set(rows.map(idOf).filter(Boolean))];
  const name = await namesOf(query, orgId, ids), at = new Map((await WHO.living(query, orgId, ids)).map(d => [d.id, d]));
  // where each was found: the person in Steward has the email; the file's own row does; or only the Stripe customer number is theirs
  const foundBy = g => { const d = at.get(idOf(g)), e = lc(g.onlyEmail); return d && (d.e1 === e || d.e2 === e) ? "Steward" : g.byNumber || people.get(g.personKey).emailNamed ? "number" : "file"; };
  const say = (l, by) => { if (!l.length) return ""; const k = new Set(l.map(g => idOf(g) || g.personKey)).size, w = many(l), mails = new Set(l.map(g => lc(g.onlyEmail))).size;
    const has = by === "number" ? l.every(g => /^cus_/i.test(g.oldId || "cus_")) ? `the same Stripe customer ${k === 1 ? "number" : "numbers"}` : `the same ${k === 1 ? "ID" : "IDs"}` : mails === 1 ? "that email" : "those emails", inSteward = l.filter(idOf).length, where = by === "Steward" || inSteward === l.length ? " in Steward" : inSteward ? "" : " in this file";
    return `${l.length.toLocaleString("en-US")} ${w}, ${usd(l.reduce((c, g) => c + centsOf(g), 0))}, had an email and no name. ${n(k, "person", "people")}${where} ${k === 1 ? "has" : "have"} ${has}, so the ${w} ${l.length === 1 ? "goes" : "go"} to them.`; };
  u.emailRows = { count: rows.length, cents: rows.reduce((c, g) => c + centsOf(g), 0), sentence: ["Steward", "file", "number"].map(by => say(rows.filter(g => foundBy(g) === by), by)).filter(Boolean).join(" "),
    rows: rows.slice(0, SHOW).map(g => ({ ...rowOf(g), donorId: idOf(g), who: name.get(idOf(g)) || people.get(g.personKey).name })), more: Math.max(0, rows.length - SHOW) };
}

// A later file with a name fills it in, on a record this import page made under its email and nobody has named since. filled: what an
// Undo of that file puts back (summary_json.namesFilled).
async function fillName({ query, run }, orgId, p, donor, first, filled) {
  const to = nameFor(p, donor, first);
  if (!to) return;
  const written = await WHO.nameThem({ query, run }, orgId, donor.id, { from: donor.name, name: to, kind: p.kind === "organization" ? "organisation" : donor.kind, without: NEEDS_NAME });
  if (written) filled.push({ donorId: donor.id, from: donor.name, to, kind: donor.kind });
}
async function takeNamesBack(query, orgId, filled) {
  for (const x of filled || []) await WHO.unnameThem(query, orgId, x.donorId, { now: x.to, name: x.from, kind: x.kind, tag: NEEDS_NAME });
}
// Who these people are now that a later file names them -> the name to write, or null. A name a person typed is never replaced.
const nameFor = (p, donor, first) => (first && !p.emailNamed && p.name && !p.name.includes("@") && String(donor.name || "").includes("@") && lc(donor.name) === lc(donor.email) && WHO.tagsOf(donor).includes(NEEDS_NAME) ? (p.people.length > 1 ? p.people[0].name : p.name) : null);

module.exports = { keepLent, place, sayWhere, fillName, takeNamesBack };
