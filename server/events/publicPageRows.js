// server/events/publicPageRows.js · DONOR-1. THE EVENTS TAB OF PUBLIC PAGES, AS PROGRAMS STATES IT.
//
// Public pages (server/give/publicPages.js, Money) lists every page an org runs. An
// event's public page is Programs' row, so Programs reads it here and the boot
// wiring hands this function over (server/boot/steps-4.js): Money names no events
// table. One row per event that has a public address, newest date first.
"use strict";
const { query } = require("../../db");

async function eventPageRows(orgId) {
  return query(
    `SELECT id, name, description, look, hero_image_url, hero_meta, public_slug, to_char(date, 'YYYY-MM-DD') AS date, status, capacity
       FROM events
      WHERE org_id = ? AND public_slug IS NOT NULL AND is_sample IS NOT TRUE
      ORDER BY date DESC, id LIMIT 200`, [orgId]);
}

// FIX-68: every event's page as a card draws it, one without an address too (`free`: a free
// ticket opens the page before payments are connected, server/events/freeTickets.js).
async function eventPageCards(orgId, id = null) {
  return query(
    `SELECT e.id, e.name, e.description, e.look, e.hero_image_url, e.hero_meta, e.public_slug, to_char(e.date, 'YYYY-MM-DD') AS date, to_char(COALESCE(e.end_date, e.date), 'YYYY-MM-DD') AS last_day, e.archived_at, e.status, e.capacity,
            EXISTS (SELECT 1 FROM event_levels l WHERE l.org_id = e.org_id AND l.event_id = e.id AND l.kind = 'ticket' AND l.price = 0 AND l.retired_at IS NULL) AS free
       FROM events e WHERE e.org_id = ? AND e.is_sample IS NOT TRUE AND (?::text IS NULL OR e.id = ?)
      ORDER BY e.date DESC, e.id LIMIT 200`, [orgId, id, id]);
}

module.exports = { eventPageRows, eventPageCards };
