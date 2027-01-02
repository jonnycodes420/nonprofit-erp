// server/core/livingSpouse.js · FIX-302. A SPOUSE WHO HAS DIED IS NOT GREETED. The one rule, for every greeting.
//
// A greeting reads two fields on a record: the spouse's name and the saved greeting. Neither is changed here or anywhere
// because of a death; greetable() blanks them on the rows a greeting is about to be built from, so undoing the death
// brings the name back by itself.
//
// The spouse has died when their own record says so, and THE CLOSEST RECORD DECIDES: the linked spouse or partner
// first, then somebody of that name in the household or at the address, then a record with that name and the donor's
// last name. A living record of the name keeps the greeting only at the same step or a closer one, so a son of the same
// name elsewhere brings nobody back. A saved greeting that names somebody who has died ("Ruth and Desmond", "Mr. and
// Mrs. Okafor") is not used either; "Ruth", "Ruth Barlow" and "Mrs. Okafor" are her own and stay.
//
// COST: the dead are read first, and an organization with none (or rows that name nobody) costs that one read.
"use strict";
const { query } = require("../../db");

const TITLE = /^(mr|mrs|ms|miss|mx|dr|rev|fr|sr|br|prof|hon|pastor|rabbi)\.?$/;
const SUFFIX = /^(jr|sr|ii|iii|iv|v)\.?$/;
const NOT_A_NAME = new Set(["and", "the", "family", "friends", "both", "all"]);
const PAIR = /\b(mr|mrs|ms|mx|dr|rev)\.?\s*(and|&|\+)\s*(mr|mrs|ms|mx|dr|rev)\b/i;
const words = s => String(s || "").toLowerCase().replace(/[,]/g, " ").split(/\s+/).filter(Boolean);
const named = s => words(s).filter(w => !TITLE.test(w) && !SUFFIX.test(w)).map(w => w.replace(/[^\p{L}'-]/gu, "")).filter(Boolean);
// "Okafor, Desmond" is written last name first.
const inOrder = name => { const m = /^([^,&]+),\s*([^,]+)$/.exec(String(name || "").trim()); return m && !SUFFIX.test(m[2].trim().toLowerCase()) ? `${m[2]} ${m[1]}` : name; };
const parts = p => named(inOrder(p.name));
const lastOf = p => parts(p).pop() || "";
const firstsOf = p => { const w = parts(p); return (w.length > 1 ? w.slice(0, -1) : w).slice(0, 2); };   // never the last name: "J. Desmond Okafor" is j, desmond
const mail = p => String(p.email || "").trim().toLowerCase();
const short = (a, b) => a.length >= 3 && b.length >= 3 && (a.startsWith(b) || b.startsWith(a));   // "Des" for Desmond

const PEOPLE = "SELECT id, name, email, household_id, spouse_name, deceased FROM donors WHERE org_id = ? AND erased_at IS NULL";

// Map donor id -> { spouse: the typed spouse has died, gone: first names of theirs who have died, partner: those of the
// husband or wife, lasts: last names not to read as first names, pair: "Mr. and Mrs." now names one who has died }.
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

  // EACH NAME IS TAKEN APART ONCE, and the dead and the living are looked up, never walked: an organization of 20,000 with
  // 1,000 marked would otherwise hold the whole server for seconds.
  const seen = new Map();
  const of = r => { let v = seen.get(r); if (!v) seen.set(r, v = { last: lastOf(r), firsts: firstsOf(r), mail: mail(r) }); return v; };
  const put = (m, k, r) => { const list = m.get(k); if (list) list.push(r); else m.set(k, [r]); };
  const index = rows => {
    const by = { id: new Map(), home: new Map(), mail: new Map(), name: new Map() };
    for (const r of rows) {
      const v = of(r);
      by.id.set(r.id, r);
      if (r.household_id) put(by.home, r.household_id, r);
      if (v.mail) put(by.mail, v.mail, r);
      for (const f of v.firsts) put(by.name, `${v.last}|${f}`, r);
    }
    return by;
  };
  const closeTo = (by, p, mine) => new Set([...[...mine].map(id => by.id.get(id)).filter(Boolean),
    ...((p.household_id && by.home.get(p.household_id)) || []), ...((of(p).mail && by.mail.get(of(p).mail)) || [])]);
  const deadBy = index(dead);
  const suspects = [];
  for (const p of people) {
    const mine = linked.get(p.id) || new Set(), typed = named(p.spouse_name)[0] || "", own = of(p).firsts[0] || "";
    const theirs = closeTo(deadBy, p, mine);
    if (typed) for (const s of deadBy.name.get(`${of(p).last}|${typed}`) || []) theirs.add(s);
    theirs.delete(deadBy.id.get(p.id));
    if (theirs.size) suspects.push({ p, mine, typed, own, theirs: [...theirs] });
  }
  if (!suspects.length) return out;
  const firsts = [...new Set(suspects.flatMap(x => [x.typed, ...x.theirs.flatMap(s => of(s).firsts)]).filter(Boolean))];
  const linkedIds = [...new Set(suspects.flatMap(x => [...x.mine]))];
  const living = await query(`${PEOPLE} AND deceased IS NOT TRUE AND deleted_at IS NULL
      AND (id = ANY(?::text[]) OR LOWER(name) LIKE ANY(?::text[]))`, [orgId, linkedIds, firsts.map(f => `%${f}%`)]);
  const liveBy = index(living);
  let n = 0;
  for (const { p, mine, typed, own, theirs } of suspects) {
    if (++n % 200 === 0) await new Promise(setImmediate);   // others' requests are answered in between
    const me = of(p);
    const near = s => !!((p.household_id && s.household_id === p.household_id) || (me.mail && of(s).mail === me.mail));
    // A linked record answers to a short form too.
    const isTyped = s => !!typed && (of(s).firsts.includes(typed) || (mine.has(s.id) && of(s).firsts.some(f => short(f, typed))));
    const step = s => (mine.has(s.id) ? 3 : near(s) ? 2 : of(s).last === me.last ? 1 : 0);
    const closest = list => { let best = 0; for (const s of list) if (s.id !== p.id && isTyped(s)) best = Math.max(best, step(s)); return best; };
    const diedAt = closest(theirs);
    const liveNear = closeTo(liveBy, p, mine);
    const spouse = !!typed && diedAt > 0 && closest(liveNear) < diedAt && (diedAt > 1 || !(liveBy.name.get(`${me.last}|${typed}`) || []).some(s => s.id !== p.id));
    const gone = new Set(), partner = new Set(), lasts = new Set([me.last]);
    if (spouse) { gone.add(typed); partner.add(typed); }
    let pair = spouse;
    for (const s of theirs) {
      const at = step(s), matched = spouse && isTyped(s) && at === diedAt;
      if (at < 2 && !matched) continue;
      for (const f of of(s).firsts) {
        if (f.length < 2 || f === own || [...liveNear].some(l => l.id !== p.id && step(l) >= Math.max(at, 2) && of(l).firsts.includes(f))) continue;
        gone.add(f);
        if (at === 3 || matched) { partner.add(f); lasts.add(of(s).last); }
      }
      // Linked, or nobody typed and a dead one of their last name at home: when unsure, one person.
      if (at === 3 || (!typed && at === 2 && of(s).last === me.last)) { pair = true; lasts.add(of(s).last); }
    }
    if (spouse || gone.size || pair) out.set(p.id, { spouse, gone: [...gone], partner: [...partner], lasts: [...lasts], own, pair });
  }
  return out;
}

// Does this saved greeting name somebody who has died?
function namesTheDead(salutation, l) {
  if (l.pair && PAIR.test(String(salutation || ""))) return true;
  return named(salutation).some(w => w !== l.own && !NOT_A_NAME.has(w) && !l.lasts.includes(w) && (l.gone.includes(w) || l.partner.some(f => short(f, w))));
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
    if (r[salutation] && namesTheDead(r[salutation], l)) r[salutation] = null;
  }
  return rows;
}
const oneGreetable = async (orgId, row, keys) => (row ? (await greetable(orgId, [{ ...row }], keys))[0] : row);

module.exports = { greetable, oneGreetable, lossesOf };
