// server/onboard/totals.js · ONBOARD-3 item 1. "DOES THIS MATCH YOUR OLD SYSTEM?"
//
// After a new org's first donor file, before Home: what Steward read, by year.
// Each year's total and gift count are byYear.orgByYear's own (the Giving
// summary's year, shared/numbers): this file never sums a year itself, so a
// year here cannot disagree with Reports. Beside each year, an optional figure
// from the old system. Within $1 reads "Matches"; otherwise the difference is
// shown beside the facts that usually explain it, each one a computed figure
// that opens its rows:
//   · refunds dated in the year (Steward takes them off; many systems do not),
//   · soft and matching credits dated in the year (recognition, never money),
//   · pledges made in the year and not yet paid (a promise, not a gift),
//   · gifts with no date (in no year at all),
//   · rows the import set aside (never written; the import's own check page).
// Steward never says which one is the cause: it shows them and the director
// decides. "Looks right" stamps orgs.data_in_at (ONBOARD-2's data-in gate),
// stored with the figures typed, and never blocks on a mismatch.
"use strict";
const BY = require("../../shared/numbers/byYear");
const FY = require("../../shared/numbers/fiscalYear");
const { SQL, sumOf } = require("../../shared/numbers/onboardTotals");

const YEARS_SHOWN = 3;
const MATCH_CENTS = 100;   // "within $1"

