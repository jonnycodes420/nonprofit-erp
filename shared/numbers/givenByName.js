// shared/numbers/givenByName.js · FIX-200. WHO GAVE BY NAME IN A YEAR, AND WHAT IS LEFT OF IT.
//
// The figure is "Given by name in the year", and this is its one home: the names an annual report prints, the level each
// one is in and the gifts behind it are all read here.
//
//   counts      money.js: confirmed, received, not a credit, and its person not erased or in the Trash. No sample data
//   year        the gift's own date
//   refunds     come off the gift they refund, whenever they were made. One that names no gift comes off its person in the
//               year it is dated
//   anonymous   anonymousGifts.js, and a "yes" an importer left in the note. Never in the amount, and `hidden` says who gave that
//               way: a caller that prints a name asks it before printing somebody who has nothing by name, a spouse included.
//               Asking not to be named doesn't wait for the money: a gift nobody has confirmed, or not received yet, hides its
//               giver too, and so does an anonymous gift from anybody (a family's foundation) that they are credited on
//   sent by a   deductibleElsewhere.js says which. Listed for the one person or home credited for all of it, once. Credited
//   giving      to nobody, to several homes or for part of it: it stays on the fund, and `fund` says why. Only when the record
//   fund        holding the gift is an organization, or named like a fund (`FUND_NAME`: typed by hand, it has no kind). On
//               somebody's own record it is already theirs, and when another home is credited `fund` says so. A company's own
//               match is the company's gift
"use strict";
const { MONEY, GIFT } = require("./money");
const { LOSS } = require("./refunds");
const { ANON_GIFT_SQL, ANON_IN_NOTE_SQL } = require("./anonymousGifts");
const { deductibleElsewhere } = require("./deductibleElsewhere");
const { isOrganization } = require("./isOrganization");
const { UNIT_LINK_TYPES, PERSON } = require("./households");

const LABEL = "Given by name in the year";
const SENTENCE = "Gifts dated in the year and given by name, less anything refunded from them since. Anonymous gifts aren't in it.";
const cents = v => Math.round(Number(v || 0) * 100);
// The names giving funds and workplace programs go by. Read only for a gift already known to have come from one.
const FUND_NAME = /\b(charitable|charities|philanthrop\w*|giving|gift fund|donor.?advised|daf|fidelity|schwab|vanguard|benevity|yourcause|cybergrants|network for good|communal)\b/i;
const isFund = p => isOrganization(p) || FUND_NAME.test(String(p.name || ""));
// SQL: the giver of gift `g` (person `d`) asked not to be named.
const UNNAMED = `(${ANON_GIFT_SQL("g", "d")} OR ${ANON_IN_NOTE_SQL("g")} OR EXISTS (SELECT 1 FROM gifts og WHERE og.id = g.refund_of AND og.org_id = g.org_id AND ${ANON_IN_NOTE_SQL("og")}))`;
const COMPANY_MATCH = /^(file:)?benevity:.*:match$/;

// Every home: its people pooled by household or by a spouse, partner or "same household" link. "Works at" and "owner" never join.
async function homesOf(query, orgId) {
  const parent = new Map();
  const root = id => { let r = id; while (parent.has(r) && parent.get(r) !== r) r = parent.get(r); for (let x = id; x !== r;) { const n = parent.get(x); parent.set(x, r); x = n; } return r; };
  const join = (a, b) => { for (const x of [a, b]) if (!parent.has(x)) parent.set(x, x); const [x, y] = [root(a), root(b)].sort(); parent.set(y, x); };
  const [inHouse, links] = await Promise.all([
    query(`SELECT d.id, d.household_id FROM donors d WHERE d.org_id = ? AND d.household_id IS NOT NULL AND ${PERSON("d")}`, [orgId]),
    query(`SELECT r.donor_id_a AS a, r.donor_id_b AS b FROM donor_relationships r
             JOIN donors da ON da.id = r.donor_id_a AND da.org_id = r.org_id AND ${PERSON("da")}
             JOIN donors db ON db.id = r.donor_id_b AND db.org_id = r.org_id AND ${PERSON("db")}
            WHERE r.org_id = ? AND r.relationship_type = ANY(?::text[])`, [orgId, [...UNIT_LINK_TYPES]]),
  ]);
  const first = new Map();
  for (const p of inHouse) { if (first.has(p.household_id)) join(first.get(p.household_id), p.id); else { first.set(p.household_id, p.id); join(p.id, p.id); } }
  for (const l of links) join(l.a, l.b);
  const people = new Map();
  for (const id of parent.keys()) { const r = root(id); people.set(r, [...(people.get(r) || []), id]); }
  return { of: id => (parent.has(id) ? root(id) : id), people: home => people.get(home) || [home] };
}

