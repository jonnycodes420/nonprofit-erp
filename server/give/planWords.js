// server/give/planWords.js · FIX-199. HOW A PAUSED OR STOPPED MONTHLY GIFT IS SAID, ON EVERY SCREEN THAT SHOWS ONE.
//
//   stands(orgId, ids) -> Map(plan id -> { words, skips, next, until, byDonor })
//
//   "Skipping Jan 3, next Feb 3" · "Paused by the donor until Apr 3" · "Paused until Apr 3" · "Stopped by the donor, Dec 29"
//
// Skipping is a pause that misses one charge (planDays.js pauseOf), so it is never a state a screen works out for itself. A plan
// that is running, or was stopped by somebody else, isn't in the answer, and the screen says what it always did. `orgId` may be a
// list, for a donor who gives to several. Other products reach it through server/core/runningPlans.js.
"use strict";
const { query } = require("../../db");
const DAYS = require("./planDays");
const { zonesOf } = require("../core/orgRow");
const { orgDayOf, orgToday } = require("../../shared/numbers/orgTime");

async function stands(orgId, ids) {
  const out = new Map();
  if (!ids.length) return out;
  const { displayDateShort } = await import("../../shared/displayDate.js");
  const orgs = [].concat(orgId), zones = await zonesOf(query, orgs);
  const rows = await query(`SELECT rs.id, rs.org_id, rs.status, rs.interval, rs.paused_at, rs.resume_at, rs.canceled_at, rs.created_at, rs.current_period_end,
        (SELECT l.actor FROM recurring_change_log l WHERE l.org_id = rs.org_id AND l.subscription_id = rs.id AND l.kind IN ('paused','canceled_voluntary','canceled_involuntary')
          ORDER BY l.created_at DESC, l.id DESC LIMIT 1) AS actor
      FROM recurring_subscriptions rs WHERE rs.org_id = ANY(?::text[]) AND rs.id = ANY(?::text[]) AND rs.status IN ('paused','canceled')`, [orgs, ids]);
  for (const row of rows) {
    const r = { ...row, timezone: zones.get(row.org_id) };
    const day = d => displayDateShort(d, orgToday(r)), byDonor = r.actor === "donor", by = byDonor ? " by the donor" : "";   // ORG_TZ_SEAM_OK
    if (r.status === "canceled") { if (byDonor && r.canceled_at) out.set(r.id, { words: `Stopped by the donor, ${day(orgDayOf(r.canceled_at, r))}`, byDonor }); continue; }
    const p = DAYS.pauseOf(r, DAYS.fromRow(r), r);
    if (p.skips) out.set(r.id, { ...p, byDonor, words: `Skipping ${day(p.skips)}, next ${day(p.next)}` });
    else if (p.until || byDonor) out.set(r.id, { ...p, byDonor, words: `Paused${by}${p.until ? ` until ${day(p.until)}` : ""}` });
  }
  return out;
}

module.exports = { stands };
