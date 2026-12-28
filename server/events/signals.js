// server/events/signals.js · SIGNALS-1. A GUEST ROW AS SIGNALS: signed up, came, a membership that ran out.
"use strict";
const { register, window } = require("../core/signalSources");
const { EVENT_CAME, EVENT_REGISTERED } = require("../../shared/numbers/events");
const orgTime = require("../../shared/numbers/orgTime");

const DAY = (col, org) => `${orgTime.orgDateOfSql(col, orgTime.orgTzSql(org))}::text`;
// Where a guest stands now: on the list, came, or did not come.
const STATE = { registered: "registered", confirmed: "registered", attended: "came", no_show: "missed" };
const stateOf = a => (a.came ? "came" : STATE[String(a.status || "").toLowerCase()] || "other");
const ref = a => ({ kind: "event", id: a.event_id, name: a.name });

register("event.attended", async ({ q, orgId, ...w }) => {
  const end = window(w, { person: "a.donor_id", row: "a.id", day: "LEFT(e.date::text, 10)" });
  const rows = await q(`SELECT a.id, a.donor_id, a.event_id, e.name, LEFT(e.date::text, 10) AS date, a.checked_in_at, a.import_id
      FROM event_attendees a JOIN events e ON e.id = a.event_id AND e.org_id = a.org_id WHERE a.org_id = ? AND a.donor_id IS NOT NULL AND ${EVENT_CAME("a")} ${end.sql}`, [orgId, ...end.args]);
  return rows.map(a => ({ personId: a.donor_id, sourceId: a.id, date: a.date, at: a.checked_in_at, facts: { eventId: a.event_id, date: a.date }, label: a.name, importId: a.import_id, ref: ref(a) }));
}, { has: ["programs.guests"] });

// Anyone who said yes, whatever came of it. Somebody only invited, or who said no or cancelled, did not sign up.
register("event.registered", async ({ q, orgId, ...w }) => {
  const day = DAY("a.created_at", "a.org_id"), end = window(w, { person: "a.donor_id", row: "a.id", day, order: "ORDER BY a.created_at DESC NULLS LAST" });
  const rows = await q(`SELECT a.id, a.donor_id, a.event_id, a.status, a.quantity, a.created_at, ${day} AS date, a.import_id, e.name, LEFT(e.date::text, 10) AS event_date, (${EVENT_CAME("a")}) AS came
      FROM event_attendees a JOIN events e ON e.id = a.event_id AND e.org_id = a.org_id
     WHERE a.org_id = ? AND a.donor_id IS NOT NULL AND ${EVENT_REGISTERED("a")} ${end.sql}`, [orgId, ...end.args]);
  return rows.map(a => ({ personId: a.donor_id, sourceId: a.id, date: a.date, at: a.created_at, facts: { eventId: a.event_id, places: Number(a.quantity) || 1, date: a.date, eventDate: a.event_date, state: stateOf(a) },
    label: a.name, importId: a.import_id, ref: ref(a) }));
}, { has: ["programs.guests"] });

register("membership.lapsed", async ({ q, orgId, ...w }) => {
  const end = window(w, { person: "m.donor_id", row: "m.id", day: "LEFT(COALESCE(m.status_changed_on, m.expires_on), 10)" });
  const rows = await q(`SELECT m.id, m.donor_id, m.level_id, LEFT(m.expires_on, 10) AS expires_on, LEFT(COALESCE(m.status_changed_on, m.expires_on), 10) AS date, l.name
      FROM memberships m LEFT JOIN membership_levels l ON l.id = m.level_id AND l.org_id = m.org_id WHERE m.org_id = ? AND m.status = 'lapsed' ${end.sql}`, [orgId, ...end.args]);
  return rows.map(m => ({ personId: m.donor_id, sourceId: m.id, date: m.date, facts: { levelId: m.level_id, expiresOn: m.expires_on, date: m.date }, label: m.name, ref: { kind: "membership", id: m.id, donorId: m.donor_id } }));
}, { has: ["programs.memberships"] });

// FIX-96: what a donor's page asks first: has this person any row here at all (server/core/personHas.js). The organization and
// the person, nothing narrower, so a row is never missed.
const HAS = require("../core/personHas");
HAS.register("programs.guests", "event_attendees", ["donor_id"]);
HAS.register("programs.memberships", "memberships", ["donor_id"]);
HAS.register("programs.bidders", "auction_bidders", ["donor_id"]);
