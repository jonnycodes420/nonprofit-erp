// server/mail/featureState.js · ATLAS-28 item 5. Whether email to donors goes out right now, from mailPolicy.js's own decision.
"use strict";
const MP = require("./mailPolicy");
require("../core/featureStates").register({ key: "mail", name: "donor email", read: async ({ org }) => {
  const d = MP.orgMailDecision(org, MP.CATEGORY.DONOR);
  return d.send ? { state: "on", text: "Email to your donors is on." } : { state: "off", text: `Nothing is being emailed to your donors right now. ${MP.REASON_SENTENCE[d.reason] || "Email is off."}` };
} });
