// server/events/eventName.js · FIX-236. The name of a gift's event, for a thank-you draft (server/outreach/draftFund.js).
// The list is for an email that names an event (FIX-277, server/core/namesOnFile.js).
// Loaded by server/boot/signalReaders.js.
"use strict";
const { query } = require("../../db");
require("../core/eventName").register(alias => `(SELECT en.name FROM events en WHERE en.id = ${alias}.event_id AND en.org_id = ${alias}.org_id)`,
  orgId => query("SELECT name FROM events WHERE org_id = ?", [orgId]));
