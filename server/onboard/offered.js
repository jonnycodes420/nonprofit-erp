// server/onboard/offered.js · BOOKS-1 item 4. WHICH OF THE TOOLS SHE NAMED CAN BE CONNECTED TODAY.
//
// Setup's plan and its last screen put a Connect button beside each tool she said she uses. A tool that isn't on
// shared/connectionsLive.js as live, whose sign-in isn't set up on this server, or (QuickBooks) that Steward hasn't
// switched on for this organization, would lead her to "not available yet". It is named with that sentence instead.
"use strict";
const SIGN_IN = { quickbooks: "intuit", square: "square" };   // the tools that connect through a sign-in; the rest take a key

/** @returns { open: [tool], closed: [tool] } */
async function offered(orgId, tools) {
  const { isLive } = await import("../../shared/connectionsLive.js");
  const ready = await require("../connections/honest").oauthReadiness();
  const org = await require("../org/booksSwitch").orgOf(orgId);
  const can = t => isLive(SIGN_IN[t] || t) && (!SIGN_IN[t] || ready[SIGN_IN[t]] !== false) && (t !== "quickbooks" || !!(org && org.qbo_sync_enabled === true));
  return { open: tools.filter(can), closed: tools.filter(t => !can(t)) };
}
const closedSentence = label => `${label} isn't available for your organization yet. Write to us and we'll tell you when it is.`;
module.exports = { offered, closedSentence };
