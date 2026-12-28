// shared/numbers/records.js · PRICING-2 item 2. THE RECORD COUNT, COMPUTED ONCE.
//
// A Steward price is set by records. Billing, the band check, /ops and the
// census read this one count, and every screen that shows it shows SENTENCE
// beside it. Before PRICING-2 the count was hand-written SQL in
// server/billing/recordBands.js that counted any gift row ever, so a person whose
// only row was a $0 pledge payment, a soft credit or a refund, or who last
// gave ten years ago, counted as a record.
//
// A record is a person (households.js PERSON: not deleted, not sample data,
// not erased) with at least one gift (money.js GIFT: hard credit above $0,
// not refunded in full, already dated) IN THE LAST 24 MONTHS (Jonathan,
// 29 Nov 2026). The window is the org's own days: it opens on the org's
// today minus 24 months, in the org's time zone, and that day counts. On
// 29 Nov 2026 a gift dated 29 Nov 2024 counts and one dated 28 Nov 2024 does
// not. A month without the day (24 months before 29 Feb) opens on its last
// day (Postgres's month arithmetic). Organizations are people here (one
// person record). Volunteers, guests and contacts with no gift never count.
"use strict";
const { PERSON } = require("./households");
const { GIFT } = require("./money");
const orgTime = require("./orgTime");

const MONTHS = 24;
const SENTENCE = "A record is a person or organization with at least one gift in the last 24 months. Volunteers, guests and contacts with no gift in that time don't count.";

// SQL: the first day of the window, YYYY-MM-DD, for an org id expression.
const SINCE = orgIdSql => `to_char((${orgTime.orgTodaySql(orgTime.orgTzSql(orgIdSql))} - INTERVAL '${MONTHS} months')::date, 'YYYY-MM-DD')`;

// SQL: person `d` is a record, given the window's first day as SQL `since`.
const RECORD = (d = "d", since = SINCE(`${d}.org_id`)) => `(${PERSON(d)} AND EXISTS (SELECT 1 FROM gifts g
    WHERE g.org_id = ${d}.org_id AND g.donor_id = ${d}.id AND ${GIFT("g")} AND LEFT(g.date, 10) >= ${since}))`;

// One statement for many orgs: the window is worked out once per org, never per row.
// FIX-62: it reads each org's gifts ONCE and finds each giver by id. It used to ask, person by person,
// whether they had a gift (RECORD). With no statistics on gifts yet (a new database), or ones from when few
// were on file, Postgres answered each by rereading the whole org's gifts: 10 to 18 s at 10,000 people,
// past the 10 s limit, so Billing had no count.
// `IS TRUE` keeps the org test off an index, so the giver is always found by id.
const COUNTS_SQL = `WITH w AS MATERIALIZED (SELECT o.id, ${SINCE("o.id")} AS since FROM orgs o WHERE o.id = ANY(?))
  SELECT w.id AS org_id, COUNT(DISTINCT d.id)::int AS c
    FROM w JOIN gifts g ON g.org_id = w.id AND ${GIFT("g")} AND LEFT(g.date, 10) >= w.since
           JOIN donors d ON d.id = g.donor_id AND (d.org_id = w.id) IS TRUE AND ${PERSON("d")}
   GROUP BY w.id`;

// Many orgs at once (/ops, the census): { [orgId]: count }.
async function countRecordsFor(query, orgIds) {
  const ids = [...new Set((orgIds || []).filter(Boolean))];
  if (!ids.length) return {};
  const out = Object.fromEntries(ids.map(id => [id, 0]));
  for (const r of await query(COUNTS_SQL, [ids])) out[r.org_id] = Number(r.c) || 0;
  return out;
}

async function countRecords(query, orgId) {
  return (await countRecordsFor(query, [orgId]))[orgId] || 0;
}

module.exports = { MONTHS, SENTENCE, SINCE, RECORD, COUNTS_SQL, countRecords, countRecordsFor };
