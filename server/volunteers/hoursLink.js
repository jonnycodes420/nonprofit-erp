// server/volunteers/hoursLink.js · DONOR-2. THE LINK A VOLUNTEER LOGS THEIR HOURS FROM, SIGNED ONCE.
//
// Signed, expiring, and it names ONE person in ONE org: the signature covers
// both, so a token cannot be pointed at somebody else. routes/volunteer.js
// verifyVolunteerToken checks it. Staff hand it over from the profile
// (server/donors/relationships.js), and a shift reminder that asks for hours
// carries it (routes/volunteerScheduling.js draftRemindersFor) in a draft that
// staff send. Steward never mails it on its own.
"use strict";
const crypto = require("crypto");

function signVolunteerToken(orgId, personId, exp) {
  const body = `${orgId}.${personId}.${exp}`;
  const sig = crypto.createHmac("sha256", process.env.JWT_SECRET || "").update("volunteer-log:" + body).digest("base64url");
  return Buffer.from(body).toString("base64url") + "." + sig;
}

// The whole link, good for `days` days (shared/volunteerHours.js SELF_LOG_DAYS, which
// the caller hands in, as the profile's link is).
function hoursLink(appUrl, orgId, personId, days, now = Date.now()) {
  return `${appUrl}/volunteer/log?token=${signVolunteerToken(orgId, personId, now + days * 86400000)}`;
}

module.exports = { signVolunteerToken, hoursLink };
