// server/core/livingSpouse.js · FIX-302. A SPOUSE WHO HAS DIED IS NOT GREETED. The one rule, for every greeting.
//
// A greeting reads two fields on a record: the spouse's name and the saved greeting. Neither is changed here or anywhere
// because of a death; greetable() blanks them on the rows a greeting is about to be built from, so undoing the death
// brings the name back by itself.
//
// The spouse has died when their own record says so. Their record is the linked spouse or partner, or somebody of that
// first name in the household or at the address, or a record with that first name and the donor's last name. One living
// match and nothing changes. A saved greeting that names somebody who has died that way ("Ruth and Desmond") is not used
// either; a saved "Ruth" stays.
//
// COST: the dead are read first, and an organization with none (or rows that name nobody) costs that one read.
"use strict";
const { query } = require("../../db");

const TITLE = /^(mr|mrs|ms|miss|mx|dr|rev|fr|sr|br|prof|hon|pastor|rabbi)\.?$/;
const SUFFIX = /^(jr|sr|ii|iii|iv|v)\.?$/;
const words = s => String(s || "").toLowerCase().replace(/[,]/g, " ").split(/\s+/).filter(Boolean);
const named = s => words(s).filter(w => !TITLE.test(w) && !SUFFIX.test(w)).map(w => w.replace(/[^\p{L}'-]/gu, "")).filter(Boolean);
const firstsOf = p => named(p.name).slice(0, 2);   // "Dr. Cal Webb", "J. Desmond Okafor"
const lastOf = p => named(p.name).pop() || "";
const mail = p => String(p.email || "").trim().toLowerCase();

const PEOPLE = "SELECT id, name, email, household_id, spouse_name, deceased FROM donors WHERE org_id = ? AND erased_at IS NULL";

// Map donor id -> { spouse: the typed spouse has died, gone: first names of theirs who have died }.
async function lossesOf(orgId, ids) {
  const out = new Map();
  if (!orgId || !ids.length) return out;
  // Somebody in the Trash still died. A merged-away or trashed record that says nothing is not a living match.
  const dead = await query(`${PEOPLE} AND deceased IS TRUE`, [orgId]);
  if (!dead.length) return out;
  const people = await query(`${PEOPLE} AND id = ANY(?::text[])`, [orgId, ids]);
  const links = await query(`SELECT donor_id_a AS a, donor_id_b AS b FROM donor_relationships WHERE org_id = ? AND relationship_type IN ('spouse', 'partner')
      AND (donor_id_a = ANY(?::text[]) OR donor_id_b = ANY(?::text[]))`, [orgId, ids, ids]);
  const linked = new Map();
  for (const l of links) for (const [x, y] of [[l.a, l.b], [l.b, l.a]]) linked.set(x, (linked.get(x) || new Set()).add(y));
  const near = (p, s) => !!((p.household_id && s.household_id === p.household_id) || (mail(p) && mail(s) === mail(p)));
  const suspects = [];
  for (const p of people) {
    const mine = linked.get(p.id) || new Set(), typed = named(p.spouse_name)[0] || "", own = firstsOf(p)[0] || "";
    // A linked record answers to a short form too ("Des" for Desmond).
    const isTyped = s => !!typed && (firstsOf(s).includes(typed) || (mine.has(s.id) && typed.length >= 3 && firstsOf(s).some(f => f.length >= 3 && (f.startsWith(typed) || typed.startsWith(f)))));
    const theirs = dead.filter(s => s.id !== p.id && (near(p, s) || mine.has(s.id) || (isTyped(s) && lastOf(s) === lastOf(p))));
    if (theirs.length) suspects.push({ p, mine, typed, own, isTyped, theirs });
  }
  if (!suspects.length) return out;
  const firsts = [...new Set(suspects.flatMap(x => [x.typed, ...x.theirs.flatMap(firstsOf)]).filter(Boolean))];
  const linkedIds = [...new Set(suspects.flatMap(x => [...x.mine]))];
  const living = await query(`${PEOPLE} AND deceased IS NOT TRUE AND deleted_at IS NULL
      AND (id = ANY(?::text[]) OR LOWER(name) LIKE ANY(?::text[]))`, [orgId, linkedIds, firsts.map(f => `%${f}%`)]);
  for (const { p, mine, typed, own, isTyped, theirs } of suspects) {
    const match = s => s.id !== p.id && isTyped(s) && (near(p, s) || mine.has(s.id) || lastOf(s) === lastOf(p));
    const spouse = !!typed && theirs.some(match) && !living.some(match);
    // Who a saved greeting may not name: the spouse, and anybody linked or in the household who has died.
    const gone = new Set(spouse ? [typed] : []);
    for (const s of theirs) if (near(p, s) || mine.has(s.id)) for (const f of firstsOf(s)) {
      if (f.length > 1 && f !== own && !living.some(l => l.id !== p.id && (near(p, l) || mine.has(l.id)) && firstsOf(l).includes(f))) gone.add(f);
    }
    if (spouse || gone.size) out.set(p.id, { spouse, gone: [...gone] });
  }
  return out;
}

// Blanks, on these rows and nowhere else, whatever would greet somebody who has died. `keys` names the columns.
// A row with no spouse typed and no saved greeting is not looked up.
async function greetable(orgId, rows, { id = "id", spouse = "spouse_name", salutation = "salutation" } = {}) {
  const asked = (rows || []).filter(r => r && r[id] && (String(r[spouse] || "").trim() || String(r[salutation] || "").trim()));
  if (!asked.length) return rows;
  const lost = await lossesOf(orgId, [...new Set(asked.map(r => r[id]))]);
  for (const r of asked) {
    const l = lost.get(r[id]);
    if (!l) continue;
    if (l.spouse) r[spouse] = null;
    if (named(r[salutation]).some(w => l.gone.includes(w))) r[salutation] = null;
  }
  return rows;
}
const oneGreetable = async (orgId, row, keys) => (row ? (await greetable(orgId, [{ ...row }], keys))[0] : row);

// Everybody whose greeting could name this person: linked, in the household, at the address, or naming them as spouse.
async function namingThem(orgId, personId) {
  const [p] = await query("SELECT name, email, household_id FROM donors WHERE id = ? AND org_id = ?", [personId, orgId]);
  if (!p) return [];
  const first = named(p.name)[0] || "";
  return query(`SELECT d.id, d.name, d.kind, d.salutation, d.spouse_name, d.contact_name FROM donors d
      WHERE d.org_id = ? AND d.id <> ? AND d.deleted_at IS NULL AND d.erased_at IS NULL
        AND (COALESCE(d.spouse_name, '') <> '' OR COALESCE(d.salutation, '') <> '')
        AND (d.household_id = ? OR LOWER(TRIM(d.email)) = ? OR LOWER(d.spouse_name) LIKE ?
             OR EXISTS (SELECT 1 FROM donor_relationships r WHERE r.org_id = d.org_id AND ((r.donor_id_a = ? AND r.donor_id_b = d.id) OR (r.donor_id_b = ? AND r.donor_id_a = d.id))))`,
    [orgId, personId, p.household_id || null, mail(p) || null, first.length > 1 ? `%${first}%` : null, personId, personId]);
}

module.exports = { greetable, oneGreetable, lossesOf, namingThem };
