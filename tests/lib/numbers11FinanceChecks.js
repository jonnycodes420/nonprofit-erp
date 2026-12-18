// tests/lib/numbers11FinanceChecks.js · NUMBERS-11 item 3 (W-1128-Finance-01 and -02). THE BUCKETS FOOT, AND ONE DONOR COUNT.
//
// numbers11 F3, inside assertSurfacesAgree:
//   · Finance's Posted + Waiting to post + History only, plus each named "not in a bucket" part, is every gift
//     on file, against a count worked from the rows here (a hard-credit row above $0), never the app's SQL.
//     Each part foots to its rows from the rows here too.
//   · the Annual report's donors for its year = Year over year's donors for the same span, and both = the rows
//     here (a person not erased with a gift above $0 in the span not refunded in full).
// FIX-66: "scheduled for a later date" is a gift received after today, by its scheduled day or its own date, whichever
// door wrote it (shared/numbers/scheduled.js RECEIVED_ON).
// HOW IT GOES RED ON MAIN: /finance/summary has no `foot`, so the buckets fall short of the rows by every gift
// refunded in full, scheduled for later, or of a person in Trash; and Year over year counts a person whose only
// gift in the span was refunded in full, so its donors are one above the Annual report's.
"use strict";
const CREDIT = "LOWER(TRIM(COALESCE(g.type, ''))) IN ('soft credit','soft-credit','soft_credit','matching gift credit','matched gift credit','hard credit reversal')";

async function numbers11FinanceChecks({ orgId, get, q, agree, skip }) {
  if (skip && skip.has("numbers11finance")) return;
  const sum = await get("/finance/summary").catch(() => null);
  const ls = sum && sum.ledgerStatus;
  if (ls && ls.all && ls.all.count > 0) {
    const [t] = await q(
      `SELECT COUNT(*) FILTER (WHERE g.amount > 0)::int AS on_file,
              COUNT(*) FILTER (WHERE g.amount > 0 AND d.deleted_at IS NOT NULL)::int AS trash,
              COUNT(*) FILTER (WHERE g.amount > 0 AND d.deleted_at IS NULL AND GREATEST(COALESCE(g.scheduled_on, ''), COALESCE(LEFT(g.date, 10), '')) > (NOW() AT TIME ZONE COALESCE(o.timezone, 'America/New_York'))::date::text)::int AS scheduled,
              COUNT(*) FILTER (WHERE g.amount > 0 AND d.deleted_at IS NULL AND g.refunded_in_full IS TRUE
                               AND NOT (GREATEST(COALESCE(g.scheduled_on, ''), COALESCE(LEFT(g.date, 10), '')) > (NOW() AT TIME ZONE COALESCE(o.timezone, 'America/New_York'))::date::text))::int AS refunded
         FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id JOIN orgs o ON o.id = g.org_id
        WHERE g.org_id = $1 AND NOT (${CREDIT})`, [orgId]);
    const foot = ls.foot || {};
    const part = k => ((foot.parts || []).find(p => p.kind === k) || { n: 0 }).n;
    const buckets = (ls.posted.count || 0) + (ls.waiting.count || 0) + (ls.history.count || 0);
    agree("numbers11 Finance: Posted + Waiting + History + not in a bucket = every gift on file",
      [["the rows (hard-credit rows above $0)", t.on_file], ["Finance's three buckets and the parts beside them", buckets + (foot.parts || []).reduce((s, p) => s + (p.n || 0), 0)],
       ["Finance's stated gifts on file", foot.onFile]]);
    agree("numbers11 Finance: the three buckets = the stated gifts in a bucket", [["the buckets added", buckets], ["Finance's foot line", foot.inBuckets]]);
    for (const [k, w] of [["refunded", "refunded in full"], ["scheduled", "scheduled for a later date"], ["trash", "of people in Trash"]])
      agree(`numbers11 Finance: not in a bucket, ${w}`, [["the rows", t[k]], ["Finance", part(k)]]);
    for (const k of ["posted", "waiting", "history"])
      agree(`numbers11 Finance: ${k}'s sentence says what it leaves out`, [["expected", "says"], ["its sentence", /Not in it:/.test(ls[k].sentence || "") ? "says" : "silent"]]);
  }
  // One donor count: the Annual report's year against Year over year's row for the same span.
  const an = await get("/reports/annual").catch(() => null);
  const yo = await get("/reports/year-over-year").catch(() => null);
  if (an && an.span && yo && Array.isArray(yo.years)) {
    const row = yo.years.find(r => r.from === an.span.from);
    if (row && row.to === an.span.to) {
      const [t] = await q(
        `SELECT COUNT(DISTINCT g.donor_id)::int AS n FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
          WHERE g.org_id = $1 AND d.deleted_at IS NULL AND d.erased_at IS NULL AND NOT (${CREDIT})
            AND g.amount > 0 AND g.refunded_in_full IS NOT TRUE AND LEFT(g.date, 10) >= $2 AND LEFT(g.date, 10) <= $3
            AND (g.scheduled_on IS NULL OR g.scheduled_on <= $3)`, [orgId, an.span.from, an.span.to]);
      agree(`numbers11 Reports: donors ${an.span.from} to ${an.span.to}`, [["the rows", t.n], ["the Annual report", an.uniqueDonors], ["Year over year", row.donors]]);
    }
  }
}

