// server/events/eventName.js · FIX-236. The name of a gift's event, for a thank-you draft (server/outreach/draftFund.js).
// Loaded by server/boot/signalReaders.js.
"use strict";
require("../core/eventName").register(alias => `(SELECT en.name FROM events en WHERE en.id = ${alias}.event_id AND en.org_id = ${alias}.org_id)`);
