// tests/lib/yearend1Agree.js · YEAREND-1 item 4. THE STATEMENTS LEG OF THE TRUTH CHECK.
//
// For the calendar year statements are for right now (GET /receipts/year-end/ready):
//   · how many people get one = the people the org's rows say gave money in it, net of refunds;
//   · for up to eight of them (every one with a refund or a credit first, then the largest): what their statement says
//     they gave = its own lines added up = the gift rows typed into the database, and the paper's deductible total = its
//     lines' added up, never more than was given.
// YEAREND-1b: property (in-kind, stock) is described with no value, so it is in no total; someone whose property nobody
// described waits for it, and is not counted.
// The expected figures are written out here in SQL, with no app code: hard credit only, no sample, no lost dispute.
"use strict";

async function yearend1Agree({ orgId, get, q, agree, diffs, skip }) {
  if (skip && skip.has("statements")) return;
  const r = await get("/receipts/year-end/ready").catch(() => null);
  if (!r || !r.year) return;
  const money = c => `$${(Number(c) / 100).toFixed(2)}`, cents = v => Math.round(Number(v || 0) * 100);
  const off = a => `(COALESCE(${a}.type,'') ~* '^\\s*(soft[ _-]?credit|match(ing|ed) gift credit|hard credit reversal)\\s*$' OR COALESCE(${a}.is_sample,false) OR COALESCE(${a}.dispute_status,'') = 'lost'
    OR (${a}.amount_asked_at IS NOT NULL AND ${a}.amount_confirmed_at IS NULL))`;   // FIX-70 item 5: nobody has confirmed its amount, so no statement says it
  const kind = a => `LOWER(TRIM(COALESCE(${a}.type,'')))`, stock = a => `${kind(a)} IN ('stock','securities','shares')`;
  const prop = a => `(${stock(a)} OR ${kind(a)} IN ('in_kind','in-kind','in kind','inkind','gik'))`;
  const held = `(${prop("g")} AND g.amount > COALESCE((SELECT -SUM(b.amount) FROM gifts b WHERE b.org_id = g.org_id AND b.refund_of = g.id AND LEFT(b.date::text,4) = LEFT(g.date::text,4)), 0))`;
  const bare = `(COALESCE(TRIM(g.property_description),'') = '' AND COALESCE(TRIM(g.notes),'') = '' AND NOT (${stock("g")} AND (COALESCE(g.stock_shares,0) > 0 OR COALESCE(TRIM(g.stock_ticker),'') <> '')))`;
  const cash = `SUM(CASE WHEN ${prop("g")} OR (o.id IS NOT NULL AND ${prop("o")}) THEN 0 ELSE ROUND(g.amount * 100) END)`;
  const want = await q(`SELECT d.id, d.name, d.household_id, ${cash}::bigint AS c, BOOL_OR(g.refund_of IS NOT NULL) AS odd
      FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id LEFT JOIN gifts o ON o.id = g.refund_of AND o.org_id = g.org_id
     WHERE g.org_id = $1 AND g.date >= $2 AND g.date <= $3 AND NOT ${off("g")} AND (o.id IS NULL OR NOT ${off("o")})
       AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.deceased IS NOT TRUE AND COALESCE(d.kind,'') <> 'anonymous'
     GROUP BY d.id HAVING (${cash} > 0 OR BOOL_OR(${held})) AND NOT BOOL_OR(${held} AND ${bare}) ORDER BY odd DESC, c DESC, d.id`, [orgId, `${r.year}-01-01`, `${r.year}-12-31`]);
  agree(`statements ${r.year}: people who get one`, [["the gift rows", want.length], ["the readiness card", r.people]]);
  for (const w of want.slice(0, 8)) {
    const p = await get(`/receipts/year-end/preview?year=${r.year}&donorId=${encodeURIComponent(w.id)}`).catch(() => null);
    if (!p || !p.lines) { diffs.push(`statements: ${w.name} gave ${money(w.c)} in ${r.year} and has no statement to preview: ${JSON.stringify(p).slice(0, 160)}`); continue; }
    const mine = p.household ? p.lines.filter(l => l.giver === w.name) : p.lines;
    const twins = p.household && want.filter(x => x.household_id === w.household_id && x.name === w.name).length > 1;   // two of one name: their lines can't be told apart
    if (!twins) agree(`statements: ${w.name}, given in ${r.year}`, [["the gift rows", Number(w.c)], ["their statement's lines", mine.reduce((n, l) => n + cents(l.amount), 0)]], money);
    agree(`statements: ${p.name}, the statement's own total`, [["its lines", p.lines.reduce((n, l) => n + cents(l.amount), 0)], ["its total", p.givenCents]], money);
    agree(`statements: ${p.name}, the deductible total`, [["its lines", p.lines.reduce((n, l) => n + cents(l.deductibleAmount), 0)], ["its total", p.deductibleCents]], money);
    // FIX-180: an IRA's, a fund's or a workplace program's gift is never deductible here, so the most that can be is what was given less all
    // of those, after their refunds. (Net below zero, an earlier year's gift sent back this year, it lowers what was given and nothing deductible.)
    const cap = p.givenCents - p.lines.reduce((n, l) => n + (l.elsewhere ? cents(l.amount) : 0), 0);
    if (p.deductibleCents > cap || p.deductibleCents < 0) diffs.push(`statements: ${p.name}: deductible ${money(p.deductibleCents)} of ${money(p.givenCents)} given`);
  }
  await taxReceiptsAgree({ orgId, get, q, agree, diffs, money, year: r.year });
}

