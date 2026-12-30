// server/events/startedOn.js · FIX-289. The event a gift was started from, by name, for a record Money writes from Stripe's
// message (server/give/finishLink.js; handed over in server/boot/signalReaders.js, so Money names no table of ours).
"use strict";
const { query } = require("../db/query");
const eventOf = async (orgId, id) => (await query("SELECT name, public_slug FROM events WHERE id=? AND org_id=?", [id, orgId]))[0] || null;
module.exports = { eventOf };
