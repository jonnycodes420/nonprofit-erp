// server/events/eventName.js · FIX-236. The name of a gift's event, for a thank-you draft (server/outreach/draftFund.js).
// The list is for an email that names an event (FIX-277, server/core/namesOnFile.js).
// The third is for a merge of campaigns, which writes over the words such an event counts by (FIX-124, shared/numbers/events.js).
// Loaded by server/boot/signalReaders.js.
"use strict";
const { query } = require("../../db");
require("../core/eventName").register(alias => `(SELECT en.name FROM events en WHERE en.id = ${alias}.event_id AND en.org_id = ${alias}.org_id)`,
  orgId => query("SELECT name FROM events WHERE org_id = ?", [orgId]),
  (q, orgId, names) => q(`SELECT id, name FROM events e WHERE org_id = ? AND campaign_id IS NULL AND name = ANY(?::text[])
    AND NOT EXISTS (SELECT 1 FROM events o WHERE o.org_id = e.org_id AND o.id <> e.id AND o.name = e.name) ORDER BY id`, [orgId, names]));
