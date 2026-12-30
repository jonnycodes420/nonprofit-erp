// server/events/takeBack.js · FIX-240. A GUEST SOMEBODY HAS WORKED WITH SINCE STAYS ON THE LIST (server/core/takeBack.js).
"use strict";
const { query } = require("../db/query");
const { storedCents } = require("../money/cents");

const guest = async (orgId, id) => (await query("SELECT * FROM event_attendees WHERE id=? AND org_id=?", [id, orgId]))[0] || null;
const guestAt = async (orgId, eventId, donorId) => (await query("SELECT * FROM event_attendees WHERE event_id=? AND org_id=? AND donor_id=? ORDER BY id DESC LIMIT 1", [eventId, orgId, donorId]))[0] || null;
// Why this guest can't simply be taken off, or null.
async function workedWith(orgId, g) {
  const stay = why => `They ${why} since, so they stay on the guest list.`;
  if (g.checked_in_at) return stay("have been checked in");
  if (g.table_id || g.table_label || g.seat_no) return stay("have been given a seat");
  if (g.ticket_code_at) return stay("have been given a ticket");
  if (g.registration_gift_id || g.sponsor_pledge_id || storedCents(g.gift_amount) > 0) return stay("have a gift on this guest list");
  if ((await query("SELECT 1 FROM event_attendees WHERE org_id=? AND guest_of=? LIMIT 1", [orgId, g.id])).length) return stay("have a guest of their own");
  if (g.vip || g.notes || g.dietary || g.guest_of || g.recognition || Number(g.quantity || 1) > 1) return "Somebody has added to their place on the guest list since, so they stay on it.";
  return null;
}
require("../core/takeBack").wire({ parts: { guest, guestAt, workedWith } });