// §N11C, real-shaped's fixture step (REAL_SHAPED_ONLY=N11C), the shapes the fleet saw, built in a fresh org:
//   five gifts in the fiscal year to four people: one refunded in full (the person's only gift), one scheduled
//   for next month, one of a person then moved to Trash; and two funds in two spellings ("Scholarship Fund",
//   "Scholarships").
// HOW IT GOES RED ON MAIN: Finance's buckets say 2 gifts with nothing beside them (5 on file); Year over year
// says 3 donors for the year against the Annual report's 2; and the near-duplicate list is empty, because
// "scholarship" and "scholarships" are different keys.
async function n11Finance({ ok, api, q, freshOrg, surfaces }) {
  const ORG = "org_n11fin";
  const tok = await freshOrg(ORG, "Numbers-11 finance (test)");
  const { civilDay, dayOffset } = require("../clock");
  const today = civilDay(), later = dayOffset(35);
  await q(`UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":1}' WHERE id = $1`, [ORG]);
  const sch = (await api("POST", "/finance/funds", tok, { name: "Scholarship Fund", restricted: true })).body || {};
  const sch2 = (await api("POST", "/finance/funds", tok, { name: "Scholarships", restricted: true })).body || {};
  const person = async name => ((await api("POST", "/donors", tok, { name, email: `${name.split(" ")[0].toLowerCase()}@n11c.invalid` })).body || {}).id;
  const give = async (id, body) => { const r = await api("POST", `/donors/${id}/gifts`, tok, { type: "one-time", date: today, ...body }); return (r.body && r.body.gift) || {}; };
  const [a, b, c, e] = [await person("Orla Brindlecombe"), await person("Pell Ashgrove"), await person("Quill Dunmarrow"), await person("Rook Tamberlane")];
  await give(a, { amount: "100.00", fundId: sch.id });
  await give(a, { amount: "40.00", fundId: sch2.id });
  const refunded = await give(b, { amount: "75.00" });
  const rf = await api("POST", `/gifts/${refunded.id}/refund`, tok, { amount: "75.00", reason: "Given twice by mistake" });
  await give(c, { amount: "250.00", date: later });
  await give(e, { amount: "60.00" });
  const tr = await api("DELETE", `/donors/${e}`, tok);
  ok("§N11C the fixture: five gifts, one refunded in full, one scheduled, one of a person in Trash", rf.status === 201 && tr.status === 200, JSON.stringify([rf.status, rf.body, tr.status]).slice(0, 300));

  const ls = ((await api("GET", "/finance/summary", tok)).body || {}).ledgerStatus || {};
  const foot = ls.foot || {};
  const part = k => ((foot.parts || []).find(p => p.kind === k) || { n: -1 }).n;
  const inB = (ls.posted || {}).count + (ls.waiting || {}).count + (ls.history || {}).count;
  ok("§N11C Finance: the buckets hold 2 gifts, and beside them 1 refunded in full, 1 scheduled, 1 of a person in Trash: 5 gifts on file",
    inB === 2 && foot.inBuckets === 2 && part("refunded") === 1 && part("scheduled") === 1 && part("trash") === 1 && foot.onFile === 5, JSON.stringify([inB, foot]));
  ok("§N11C Finance: the foot line says it in words", /^Posted, Waiting to post and History only hold 2 gifts\. Not in a bucket: 1 gift refunded in full/.test(foot.sentence || "") && /5 gifts on file\.$/.test(foot.sentence || ""), foot.sentence);
  ok("§N11C Finance: each bucket's sentence says what it leaves out", ["posted", "waiting", "history"].every(k => /Not in it: gifts refunded in full/.test((ls[k] || {}).sentence || "")),
    JSON.stringify(["posted", "waiting", "history"].map(k => (ls[k] || {}).sentence)));
  for (const k of ["refunded", "scheduled", "trash"]) {
    const o = await api("GET", `/figures/ledger-outside/rows?kind=${k}&measure=count`, tok);
    ok(`§N11C Finance: "${k}" opens its one gift`, o.status === 200 && ((o.body || {}).rows || []).length === 1, JSON.stringify([o.status, o.body]).slice(0, 300));
  }

  const an = (await api("GET", "/reports/annual", tok)).body || {};
  const yo = (await api("GET", "/reports/year-over-year", tok)).body || {};
  const row = (yo.years || []).find(r => r.from === (an.span || {}).from) || {};
  ok("§N11C Reports: the Annual report and Year over year both say 1 donor this year (the refunded gift makes nobody a donor; a scheduled one is not here yet)",
    an.uniqueDonors === 1 && row.donors === 1, JSON.stringify([an.uniqueDonors, row.donors, an.span]));

  const near = (await api("GET", "/finance/funds/near-duplicates", tok)).body || {};
  const live = await q("SELECT id FROM fin_funds WHERE org_id = $1 AND retired_at IS NULL AND id = ANY($2::text[])", [ORG, [sch.id, sch2.id]]);
  const g = (near.groups || [])[0] || {};
  ok("§N11C Finance offers \"Scholarship Fund\" and \"Scholarships\" once as a merge, keeper first, and merges nothing by itself",
    (near.groups || []).length === 1 && g.keeperId === sch.id && (g.mergeIds || []).join() === sch2.id
    && live.length === 2, JSON.stringify([near, live]));
  await surfaces(ORG, { token: tok, step: "N11C", only: ["numbers11finance"] });
}

module.exports = { numbers11FinanceChecks, n11Finance };