// -> { homes, gave: Map person -> { cents, gifts, anonToo, fund, via, rows }, hidden: Set person, anonymousOnly: [person], refunded: [person] }
async function givenByName(query, orgId, { from, to }) {
  const [homes, money, unnamed] = await Promise.all([
    homesOf(query, orgId),
    query(`SELECT g.id, g.donor_id, g.amount, g.date, g.type, g.payment_method, g.notes, g.external_id, g.also_external_ids, d.name, d.kind, ${UNNAMED} AS anon,
                  EXISTS (SELECT 1 FROM gifts o WHERE o.id = g.refund_of AND o.org_id = g.org_id) AS names_its_gift
             FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
            WHERE g.org_id = ? AND g.date >= ? AND g.date <= ? AND ${MONEY("g")} AND ${PERSON("d")} AND g.is_sample IS NOT TRUE`, [orgId, from, to]),
    // Every anonymous gift dated in the year, counted or not, with whoever is credited on it
    query(`SELECT g.id, g.donor_id FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
            WHERE g.org_id = ? AND g.date >= ? AND g.date <= ? AND g.is_sample IS NOT TRUE AND ${UNNAMED}`, [orgId, from, to]),
  ]);
  // A gift refunded in full is read too: its person is counted in "had everything refunded". What is left decides the rest.
  const gifts = money.filter(g => cents(g.amount) > 0);
  const loose = money.filter(g => cents(g.amount) < 0 && !g.names_its_gift);   // money that went back and names no gift on file
  const ids = gifts.map(g => g.id);
  const through = gifts.filter(g => !COMPANY_MATCH.test(g.external_id || "") && ["daf", "work"].includes(deductibleElsewhere(g)));
  const sent = new Map(through.filter(isFund).map(g => [g.id, g])), onOwn = new Set(through.filter(g => !sent.has(g.id)).map(g => g.id));
  const [refunds, credits] = await Promise.all([
    query(`SELECT r.id, r.refund_of, r.amount, r.date, ${LOSS("r")} AS lost FROM gifts r WHERE r.org_id = ? AND r.refund_of = ANY(?::text[]) AND ${MONEY("r")} ORDER BY r.date, r.id`, [orgId, ids]),
    // whoever asked for the gift (role 'solicitor') didn't give it
    query(`SELECT sc.gift_id, sc.donor_id, sc.amount, d.kind FROM gift_soft_credits sc JOIN donors d ON d.id = sc.donor_id AND d.org_id = sc.org_id AND ${PERSON("d")}
            WHERE sc.org_id = ? AND sc.gift_id = ANY(?::text[]) AND sc.role <> 'solicitor' ORDER BY sc.amount DESC, sc.donor_id`, [orgId, [...new Set([...sent.keys(), ...onOwn, ...unnamed.map(g => g.id)])]]),
  ]);
  const group = (rows, k) => { const m = new Map(); for (const r of rows) { if (!m.has(r[k])) m.set(r[k], []); m.get(r[k]).push(r); } return m; };
  const backOf = group(refunds, "refund_of"), creditOf = group(credits, "gift_id");

  const gave = new Map(), hidden = new Set(), anonLeft = new Set(), gaveSomething = new Set();
  // Whoever could be behind an anonymous gift is hidden, everybody credited on it included.
  for (const g of unnamed) for (const id of [g.donor_id, ...(creditOf.get(g.id) || []).map(c => c.donor_id)]) hidden.add(id);
  const at = id => { if (!gave.has(id)) gave.set(id, { cents: 0, gifts: 0, anonToo: false, fund: null, via: new Set(), rows: [] }); return gave.get(id); };
  for (const g of gifts) {
    const back = backOf.get(g.id) || [], left = cents(g.amount) + back.reduce((n, r) => n + cents(r.amount), 0);
    const list = sent.has(g.id) ? (creditOf.get(g.id) || []) : [];
    const oneHome = new Set(list.map(c => homes.of(c.donor_id))).size === 1;
    const whole = oneHome && (list.some(c => cents(c.amount) >= cents(g.amount)) || list.reduce((n, c) => n + cents(c.amount), 0) >= cents(g.amount));
    const theirs = whole ? list.map(c => c.donor_id) : [g.donor_id];
    if (g.anon || list.some(c => c.kind === "anonymous")) {
      for (const id of [g.donor_id, ...list.map(c => c.donor_id)]) hidden.add(id);
      for (const id of theirs) { gaveSomething.add(id); if (left > 0) anonLeft.add(id); }
      continue;
    }
    for (const id of theirs) { gaveSomething.add(id); if (left > 0) at(id).gifts += 1; }
    const p = at(theirs[0]);   // the money once, however many of one home are credited
    p.cents += left;
    if (left !== 0) p.rows.push({ id: g.id, donor_id: g.donor_id, name: g.name, date: g.date, amount: g.amount, refund: false, credited: whole ? theirs : null },
      ...back.map(r => ({ id: r.id, donor_id: g.donor_id, name: g.name, date: r.date, amount: r.amount, refund: true, lost: r.lost, credited: null })));
    if (whole) for (const id of theirs) at(id).via.add(g.name);
    else if (sent.has(g.id) && left > 0) p.fund = p.fund === "shared" || list.length ? "shared" : "nobody";
    else if (onOwn.has(g.id) && left > 0 && (creditOf.get(g.id) || []).some(c => homes.of(c.donor_id) !== homes.of(g.donor_id))) p.fund = p.fund || "credited";
  }
  for (const r of loose) if (!r.anon && gave.has(r.donor_id)) {
    const p = gave.get(r.donor_id);
    p.cents += cents(r.amount);
    p.rows.push({ id: r.id, donor_id: r.donor_id, name: r.name, date: r.date, amount: r.amount, refund: true, loose: true, credited: null });
  }
  for (const [id, p] of gave) p.anonToo = anonLeft.has(id);
  const byName = id => gave.has(id) && gave.get(id).gifts > 0 && homeCents(id) > 0;
  function homeCents(id) { return homes.people(homes.of(id)).reduce((n, x) => n + (gave.has(x) ? gave.get(x).cents : 0), 0); }
  return { homes, gave, hidden, homeCents,
    anonymousOnly: [...anonLeft].filter(id => !byName(id)), refunded: [...gaveSomething].filter(id => !byName(id) && !anonLeft.has(id)) };
}

// The first day anybody gave by name, for the years a list can offer. Null when nobody has.
async function firstDayByName(query, orgId) {
  const [r] = await query(`SELECT MIN(g.date) AS day FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND g.date >= '1900' AND ${GIFT("g")} AND ${PERSON("d")} AND g.is_sample IS NOT TRUE AND NOT ${UNNAMED}`, [orgId]);
  return r && r.day ? String(r.day).slice(0, 10) : null;
}

module.exports = { isFund, givenByName, firstDayByName, homesOf, LABEL, SENTENCE };
