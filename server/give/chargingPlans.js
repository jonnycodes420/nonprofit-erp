// server/give/chargingPlans.js · FIX-302. THE MONTHLY OR YEARLY CARD GIFTS STILL RUNNING ON ONE PERSON, IN WORDS.
//
// Marking a death stops no gift: the family may want it kept, and stopping it is a person's to do. Steward says it is
// running, in the box before she marks, in the sentence after, in one task and on the profile, all from here.
"use strict";
const { query } = require("../../db");
const { orgDayOf, orgToday } = require("../../shared/numbers/orgTime");

const longDay = d => new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

// A payment that failed and is being retried is still running; so is a paused gift, which starts again.
const RUNNING = ["active", "recovered", "past_due", "recovering", "paused"];

async function chargingPlans(orgId, donorId, tz) {
  const rows = await query(`SELECT id, ROUND(amount * 100)::int AS cents, interval, status, current_period_end, resume_at
      FROM recurring_subscriptions WHERE org_id = ? AND donor_id = ? AND status = ANY(?::text[]) ORDER BY created_at, id`, [orgId, donorId, RUNNING]);
  if (!rows.length) return [];
  const { displayDayLong } = await import("../../shared/displayDate.js");
  const today = orgToday(tz);   // ORG_TZ_SEAM_OK
  const day = v => (v ? orgDayOf(new Date(v), tz) : null);   // ORG_TZ_SEAM_OK
  return rows.map(r => {
    const amount = `$${(r.cents / 100).toLocaleString("en-US", r.cents % 100 ? { minimumFractionDigits: 2 } : {})}`;
    const gift = `${amount} ${r.interval === "year" ? "yearly" : "monthly"} gift`;
    const paused = r.status === "paused", next = paused ? null : day(r.current_period_end), resume = paused ? day(r.resume_at) : null;
    const state = !paused ? "is still running" : resume ? `is paused and starts again on ${displayDayLong(resume)}` : "is paused";
    // A payment that failed is retried before the period ends, so the period's end is not the next charge.
    const failed = r.status === "past_due" || r.status === "recovering";
    return { id: r.id, gift, state, paused, nextSentence: failed ? "The last payment failed and is being tried again." : next && next >= today ? `The next charge is ${longDay(next)}.` : "" };
  });
}

require("../core/afterDeath").on({ chargingPlans });
module.exports = { chargingPlans };
