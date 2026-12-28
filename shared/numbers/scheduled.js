// shared/numbers/scheduled.js · TRUTH-6 (W-1110-Finance-25, W-1109-Finance-15). A GIFT DATED AFTER TODAY IS SCHEDULED.
//
// The fleet found one kind of gift handled two ways: a postdated check typed
// in by hand counted in Lifetime and showed as the Last gift the day it was
// entered, while an import set the same gift aside, so a 1,000-row file came
// in short exactly its 76 future-dated rows and never footed.
//
// The rule (the way Bloomerang and Raiser's Edge keep a postdated check), one
// for every door: a gift recorded with a date after the org's today is stored
// as SCHEDULED (gifts.scheduled_on = that day). It is on file and listed
// ("Scheduled, Dec 15") on the profile and in a Scheduled row on reports, and
// it is in no total, count, Lifetime, Last gift or year until its day comes.
// On its day it counts like any other gift, with no job to run: the rule
// reads the org's today each time.
//
// money.js MONEY and GIFT read DUE, so every total and count in Steward that
// goes through them leaves a scheduled gift out until its day.
"use strict";
const orgTime = require("./orgTime");

// SQL: the org's today, YYYY-MM-DD, for gift row `g`'s org.
const ORG_TODAY = (g = "g") => `to_char(${orgTime.orgTodaySql(orgTime.orgTzSql(`${g}.org_id`))}, 'YYYY-MM-DD')`;
// SQL: gift row `g` counts today: it is not scheduled, or its day has come.
// The CASE keeps the org lookup off every ordinary row.
// FIX-66 item 1: the day is the later of scheduled_on and the gift's own date, so a gift dated after today waits for its
// day whatever door wrote it (a Dec 31 gift typed on Dec 18 was in December's received total when its door left
// scheduled_on empty). The first branch keeps the org lookup off every row dated before yesterday in UTC, which is
// before today in every zone.
const ISO_DAY = d => `(CASE WHEN ${d} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN LEFT(${d}, 10) ELSE '' END)`;
const RECEIVED_ON = (g = "g") => `GREATEST(COALESCE(${g}.scheduled_on, ''), ${ISO_DAY(`${g}.date`)})`;
// The fast path compares the stored text (an ISO day, or one with a time after it, sorts by its day) with no regex:
// 5x cheaper over every gift; a row near today, scheduled or not ISO takes the exact path below.
const DUE = (g = "g") => `(CASE WHEN ${g}.scheduled_on IS NULL AND (${g}.date IS NULL OR ${g}.date < (SELECT to_char((NOW() AT TIME ZONE 'UTC')::date - 1, 'YYYY-MM-DD')))
    THEN TRUE ELSE ${RECEIVED_ON(g)} <= ${ORG_TODAY(g)} END)`;
// SQL: gift row `g` is scheduled and its day has not come.
const SCHEDULED = (g = "g") => `(NOT ${DUE(g)})`;

// JS: the scheduled_on a new gift dated `date` is stored with, given the org's today.
const scheduledOn = (date, today) => {
  const d = String(date || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && today && d > String(today).slice(0, 10) ? d : null;
};
// JS: a row already read ({ scheduled_on | scheduledOn }) is scheduled on `today`.
const isScheduled = (r, today) => {
  const s = r && (r.scheduled_on ?? r.scheduledOn);
  if (!s) return false;
  return today ? String(s).slice(0, 10) > String(today).slice(0, 10) : r.scheduled === true;
};

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// "Scheduled, Dec 15" (the year said only when it is not this one).
function scheduledLabel(date, today = null) {
  const d = String(date || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return "Scheduled";
  const yr = today && String(today).slice(0, 4) !== d.slice(0, 4) ? `, ${d.slice(0, 4)}` : "";
  return `Scheduled, ${MON[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}${yr}`;
}

// "Jan 1, 2031", always with its year.
const dayWords = d => { const x = String(d || "").slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(x) ? `${MON[Number(x.slice(5, 7)) - 1]} ${Number(x.slice(8, 10))}, ${x.slice(0, 4)}` : "after today"; };
const spanWords = (first, last) => !last || String(first).slice(0, 10) === String(last).slice(0, 10) ? `dated after today (${dayWords(first)})` : `dated after today (from ${dayWords(first)} to ${dayWords(last)})`;

const SENTENCE = "A gift dated after today is scheduled: it is on file and listed as Scheduled, and it counts in no total, count, Lifetime or Last gift until its date.";

// The scheduled gifts in a set of gift rows, as one line a report shows:
// { n, cents, sentence } or null.
async function scheduledLine(query, orgId, { donorId = null } = {}) {
  const rows = await query(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(ROUND(g.amount * 100)), 0)::bigint AS cents, MIN(${RECEIVED_ON("g")}) AS next, MAX(${RECEIVED_ON("g")}) AS last
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND d.deleted_at IS NULL AND ${SCHEDULED("g")}${donorId ? " AND g.donor_id = ?" : ""}`,
    donorId ? [orgId, donorId] : [orgId]);
  const r = rows[0] || {};
  const n = Number(r.n) || 0, cents = Number(r.cents) || 0;
  if (!n) return null;
  const usd = "$" + (cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
  return { n, cents, next: r.next, label: "Scheduled",
    // IMPORT-11: the real dates, with their years ("dated after today (Jan 1, 2031)"; "(from Mar 1, 2027 to Jan 1, 2031)"),
    // never "the next Jan 1" for a gift five years out
    sentence: `Scheduled: ${n} ${n === 1 ? "gift" : "gifts"}, ${usd}, ${spanWords(r.next, r.last)}. ${n === 1 ? "It counts" : "They count"} on ${n === 1 ? "its" : "their"} date, not before.` };
}

// The dollars each import run brought in as scheduled (dated after the day it
// ran), from its own gifts: Map importId -> cents. The import's footing says
// "imported $X + scheduled $Y" from this (server/imports/footing.js).
async function scheduledByImport(query, orgId, ids) {
  if (!ids || !ids.length) return new Map();
  const rows = await query(`SELECT import_id, COALESCE(SUM(ROUND(amount * 100)), 0)::bigint AS cents FROM gifts
                             WHERE org_id = ? AND import_id = ANY(?::text[]) AND scheduled_on IS NOT NULL GROUP BY import_id`, [orgId, ids]);
  return new Map(rows.map(r => [r.import_id, Number(r.cents) || 0]));
}

// NUMBERS-10 item 6: one import's own gifts stored as scheduled (not a pledge's payment): { n, cents },
// for the headline that foots the file (shared/importHeadline.js).
async function scheduledOfImport(query, orgId, importId) {
  const [r] = await query(`SELECT COUNT(*)::int AS n, COALESCE(SUM(ROUND(amount * 100)), 0)::bigint AS cents FROM gifts
                            WHERE org_id = ? AND import_id = ? AND scheduled_on IS NOT NULL AND pledge_id IS NULL`, [orgId, importId]);
  return { n: Number(r && r.n) || 0, cents: Number(r && r.cents) || 0 };
}

module.exports = { RECEIVED_ON, ISO_DAY, dayWords, scheduledOfImport, spanWords, scheduledByImport, ORG_TODAY, DUE, SCHEDULED, scheduledOn, isScheduled, scheduledLabel, scheduledLine, SENTENCE };
