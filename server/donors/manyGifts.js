// server/donors/manyGifts.js · FIX-209. HOLDING MANY GIFTS AT ONCE, AND WHAT GOES WITH THEM.
//
// A decision on a group of rows changes up to 2,000 gifts in one transaction. The doors that change ONE gift (its edit,
// its refund, its delete) take turns on an advisory lock, `gift:<id>`. Two thousand of those in one transaction would
// fill the database's lock table, so the group holds the ROWS instead, and the two kinds of door meet like this:
//
//   holdPeople / holdGifts   the group: the people first, the pledges they pay, then the gifts, each in id order (a merge goes the same
//                            way round), and every gift read again as it stands now
//   beingChanged             the group leaves a gift whose own door is in the middle of its work
//   giftNow                  the one-gift door, once it has its lock: waits for a group that holds the row, and reads
//                            what the group left
//
// And a gift that leaves takes rows with it by a cascading foreign key (its fund lines, soft credits, tribute notice,
// thank-you draft). goesWith() reads them first and putBackWith() writes them again: a fixed number of statements.
"use strict";
const { giftRefs } = require("./giftDeleteUndo");
const IDENT = /^[a-z_][a-z0-9_]*$/;
const uniq = ids => [...new Set((ids || []).filter(Boolean))].sort();

const holdPeople = (query, orgId, ids) => query(
  `SELECT id, name, person_types, erased_at FROM donors WHERE org_id = ? AND id = ANY(?::text[]) ORDER BY id FOR NO KEY UPDATE`, [orgId, uniq(ids)]);
// The pledges they pay are held before them (server/core/giftsGone.js holdFirst).
async function holdGifts(query, orgId, giftIds) {
  const ids = uniq(giftIds);
  if (!ids.length) return [];
  const hold = pledges => require("../core/giftsGone").holdFirst(query, orgId, ids, { pledges });
  const paying = uniq((await query("SELECT DISTINCT pledge_id FROM gifts WHERE org_id = ? AND id = ANY(?::text[]) AND pledge_id IS NOT NULL", [orgId, ids])).map(r => r.pledge_id));
  await hold(paying);
  const gifts = await query("SELECT * FROM gifts WHERE org_id = ? AND id = ANY(?::text[]) ORDER BY id FOR UPDATE", [orgId, ids]);
  const late = uniq(gifts.map(g => g.pledge_id)).filter(id => !paying.includes(id));   // put on another pledge meanwhile
  if (late.length) await hold(late);
  return gifts;
}
const giftNow = async (query, orgId, id) => (await holdGifts(query, orgId, [id]))[0] || null;

// The gifts with their people: { people: Map id -> person, gifts }.
async function holdWithPeople(query, orgId, giftIds) {
  // FIX-309: merged into somebody else while we waited, a gift has another person. They are held before the gift is, too: held
  // after it, a merge or a refund holding them and waiting for the gift stood still against us.
  const people = new Map();
  for (let turn = 0; turn < 5; turn++) {
    const who = await query("SELECT DISTINCT donor_id AS id FROM gifts WHERE org_id = ? AND id = ANY(?::text[])", [orgId, uniq(giftIds)]);
    const next = who.map(r => r.id).filter(id => id && !people.has(id));
    if (!next.length) break;
    for (const id of next) people.set(id, null);
    for (const d of await holdPeople(query, orgId, next)) people.set(d.id, d);
  }
  for (const [id, d] of people) if (!d) people.delete(id);
  const gifts = await holdGifts(query, orgId, giftIds);
  const late = gifts.map(g => g.donor_id).filter(id => id && !people.has(id));   // moved without its person held
  if (late.length) for (const d of await holdPeople(query, orgId, late)) people.set(d.id, d);
  return { people, gifts };
}

// What a decision on many of them does to the rows themselves. The caller holds them, keeps them for Undo first, and
// settles the signals, the roles and the totals in the same transaction (server/insights/reviewDecide.js).
const takeOut = (query, orgId, ids) => query("DELETE FROM gifts WHERE org_id = ? AND id = ANY(?::text[])", [orgId, uniq(ids)]);
// `value` of each was not a gift: the gift is the rest, and says what was received. `list`: [{ id, received }].
const lowerAmounts = (query, orgId, value, list) => query(
  `UPDATE gifts g SET amount = g.amount - ?::numeric, deductible_amount = g.amount - ?::numeric, quid_pro_quo_value = ?::numeric, quid_pro_quo_desc = p.received
     FROM jsonb_to_recordset(?::jsonb) AS p(id text, received text) WHERE g.id = p.id AND g.org_id = ?`, [value, value, value, JSON.stringify(list), orgId]);
// Soft credits a smaller gift had capped, back to what they were, unless somebody changed one since. `list`: [{ id, gift_id, amount, capped }].
const creditsBack = (query, orgId, list) => query(
  `UPDATE gift_soft_credits s SET amount = p.amount FROM jsonb_to_recordset(?::jsonb) AS p(id text, gift_id text, amount numeric, capped numeric)
    WHERE s.id = p.id AND s.gift_id = p.gift_id AND s.org_id = ? AND s.pct IS NULL AND s.amount = p.capped`, [JSON.stringify(list), orgId]);
