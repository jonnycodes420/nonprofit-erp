// shared/sheetRead/onlyEmail.js · FIX-212. MONEY WITH AN EMAIL AND NO NAME, INSIDE ONE FILE.
//
// Whose it is can't be said until every row is read, and then Steward is asked (server/imports/namelessRows.js). So each such row
// waits on a person of its own, `emailNamed`, who answers to nothing: a row with a name never joins it, wherever it is in the file.
// Once all the rows are read, joinNobody() puts it on the one person in the file who has its Stripe customer number or its email.
// With two of them it stays apart, and carries their names (`sharedBy`).
import { s, hnorm } from "./cells.js";

const FIELDS = ["phone", "externalId"], ADDRESS = ["address", "address2", "city", "state", "zip", "country", "addressFrom", "addressCheck", "addressBad"];
// id: the row's ID is on another row with a name (FIX-269). Those rows wait for that person, apart from the email's other rows.
export const nobodyAt = (email, id = "") => `only:${email}${id ? `|${id.toLowerCase()}` : ""}`;
// Stripe's "Customer Description": often a name, never known to be one. Shown beside the email, never used as the name.
const WORDS = new Map();
export function customerWords(t, cellOf, b) {
  if (!WORDS.has(t)) { WORDS.clear(); WORDS.set(t, t.cols.find(c => hnorm(c.header) === "customer description") || null); }
  const c = WORDS.get(t);
  return c ? s(cellOf(t, b, c)).slice(0, 120) : "";
}

// lists: every list of the reader's rows that says `personKey`
export function joinNobody({ people, byId, byEmail, sharedInFile, lists, personGiftCents }) {
  const to = new Map(), numbered = new Set();   // numbered: found by the customer number alone, their email is another
  for (const p of [...people.values()]) {
    if (!p.emailNamed) continue;
    const id = p.ids.map(x => byId.get(x.toLowerCase())).find(Boolean), names = id ? [] : p.idOf ? [...new Set([...sharedInFile(p.email), ...p.idOf])] : sharedInFile(p.email);
    const key = id || (!p.idOf && names.length < 2 ? byEmail.find(p.email, { name: "" }).key : null), on = key && people.get(key);
    if (!on) { if (names.length > 1 || p.idOf) p.sharedBy = names; if (p.ids.length > 1) p.otherIds = p.ids.slice(1); delete p.ids; continue; }
    if (id && String(on.email || "").toLowerCase() !== p.email && !sharedInFile(p.email).includes(on.name)) numbered.add(p.key);
    to.set(p.key, key); people.delete(p.key);
    if (!on.address && p.address) for (const f of ADDRESS) on[f] = p[f];
    if (!id && !on.externalId && p.externalId) (on.lentIds = on.lentIds || []).push(p.externalId);
    for (const f of FIELDS) if (!on[f] && p[f]) on[f] = p[f];
    for (const [k, v] of Object.entries(p.kept)) if (on.kept[k] == null) on.kept[k] = v; else if (!String(on.kept[k]).split("; ").includes(v)) on.kept[k] = `${on.kept[k]}; ${v}`;
    for (const [k, v] of Object.entries(p.comms)) on.comms[k] = on.comms[k] || v;
    if (p.deaths) (on.deaths = on.deaths || []).push(...p.deaths);
    for (const r of p.roles) on.roles.add(r);
    on.personNotes.push(...p.personNotes); on.lines.push(...p.lines);
    if (personGiftCents.has(p.key)) { personGiftCents.set(key, (personGiftCents.get(key) || 0) + personGiftCents.get(p.key)); personGiftCents.delete(p.key); }
  }
  if (to.size) for (const list of lists) for (const x of list) if (to.has(x.personKey)) { if (numbered.has(x.personKey)) x.byNumber = true; x.personKey = to.get(x.personKey); }
}
