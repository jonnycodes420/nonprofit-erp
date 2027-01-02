// server/outreach/heldAsks.js · FIX-125. A HELD EMAIL, READ AGAIN (the rule: server/shared/askRule.js).
"use strict";
const { campaignAsks, emailAsks } = require("../shared/askRule");

// A campaign, journey or sequence email that was held (its switch off), decided again when somebody lets it go. The
// campaign it belongs to is on the picture that counts opens; with none on file, the email as it was kept is read.
const rowIn = payload => /\/track\/([A-Za-z0-9_-]+)\/open\.gif/.exec(String((payload && payload.html) || ""));
async function heldAsks(query, orgId, payload) {
  const m = rowIn(payload);
  const [c] = m ? await query(`SELECT c.* FROM campaign_recipients r JOIN campaigns c ON c.id = r.campaign_id AND c.org_id = r.org_id WHERE r.id = ? AND r.org_id = ?`, [m[1], orgId]) : [];
  return c ? campaignAsks(c) : emailAsks({ subject: payload && payload.subject, body: payload && (payload.html || payload.text) });
}

// FIX-132: the same campaign email names somebody who has died since it was held. A sentence, or null.
async function heldNamesTheDead(query, orgId, payload) {
  const m = rowIn(payload);
  const [r] = m ? await query("SELECT donor_id, greeted_donor_id, greeted_spouse FROM campaign_recipients WHERE id = ? AND org_id = ?", [m[1], orgId]) : [];
  return r ? require("./whoIsGreeted").heldNamesTheDead(orgId, r, payload) : null;
}

module.exports = { heldAsks, heldNamesTheDead };