// Which of these gifts, kept as they were, are on file again already: by their own id, or a payment's or a form's. `rows`: gift rows.
const onFileAgain = async (query, orgId, rows) => new Set((await query(
  `SELECT p.id FROM jsonb_to_recordset(?::jsonb) AS p(id text, external_id text, idempotency_key text)
    WHERE EXISTS (SELECT 1 FROM gifts g WHERE g.id = p.id) OR EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = ? AND g.external_id = p.external_id)
       OR EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = ? AND g.idempotency_key = p.idempotency_key)`, [JSON.stringify(rows), orgId, orgId])).map(r => r.id));
const fundsOnFile = async (query, orgId, ids) => new Set((await query("SELECT id FROM fin_funds WHERE org_id = ? AND id = ANY(?::text[])", [orgId, uniq(ids)])).map(r => r.id));

// The gifts of `ids` whose own lock (`gift:<id>`, server/db/query.js withAdvisoryLock) somebody has right now.
async function beingChanged(query, ids) {
  const rows = await query(
    `SELECT k.id FROM unnest(?::text[]) AS k(id)
      WHERE (hashtext('gift:' || k.id)::bigint & 4294967295) IN (
        SELECT l.objid::text::bigint FROM pg_locks l WHERE l.locktype = 'advisory' AND l.granted AND l.objsubid = 1
           AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database()))`, [uniq(ids)]);
  return new Set(rows.map(r => r.id));
}

const cascades = async query => (await giftRefs({ query })).filter(r => r.del === "c" && IDENT.test(r.table) && IDENT.test(r.col));

// Map gift id -> { table: [row, ...] }, for the gifts that have any. `only`: these tables and no others.
async function goesWith(query, orgId, ids, only = null) {
  const out = new Map();
  for (const ref of await cascades(query)) {
    if (only && !only.includes(ref.table)) continue;
    const rows = await query(`SELECT t.${ref.col} AS gift_id, to_jsonb(t) AS row FROM ${ref.table} t WHERE t.org_id = ? AND t.${ref.col} = ANY(?::text[])`, [orgId, uniq(ids)]);
    for (const r of rows) {
      const kept = out.get(r.gift_id) || out.set(r.gift_id, {}).get(r.gift_id);
      (kept[ref.table] = kept[ref.table] || []).push(r.row);
    }
  }
  return out;
}
// Map id -> the person that record is now: a merge that still stands, followed to the one kept.
async function keptPeople(query, orgId, ids) {
  const rows = await query(`WITH RECURSIVE t(id, at, n) AS (SELECT u.id, u.id, 0 FROM unnest(?::text[]) AS u(id)
      UNION ALL SELECT t.id, m.kept_id, t.n + 1 FROM t JOIN donor_merges m ON m.org_id = ? AND m.merged_id = t.at AND m.undone_at IS NULL WHERE t.n < 50)
    SELECT DISTINCT ON (id) id, at FROM t ORDER BY id, n DESC`, [uniq(ids), orgId]);
  return new Map(rows.map(r => [r.id, r.at]));
}
// Whoever else the kept rows name: the people a soft credit went to, the one a gift honours, the employer that matched it.
const namedIn = row => [row.tribute_donor_id, row.match_employer_id, ...((row._with || {}).gift_soft_credits || []).map(c => c.donor_id)].filter(Boolean);

// Those rows again, about the people as they are now (`people`: Map id -> the one kept). `list`: [{ giftId, donorId, with }]. A row about the giver follows the giver (a merge since moves
// them); a credit goes to whoever that person is now, unless that is the giver. Fund lines go back as they were: the caller
// takes them through the merges since (server/core/splitFunds.js throughMerges).
async function putBackWith(query, orgId, list, { people = new Map() } = {}) {
  for (const ref of await cascades(query)) {
    const rows = [];
    for (const g of list) {
      for (const row of (g.with && g.with[ref.table]) || []) {
        if (ref.table === "gift_soft_credits") {
          const to = people.get(row.donor_id) || row.donor_id;
          if (to !== g.donorId) rows.push({ ...row, donor_id: to });
        } else rows.push({ ...row, ..."donor_id" in row ? { donor_id: g.donorId } : {} });
      }
    }
    if (!rows.length) continue;
    await query(`INSERT INTO ${ref.table} SELECT (r.p).* FROM (SELECT x.row, jsonb_populate_record(NULL::${ref.table}, x.row) AS p FROM jsonb_array_elements(?::jsonb) AS x(row)) r
                  WHERE r.row->>'org_id' = ? AND (r.row->>'donor_id' IS NULL OR EXISTS (SELECT 1 FROM donors d WHERE d.id = r.row->>'donor_id' AND d.org_id = ? AND d.erased_at IS NULL))
                 ON CONFLICT DO NOTHING`, [JSON.stringify(rows), orgId, orgId]);
  }
}

module.exports = { keptPeople, namedIn, holdPeople, holdGifts, holdWithPeople, giftNow, takeOut, lowerAmounts, creditsBack, onFileAgain, fundsOnFile, beingChanged, goesWith, putBackWith };
