// server/outreach/phoneAlerts.js · FIX-119. HER MEETINGS, AND WHAT HER PHONE WAS ALREADY SENT, for server/core/phone/.
//
// notification_sends holds one row a person and event, so a row here is an alert that went or is going: it is taken before
// the send and let go when the send fails. The keys start "push:", so an alert never uses up an email's.
"use strict";
const { newId } = require("../shared/newId");
const { MEETING_STANDS } = require("../../shared/numbers/giftPerson");

// The calendar read never keeps an all-day event (shared/calendarLog.js), so none can come up here.
const meetings = (query, orgId, userId) => query(
  `SELECT ce.id, ce.starts_at, ce.person_ids FROM calendar_events ce
    WHERE ce.org_id = ? AND ce.owner_user_id = ? AND ce.dismissed_at IS NULL AND ${MEETING_STANDS("ce")}
      AND ce.starts_at > NOW() AND ce.starts_at <= NOW() + interval '60 minutes' ORDER BY ce.starts_at, ce.id`, [orgId, userId]);

const hasCalendar = async (query, orgId, userId) => !!(await query(
  "SELECT 1 FROM mailbox_connections WHERE org_id = ? AND user_id = ? AND calendar_granted IS TRUE AND status <> 'disconnected' LIMIT 1", [orgId, userId])).length;

const sent = async (query, orgId, userId, keys) => new Set((keys.length ? await query(
  "SELECT event_key FROM notification_sends WHERE org_id = ? AND recipient_user_id = ? AND event_key = ANY(?::text[])", [orgId, userId, keys]) : []).map(r => r.event_key));

const sentSince = async (query, orgId, userId, prefix, minutes) => (await query(
  "SELECT COUNT(*)::int AS n FROM notification_sends WHERE org_id = ? AND recipient_user_id = ? AND starts_with(event_key, ?) AND created_at > NOW() - (? || ' minutes')::interval", [orgId, userId, prefix, String(minutes)]))[0].n;

// In one statement and one order, so two runs at once cannot both hold a part.
const reserve = async (query, orgId, userId, keys) => (await query(
  `INSERT INTO notification_sends (id, org_id, event_key, recipient_user_id, channel)
   SELECT t.id, ?, t.k, ?, 'phone' FROM UNNEST(?::text[], ?::text[]) AS t(id, k) ORDER BY t.k
   ON CONFLICT (org_id, event_key, recipient_user_id) DO NOTHING RETURNING event_key`,
  [orgId, userId, keys.map(() => newId("ns")), keys])).map(r => r.event_key);

const release = (query, orgId, userId, keys) => query(
  "DELETE FROM notification_sends WHERE org_id = ? AND recipient_user_id = ? AND channel = 'phone' AND event_key = ANY(?::text[]) RETURNING id", [orgId, userId, keys]);

require("../core/phone/door").register({ meetings, hasCalendar, sent, sentSince, reserve, release });
module.exports = { meetings, hasCalendar, sent, sentSince, reserve, release };