// YEAREND-2 · THE TAX RECEIPTS PAGE FOOTS. The newest finished run for the year: the lines Beside the books add up to the
// difference it states, each line's rows add up to the line, the giving beside them is the gift rows, and the money of
// people since erased is one figure: the gift rows', the reconciliation's and Left out's. Nobody in Trash is in it.
async function taxReceiptsAgree({ orgId, get, q, agree, diffs, money, year }) {
  const h = await get(`/receipts/year-end/runs?year=${year}`).catch(() => null), run = ((h && h.runs) || []).find(x => x.status === "done");
  if (!run) return;
  const v = await get(`/receipts/year-end/runs/${run.id}`).catch(() => null), b = v && v.books;
  if (!b) { diffs.push(`Tax Receipts: the ${year} run has no books beside it`); return; }
  const sum = a => (a || []).reduce((n, x) => n + x.cents, 0);
  const credit = `COALESCE(g.type,'') ~* '^\\s*(soft[ _-]?credit|match(ing|ed) gift credit|hard credit reversal)\\s*$'`;
  const [w] = await q(`SELECT COALESCE(SUM(ROUND(g.amount * 100)) FILTER (WHERE d.erased_at IS NULL),0)::bigint AS given, COALESCE(SUM(ROUND(g.amount * 100)) FILTER (WHERE d.erased_at IS NOT NULL),0)::bigint AS erased
      FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
     WHERE g.org_id = $1 AND g.date >= $2 AND g.date <= LEAST($3, $4) AND d.deleted_at IS NULL AND NOT ${credit} AND NOT (g.amount_asked_at IS NOT NULL AND g.amount_confirmed_at IS NULL)`, [orgId, `${year}-01-01`, `${year}-12-31`, require("../clock").civilDay()]);
  agree(`Tax Receipts ${year}: all giving beside the statements`, [["the gift rows", Number(w.given)], ["Beside the books", b.givenCents]], money);
  agree(`Tax Receipts ${year}: the difference`, [["giving less the statements", b.givenCents - v.cents], ["the lines added up", sum(b.lines)]], money);
  for (const l of b.lines) if (l.key !== "unexplained") agree(`Tax Receipts ${year}: the "${l.key}" line`, [["the line", l.cents], ["its rows", sum(l.rows) + (l.rest ? l.rest.cents : 0)]], money);
  // FIX-66: an erased person's gifts are in no total, so the giving above leaves them out and Beside the books has no line
  // for them; Left out, and why still says what they gave (on Finance's erased line).
  agree(`Tax Receipts ${year}: money from people since erased`, [["the gift rows", Number(w.erased)], ["Left out, and why", sum(v.leftOut.filter(x => x.reason === "erased"))]], money);
  agree(`Tax Receipts ${year}: no erased line beside the books`, [["expected", 0], ["Beside the books", sum(b.lines.filter(l => l.key === "erased"))]], money);
}

module.exports = { yearend1Agree, taxReceiptsAgree };
