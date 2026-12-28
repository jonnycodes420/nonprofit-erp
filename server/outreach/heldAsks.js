// server/outreach/heldAsks.js · FIX-125. A HELD EMAIL, READ AGAIN (the rule: server/shared/askRule.js).
"use strict";
const { campaignAsks, emailAsks } = require("../shared/askRule");

// A campaign, journey or sequence email that was held (its switch off), decided again when somebody lets it go. The
// campaign it belongs to is on the picture that counts opens; with none on file, the email as it was kept is read.
async function heldAsks(query, orgId, payload) {
  const m = /\/track\/([A-Za-z0-9_-]+)\/open\.gif/.exec(String((payload && payload.html) || ""));
  const [c] = m ? await query(`SELECT c.* FROM campaign_recipients r JOIN campaigns c ON c.id = r.campaign_id AND c.org_id = r.org_id WHERE r.id = ? AND r.org_id = ?`, [m[1], orgId]) : [];
  return c ? campaignAsks(c) : emailAsks({ subject: payload && payload.subject, body: payload && (payload.html || payload.text) });
}

module.exports = { heldAsks };
