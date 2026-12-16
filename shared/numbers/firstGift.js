// shared/numbers/firstGift.js · NUMBERS-3. A PERSON'S FIRST GIFT, AND FIRST-TIME IN A YEAR.
//
// The first gift is the earliest dated gift (money above zero, money.js) or
// the old system's first gift (IMPORTED_FIRST: its first gift date, or its
// last when it gave only that), whichever is earlier. Imported history is
// giving, so a person whose old system says they gave in 2019 is not
// first-time when their first gift in Steward lands this year. A soft or
// matching credit row is recognition, never a gift, so it is never anyone's
// first gift (NUMBERS-4: seed 695574508 found the checker's key counting one).
// First-time in a span: the first gift falls inside it.
//
// NUMBERS-4: every place that says it reads this file: "Donor since" and the
// stored first_gift_date (donorSummary.js), the lifecycle tags and so the
// Donors filters and groups (donorStatus.statusSql), the `givers` source
// (first: new), the calls list and the groups' first-gift rule.
"use strict";
const { GIFT, LIVE } = require("./money");

// FIX-49 · THE OLD SYSTEM'S FIRST GIFT. The file's first gift date when it
// gave one; when it gave only a last gift date, that date, because the person
// was already a donor on it (a file that gave no dates at all says nothing,
// and the day of the import is not a gift, so imported_through is never used
// here). Text, as stored.
const IMPORTED_FIRST = (a = "d") => `COALESCE(NULLIF(${a}.imported_first_gift_date, ''), NULLIF(${a}.imported_last_gift_date, ''))`;

// SQL aggregate over gift rows `g` already narrowed to one person: their first
// dated gift on file (YYYY-MM-DD), or NULL.
const FIRST_ON_FILE_AGG = (g = "g") => `MIN(LEFT(${g}.date, 10)) FILTER (WHERE ${g}.date IS NOT NULL AND ${GIFT(g)})`;
// NUMBERS-5: which gift is the first on a day with more than one, the last
// gift's order turned round (lastGift.js): the one recorded first, then the
// larger, then the one higher up its file (gifts.import_row), and the id only
// for rows the same in every way a person can see. One import writes every
// row with one created_at, so two gifts on a first day from one file were
// picked by a random id, run to run.
const FIRST_GIFT_ORDER = "g.date ASC NULLS LAST, g.created_at ASC, g.amount DESC, g.import_row ASC NULLS LAST, g.id ASC";

// SQL: the earlier of the first gift on file and the old system's (either may be NULL).
const EARLIER = (onFile, imported) => `LEAST(${onFile}, LEFT(${imported}, 10))`;

// SQL: person `d`'s first gift date (YYYY-MM-DD), or NULL.
const FIRST_DATE = (d = "d") => EARLIER(`(SELECT ${FIRST_ON_FILE_AGG("fg")} FROM gifts fg WHERE fg.org_id = ${d}.org_id AND fg.donor_id = ${d}.id)`, IMPORTED_FIRST(d));

// Each person's first gift date: Map id -> date or null.
async function firstDates(query, orgId, ids) {
  if (!ids || !ids.length) return new Map();
  const rows = await query(`SELECT d.id, ${FIRST_DATE("d")} AS first FROM donors d WHERE d.org_id = ? AND d.id = ANY(?::text[])`, [orgId, ids]);
  return new Map(rows.map(r => [r.id, r.first ? String(r.first).slice(0, 10) : null]));
}

// ATLAS-26 · THE PEOPLE WHOSE FIRST GIFT FALLS IN A SPAN. Reports' "First-time givers this year" and the first-time
// answer in Ask and Atlas are this one count. It reads the stored first_gift_date, which donorSummary.js keeps by
// the rule above, so a first gift an old system stated counts with no gift row in Steward.
async function firstTimePeople(query, orgId, span) {
  return query(`SELECT d.id AS donor_id, d.name, LEFT(d.first_gift_date, 10) AS first FROM donors d
                 WHERE d.org_id = ? AND ${LIVE("d")} AND d.erased_at IS NULL AND d.is_sample IS NOT TRUE AND NULLIF(d.first_gift_date, '') IS NOT NULL
                   AND LEFT(d.first_gift_date, 10) >= ? AND LEFT(d.first_gift_date, 10) <= ? ORDER BY d.id`, [orgId, span.from, span.to]);
}

// The same rule over rows already read.
function firstOf(rows, importedFirst = null) {
  const { isGift } = require("./money");
  const ds = (rows || []).filter(r => r.date && isGift(r)).map(r => String(r.date).slice(0, 10)).sort();
  const imp = importedFirst ? String(importedFirst).slice(0, 10) : null;
  return [ds[0], imp].filter(Boolean).sort()[0] || null;
}
const isFirstTimeIn = (first, span) => !!first && first >= span.from && first <= span.to;

module.exports = { IMPORTED_FIRST, FIRST_ON_FILE_AGG, FIRST_GIFT_ORDER, EARLIER, FIRST_DATE, firstDates, firstTimePeople, firstOf, isFirstTimeIn };
