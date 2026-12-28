// server/core/phone/door.js · FIX-119. WHAT AN ALERT NEEDS OF OUTREACH: her meetings, and the list of what was already sent.
//
// Both tables are Outreach's (calendar_events, notification_sends) and the alerts are Core's, so Outreach hands these over
// (server/outreach/phoneAlerts.js, loaded by server/boot/signalReaders.js), as every product does.
//   meetings(query, orgId, userId)                her meetings that start in the next hour
//   hasCalendar(query, orgId, userId)             whether she has a calendar connected here
//   sent(query, orgId, userId, keys)              of these, the ones already sent
//   sentSince(query, orgId, userId, prefix, min)  how many whose key starts so were sent in the last `min` minutes
//   reserve / release(query, orgId, userId, keys) take them before sending; let them go when it did not
"use strict";
let answers = null;
const register = a => { answers = a; };
const ask = name => (...args) => { if (!answers) require("../../boot/signalReaders"); return answers[name](...args); };
module.exports = { register, ...Object.fromEntries(["meetings", "hasCalendar", "sent", "sentSince", "reserve", "release"].map(n => [n, ask(n)])) };
