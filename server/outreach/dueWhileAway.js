// server/outreach/dueWhileAway.js · FIX-272. WHAT CAME DUE WHILE ITS GIFT WAS AWAY WAITS FOR A PERSON.
//
// A deleted gift can be put back for weeks. Its journey and emails go on then, and every email whose day had passed went by itself the
// next morning. So giftStarts.js putBack writes on both how long they were away (`late_until`), and an email due by then becomes a draft.
// One not due yet goes as usual.
//
// Away means a sending morning went by: a delete and its Undo with no weekday 11 AM between them change nothing. The older kind of
// sequence has no mornings, its job runs every hour, so there it is an hour.
//
//   mark      before they go on: up to when they were away, for those that were
//   count     once they do: how many emails wait because of it
//   ofSends   which of these journey emails are such ones
// A sequence's own are asked in sequencePlaces.js: isLate, nowLate, lateDrafts.
"use strict";
const T = require("../../shared/numbers/orgTime"), { zonesOf } = require("../core/orgRow");
const J = name => require("../core/takeBack").part(name);
const CLOSES = 11;   // both windows end then: AUTO_WINDOW (shared/journeyStart.js) and SEND_WINDOW (shared/sequenceShape.js)

// The last weekday morning that is over, where the organization is.
function lastMorning(tz, now = new Date()) {
  const c = T.orgClock({ timezone: tz }, now), weekday = d => new Date(`${d}T12:00:00Z`).getUTCDay();   // ORG_TZ_SEAM_OK
  let d = c.hour >= CLOSES ? c.date : T.addDays(c.date, -1);
  while ([0, 6].includes(weekday(d))) d = T.addDays(d, -1);
  return d;
}

async function mark(db, orgId, planIds, enrollmentIds) {
  const tz = T.normalizeTimezone((await zonesOf(db.query, [orgId])).get(orgId)), day = lastMorning(tz), at = T.localToInstant(`${day}T${CLOSES}:00`, tz).toISOString();
  if (planIds.length) await J("plansLate")(db.run, orgId, planIds, day, at);
  if (enrollmentIds.length) await db.run(`UPDATE sequence_enrollments SET late_until = CASE WHEN track_key IS NULL THEN NOW() ELSE ?::timestamptz END
    WHERE org_id = ? AND id = ANY(?::text[]) AND status = 'stopped' AND stop_reason = 'gift_gone'
      AND CASE WHEN track_key IS NULL THEN next_send_at <= NOW() AND completed_at < NOW() - INTERVAL '1 hour' ELSE next_send_at <= ?::timestamptz AND completed_at < ?::timestamptz END`, [at, orgId, enrollmentIds, at, at]);
}

const ofSends = async (query, orgId, sends) => (sends.length ? J("sendsLate")(query, orgId, sends) : new Set());
async function count(db, orgId, planIds, enrollmentIds) {
  const sends = planIds.length ? await db.query("SELECT id, plan_id, send_on FROM journey_sends WHERE org_id = ? AND plan_id = ANY(?::text[]) AND status IN ('scheduled','failed') AND attempts < 3", [orgId, planIds]) : [];
  const [{ n }] = enrollmentIds.length ? await db.query(`SELECT COUNT(*)::int AS n FROM sequence_enrollments e
      LEFT JOIN LATERAL (SELECT delay_days, ROW_NUMBER() OVER (ORDER BY step_order) - 1 AS at FROM sequence_steps s WHERE s.sequence_id = e.sequence_id AND s.track_key = e.track_key) s ON e.track_key IS NOT NULL
    WHERE e.org_id = ? AND e.id = ANY(?::text[]) AND e.late_until IS NOT NULL
      AND CASE WHEN e.track_key IS NULL THEN e.next_send_at <= e.late_until ELSE s.at >= e.current_step AND e.enrolled_at + COALESCE(s.delay_days, 0) * INTERVAL '1 day' <= e.late_until END`, [orgId, enrollmentIds]) : [{ n: 0 }];
  return (await ofSends(db.query, orgId, sends)).size + n;
}

module.exports = { lastMorning, mark, count, ofSends };
