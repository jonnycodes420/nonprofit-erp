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
    `SELECT id, name, public_slug, to_char(date, 'YYYY-MM-DD') AS date, status, capacity
       FROM events
      WHERE org_id = ? AND public_slug IS NOT NULL AND is_sample IS NOT TRUE
      ORDER BY date DESC, id LIMIT 200`, [orgId]);
}

module.exports = { eventPageRows };
