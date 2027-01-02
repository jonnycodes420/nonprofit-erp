// server/imports/existingPeople.js · moved from server/imports/combined.js by IMPORT-15.
"use strict";
// IMPORT-8 · THE PEOPLE ALREADY IN THE ORG, read once for the write and for
// the workbook screen's preview ("1,481 already in Steward, 4,914 new"), so
// the two can never disagree. Moved out of the route verbatim; the name key
// (existingByName) is new: a row with no email and no ID, or one whose only
// namesake here has no email, is that person when exactly one person in the
// org has the name (on 4 Nov a 6,424-row workbook would have duplicated 1,701).
const { nameOf } = require("../core/asWritten"), { foldedNames } = require("../core/atOneEmail"), { everyName } = require("../core/everyName"), HERE = require("../core/peopleHere");
const nameInFile = d => ({ name: d.name, title: d.salutation, middle: d.middleName, suffix: d.suffix });
async function loadExistingPeople(q, orgId) {
  const { donorIdKey } = await import("../../shared/importShape.js");
  const existingEmailRows = await HERE.withEmail(q, orgId);
  const existingByEmail = new Map();
  for (const r of existingEmailRows) if (!existingByEmail.has(r.e)) existingByEmail.set(r.e, r.id);
  // BUILD-88a A.7 — a shared email is a HOUSEHOLD, not a person. Two people
  // behind kanefamily59@gmail.com are two records; matching the second import
  // of Marilyn to Gerald because they share an inbox is the same merge this
  // part exists to stop, one run later. When the caller has already resolved
  // identity, an existing donor is claimed by email AND a compatible name
  // (the ONE name-matching seam, shared/importShape.js).
  // FIX-152: at one email the names decide (shared/sheetRead/oneEmail.js), against the name as their file wrote it.
  const { matchNameKey, matchNamesCompatible } = await import("../../shared/importShape.js");
  const { whoAtEmail } = await import("../../shared/sheetRead/oneEmail.js");
  const existingHouseholds = new Map();   // email → [{ id, mk, names }]
  const merged = await foldedNames(q, orgId, existingEmailRows.map(r => r.id)), namesOf = r => [nameOf(r), ...(merged.get(r.id) || [])];
  for (const r of existingEmailRows) {
    if (!existingHouseholds.has(r.e)) existingHouseholds.set(r.e, []);
    existingHouseholds.get(r.e).push({ id: r.id, mk: matchNameKey(r.name), names: namesOf(r), extKey: donorIdKey(r.external_donor_id) });
  }
  // ── TRANS-1 Part 4 — THE OLD SYSTEM'S OWN ID MATCHES FIRST ──────────────
  // An import used to match a person by email and nothing else, while
  // `external_donor_id` was written on the way in and never read again. That
  // is the whole re-import story: a director who fixes a typo'd address in
  // DonorPerfect and exports again got a SECOND record, because the only key
  // Steward matched on was the one she had just changed. Her own system's id
  // is the stable key and it is now the first one tried — email, then name,
  // stay exactly as they were behind it. IMPORT-15: everybody with the ID is kept, and the row's own name says whether it is one of them.
  const existingByExtId = new Map();   // id key → [{ id, names, email, kin }], oldest first
  const extIdRows = await HERE.withFileId(q, orgId);
  const ever = await everyName(q, orgId, extIdRows);
  for (const r of extIdRows) {
    const ids = [r.external_donor_id, ...(Array.isArray(r.external_donor_ids) ? r.external_donor_ids : [])];
    const who = { id: r.id, ...ever.get(r.id), email: r.email, kin: [r.spouse_name, r.hh_name] };
    for (const k of new Set(ids.map(donorIdKey).filter(Boolean))) existingByExtId.has(k) ? existingByExtId.get(k).push(who) : existingByExtId.set(k, [who]);
  }
  const existingMatch = (emailLower, d, extKey) => {
    const list = existingHouseholds.get(emailLower);
    if (!list || !list.length) return undefined;
    // FIX-33: two DIFFERENT ids from the old system are two records there.
    // An email alone does not join them; only an email AND a compatible name
    // does. Without this, which of a file's twins merged depended on whether
    // they fell in the same 500-donor chunk: "Sam Sanchez" (D20001) was folded
    // into "Samantha Sanchez" (D10610) only because chunk one had committed
    // her first. The pair stays two records and waits in Data health.
    // FIX-194: a row named by its email says nothing about which of several people it is, so it is never the first of them
    const unnamed = list.length > 1 && String(d.name || "").toLowerCase().trim() === emailLower;
    const { who } = unnamed ? { who: list.find(p => p.names.some(n => String(n.name || "").toLowerCase().trim() === emailLower)) } : whoAtEmail(list, nameInFile(d));
    if (!who || (extKey && who.extKey && who.extKey !== extKey && !matchNamesCompatible(who.mk, matchNameKey(d.name)))) return undefined;
    return who.id;   // a name nobody at that address answers to is a NEW member of the household
  };
  const existingByName = new Map();   // name key → [{ id, hasEmail, extKey }]
  for (const r of await HERE.everybody(q, orgId)) {
    const k = (matchNameKey(r.name) || {}).key; if (!k) continue;
    if (!existingByName.has(k)) existingByName.set(k, []);
    existingByName.get(k).push({ id: r.id, hasEmail: !!String(r.email || "").trim(), extKey: donorIdKey(r.external_donor_id) });
  }
  const { whoseId } = await import("../../shared/sheetRead/whoseId.js");
  const existingById = (extKey, d) => whoseId((extKey && existingByExtId.get(extKey)) || [], { name: nameInFile(d), email: d.email });
  return { existingByEmail, existingByExtId, existingById, existingMatch, existingByName, matchNameKey };
}
// One rule for "this row is someone already here", in the order the write
// tries it: the old system's ID (when the name agrees, IMPORT-15), the email (with a compatible name when the
// file's identity was resolved), then a name only one person here has.
function existingFor(E, d, { identityResolved, donorIdKey }) {
  const extKey = donorIdKey(d.externalDonorId), byId = E.existingById(extKey, d);
  if (byId.is === "same") return { id: byId.who.id, how: "externalId" };
  const emailLower = String(d.email || "").toLowerCase().trim();
  if (emailLower) {
    const id = identityResolved || byId.is === "ask" ? E.existingMatch(emailLower, d, extKey) : E.existingByEmail.get(emailLower);
    if (id) return { id, how: "email" };
  }
  const nk = (E.matchNameKey(d.name) || {}).key;
  const list = (nk && E.existingByName.get(nk)) || [];
  if (list.length === 1 && (!emailLower || !list[0].hasEmail) && !(extKey && list[0].extKey && list[0].extKey !== extKey)) return { id: list[0].id, how: "name" };
  return byId.who ? { id: byId.who.id, how: "externalId", close: true } : null;   // the name is close, and the row is nobody else here
}

module.exports = { loadExistingPeople, existingFor };
