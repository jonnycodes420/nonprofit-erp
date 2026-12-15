// server/memberships/canceledOn.js · HONEST-13 item 2. THE DAY A MEMBERSHIP WAS CANCELED, ONCE.
//
// Canceling stamps cancelled_at (an instant). The day she reads is that instant on the org's own calendar, so a
// cancel at 11pm Eastern is that day. A row canceled before the stamp existed falls back to status_changed_on, and
// one with neither has no day (the screen says "Canceled" and no date). Null for every other status.
"use strict";
const { orgTzSql } = require("../../shared/numbers/orgTime");

const CANCELED_ON_SQL = (m = "m") => `(CASE WHEN ${m}.status = 'cancelled' THEN COALESCE(
  TO_CHAR(${m}.cancelled_at AT TIME ZONE ${orgTzSql(`${m}.org_id`)}, 'YYYY-MM-DD'), LEFT(${m}.status_changed_on::text, 10)) END)`;

module.exports = { CANCELED_ON_SQL };
