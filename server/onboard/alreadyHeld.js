// server/onboard/alreadyHeld.js · FIX-61 item 5. THE FILE'S GIFTS THAT WERE IN STEWARD BEFORE THIS IMPORT.
//
// Importing the same files twice writes nothing, and its check page said "Your file: $6,901,325.26 · In Steward: $0.00" over
// eleven lines that differ: Steward held every one of those gifts, and the $471,000 over was the file's pledges, already here
// too. The gifts each row was matched to count on the Steward side: read from the gifts themselves, in the import's own
// transaction, and stored on the run as totals (summary_json.verifyFile.already), never as a list of twelve thousand ids.
"use strict";

const { MONEY, centsOf } = require("../../shared/numbers/money");

// { cents, gifts, people, byYear, byFund, from } or null when every gift in the file is new. `from`: the one earlier import whose
// gifts these exactly are (the same files again), so the page reads them as they stand and opens them; else null.
async function alreadyHeld(query, { orgId, importId, u, personId, dupLines }) {
  const mine = u.gifts.filter(g => dupLines.has(require("../../shared/importRowKind.js").lineKey(g)));
  if (!mine.length) return null;
  const rows = await query(`SELECT g.idempotency_key AS key, g.import_id, g.date AS day, g.amount, (${MONEY("g")}) AS money, COALESCE(f.name, '(no fund named)') AS fund
      FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id
     WHERE g.org_id = ? AND d.deleted_at IS NULL AND g.idempotency_key = ANY(?::text[])`, [orgId, mine.map(g => "sheet:" + g.rowId)]);
  const byKey = new Map(rows.map(r => [r.key, { import_id: r.import_id, year: String(r.day || "").slice(0, 4), cents: r.money ? centsOf({ amount: r.amount }) : 0, fund: r.fund }]));
  // matched on the person, the amount and the day instead of the file's own row (knownGifts.js): the same figures by definition
  const here = mine.map(g => byKey.get("sheet:" + g.rowId) || (g.alreadyHere ? { import_id: null, year: String(g.date || "").slice(0, 4), cents: g.cents, fund: String(g.fund || "").trim() || "(no fund named)" } : null)).filter(Boolean);
  const years = new Map(), funds = new Map(); let cents = 0;
  for (const r of here) {
    const c = r.cents; cents += c;
    if (Number(r.year)) years.set(Number(r.year), (years.get(Number(r.year)) || 0) + c);
    const f = funds.get(r.fund) || { name: r.fund, cents: 0, gifts: 0 }; f.cents += c; f.gifts++; funds.set(r.fund, f);
  }
  const sources = new Set(here.map(r => r.import_id));
  let from = sources.size === 1 ? [...sources][0] : null;
  // every gift of that import, and no other: one the file no longer holds means its totals are not this file's
  if (from && (await query("SELECT 1 FROM gifts WHERE org_id = ? AND import_id = ? AND NOT (COALESCE(idempotency_key, '') = ANY(?::text[])) LIMIT 1", [orgId, from, mine.map(g => "sheet:" + g.rowId)])).length) from = null;
  const [p] = await query("SELECT COUNT(*)::int AS n FROM donors WHERE org_id = ? AND id = ANY(?::text[]) AND deleted_at IS NULL AND created_import_id IS DISTINCT FROM ?", [orgId, [...new Set(personId.values())], importId]);
  return { cents, gifts: here.length, people: p ? p.n : 0, byYear: [...years].map(([year, c]) => ({ year, cents: c })), byFund: [...funds.values()], from };
}

// This import's own figures with those added, line by line.
function withAlready(held, a) {
  if (!a) return held;
  const add = (x, y, key) => { const m = new Map(); for (const r of [...(x || []), ...(y || [])]) { const k = String(r[key]).trim().toLowerCase(), t = m.get(k); m.set(k, t ? { ...t, cents: t.cents + r.cents, gifts: (t.gifts || 0) + (r.gifts || 0) } : { ...r }); } return [...m.values()]; };
  return { ...held, cents: held.cents + a.cents, gifts: held.gifts + a.gifts, people: held.people, peopleAll: held.peopleAll + (a.people || 0), byYear: add(held.byYear, a.byYear, "year"), byFund: add(held.byFund, a.byFund, "name") };
}

module.exports = { alreadyHeld, withAlready };