const fmt = c => {
  const n = Math.abs(Math.round(Number(c) || 0));
  return `${c < 0 ? "-" : ""}$${(n / 100).toLocaleString("en-US", { minimumFractionDigits: n % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
};
const plural = (n, one, many) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? one : many}`;

// What the import set aside (never written), per donor-file import still on file.
async function setAside(query, orgId) {
  const rows = await query(`SELECT i.id, i.name, i.rows_set_aside, i.summary_json FROM imports i
     WHERE i.org_id = ? AND i.committed_at IS NOT NULL AND i.reversed_at IS NULL
       AND COALESCE(i.shape,'') NOT IN ('deposit','source','volunteers') AND COALESCE(i.rows_set_aside, 0) > 0
     ORDER BY i.committed_at`, [orgId]);
  return rows.map(r => {
    let s = {}; try { s = typeof r.summary_json === "string" ? JSON.parse(r.summary_json) : (r.summary_json || {}); } catch { s = {}; }
    // FIX-61: only money left out explains a difference; a pledge still to come and a split gift's total row are not missing money (verify.js)
    const gaps = ((s.verifyFile || {}).gaps || []), not = require("./verify").notMoneyOf(gaps);
    const cents = gaps.filter(g => !not.includes(g)).reduce((a, g) => a + (Number(g.cents) || 0), 0);
    return { importId: r.id, name: r.name, rows: Math.max(0, (Number(r.rows_set_aside) || 0) - not.filter(g => g.bucket !== "pledged").reduce((a, g) => a + (Number(g.rows) || 0), 0)), cents };
  }).filter(r => r.rows > 0);
}

// The difference between Steward's year and the figure typed (cents), in words.
function compare(stewardCents, typedCents) {
  if (typedCents == null || !Number.isFinite(Number(typedCents))) return null;
  const diff = Math.round(Number(typedCents)) - Math.round(Number(stewardCents));
  if (Math.abs(diff) <= MATCH_CENTS) return { matches: true, diffCents: diff, words: "Matches" };
  return { matches: false, diffCents: diff,
    words: `Your old system says ${fmt(typedCents)}, ${fmt(Math.abs(diff))} ${diff > 0 ? "more" : "less"} than Steward.` };
}

// "$12,400" / "12400.50" / "12,400" → cents; blank → null; anything else → NaN.
function parseTyped(v) {
  if (v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v) : NaN;
  const s = String(v).replace(/[$,\s]/g, "");
  if (!s) return null;
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return NaN;
  return Math.round(Number(s) * 100);
}

// The screen: the last three years (the org's year setting), each with its
// definition, its sources and its explanations.
async function read(query, org, today, { heavy } = {}) {
  const all = await BY.orgByYear(query, org, today, { heavy });
  const years = all.years.slice(0, YEARS_SHOWN);
  const fiscal = FY.startMonth(org) !== 1;
  const out = [];
  for (const y of years) {
    const p = { from: y.from, to: y.to };
    const [refunds, soft, pledges] = await Promise.all([sumOf(query, SQL.refunds(org.id, p)), sumOf(query, SQL.soft(org.id, p)), sumOf(query, SQL.pledges(org.id, p))]);
    const explain = [];
    if (refunds.n) explain.push({ key: "refunds", cents: refunds.cents, sentence: `${plural(refunds.n, "refund", "refunds")} came off this year in Steward (${fmt(refunds.cents)}). A system that shows gifts before refunds reads higher.`, source: { key: "onb-refunds", params: p } });
    if (soft.n) explain.push({ key: "soft", cents: soft.cents, sentence: `${plural(soft.n, "soft or matching credit", "soft or matching credits")} (${fmt(soft.cents)}) are left out: they recognize someone, they are not money in. A system that counts them reads higher.`, source: { key: "onb-soft", params: p } });
    if (pledges.n) explain.push({ key: "pledges", cents: pledges.cents, sentence: `${plural(pledges.n, "pledge", "pledges")} made this year ${pledges.n === 1 ? "is" : "are"} not yet paid (${fmt(pledges.cents)}). Steward counts a pledge when it is paid; a system that counts pledges reads higher.`, source: { key: "onb-pledges", params: p } });
    out.push({ key: y.key, label: y.label, from: y.from, to: y.to, current: !!y.current,
      cents: y.cents, giftCount: y.giftCount, sources: { total: y.sources.total, giftCount: y.sources.giftCount },
      sentence: `Every gift dated ${y.from} to ${y.to}${y.current ? " (so far)" : ""}, refunds taken off, soft and matching credits left out.`,
      explain });
  }
  const undated = await sumOf(query, SQL.undated(org.id));
  const aside = await setAside(query, org.id);
  const always = [];
  if (undated.n) always.push({ key: "undated", cents: undated.cents, sentence: `${plural(undated.n, "gift has", "gifts have")} no date (${fmt(undated.cents)}), so ${undated.n === 1 ? "it is" : "they are"} in no year.`, source: { key: "onb-undated", params: {} } });
  for (const a of aside) always.push({ key: `aside:${a.importId}`, cents: a.cents, sentence: `${plural(a.rows, "row", "rows")} of "${a.name}" ${a.rows === 1 ? "was" : "were"} set aside on import and never written${a.cents ? `; ${a.rows === 1 ? "it comes" : "together they come"} to ${fmt(a.cents)}${a.cents < 0 ? " (refunds or credits in the file)" : ""}` : ""}. This is across all years.`, open: { kind: "import", id: a.importId } });
  return { yearKind: fiscal ? "fiscal" : "calendar", years: out, always,
    sentence: fiscal ? "Your years are fiscal years, from your Settings." : "Your years are calendar years, from your Settings.",
    question: "What does your old system say?" };
}

// Due: the first donor file is in and nobody has said "Looks right" yet.
async function isDue(query, orgId) {
  const [o] = await query(`SELECT totals_due_at, data_in_at FROM orgs WHERE id = ?`, [orgId]);
  return !!(o && o.totals_due_at && !o.data_in_at);
}

// Called after every import is recorded (routes/dataHealth.afterImport, the
// spreadsheet importer's job) and after a staged import is made live. The org's
// FIRST donor file, live, with no data-in yet, makes the check due, for an org in
// onboarding by ONBOARD-2's rule (setupRoutes.inOnboarding: paper signed, a start
// link, a verbal yes, or, since ONBOARD-4, a completed close link). An org that already had a donor file (every customer
// before this build) and a self-serve trial never see it.
async function markDue(query, orgId, importId) {
  if (!orgId || !importId) return false;
  const DONOR_FILE = `i.committed_at IS NOT NULL AND i.reversed_at IS NULL AND COALESCE(i.shape,'') NOT IN ('deposit','source','volunteers')
    AND EXISTS (SELECT 1 FROM donors d WHERE d.org_id = i.org_id AND d.created_import_id = i.id AND d.deleted_at IS NULL AND d.is_sample IS NOT TRUE)`;
  const rows = await query(`UPDATE orgs o SET totals_due_at = NOW()
      WHERE o.id = ? AND o.data_in_at IS NULL AND o.totals_due_at IS NULL
        AND (o.paper_done_at IS NOT NULL
             OR EXISTS (SELECT 1 FROM start_links sl WHERE sl.org_id = o.id)
             OR EXISTS (SELECT 1 FROM org_onboarding ob WHERE ob.org_id = o.id AND ob.verbal_yes_on IS NOT NULL)
             -- ONBOARD-4: every org now signs through a close link after the call
             OR EXISTS (SELECT 1 FROM close_links cl WHERE cl.status = 'completed' AND (cl.org_id = o.id OR cl.target_org_id = o.id)))
        AND EXISTS (SELECT 1 FROM imports i WHERE i.id = ? AND i.org_id = o.id AND ${DONOR_FILE})
        AND NOT EXISTS (SELECT 1 FROM imports i WHERE i.org_id = o.id AND i.id <> ? AND i.committed_at < (SELECT committed_at FROM imports WHERE id = ?)
                         AND COALESCE(i.shape,'') NOT IN ('deposit','source','volunteers') AND i.reversed_at IS NULL)
      RETURNING o.id`, [orgId, importId, importId, importId]);
  return rows.length > 0;
}

module.exports = { read, compare, parseTyped, isDue, markDue, SQL, MATCH_CENTS, YEARS_SHOWN, fmt };
