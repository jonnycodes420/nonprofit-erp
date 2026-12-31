// server/orgs/mayConnect.js · FIX-254. MAY THIS ORGANIZATION CONNECT AN OUTSIDE COMPANY?
//
// A demonstration organization connects none, and its screens say so. This is the one place that is asked: each route
// that starts a connection calls refuseDemo before anything leaves Steward, so no account is made and no key is tried first.
//
// What a demo already has is left alone: it goes on reading, is still checked and can still be disconnected. A file is
// not a connection, so a place that only gives you a file is never refused.
"use strict";
const { isDemoOrg } = require("./orgKind");

const isDemo = async (query, orgId) => isDemoOrg((await query("SELECT org_kind FROM orgs WHERE id=?", [orgId]))[0] || null);

// Answers the request and returns true when this organization is a demo. `sentence` is for a mailbox, which has its own.
async function refuseDemo(query, req, res, label, { sentence = null } = {}) {
  if (!await isDemo(query, req.user.orgId)) return false;
  const words = sentence || (await import("../../shared/connectionWords.js")).demoConnectWords(label);
  res.status(409).json({ error: "demo_org", sentence: words, message: words });
  return true;
}

// Whether a card can be taken: Stripe connected, its account on file, and not a demo, whatever it was connected to before.
// Every row handed to orgLinked selects org_kind (tests/connect2/honest2.js reads each SELECT). accountLinked speaks of
// the connection alone. server/give/takesGifts.js adds what Stripe itself has said.
const accountLinked = org => !!(org && org.stripe_connected && org.stripe_account_id);
const orgLinked = org => accountLinked(org) && !isDemoOrg(org);

// What a demo's giving page says, and what every way to pay answers there (server/give/examplePage.js).
const EXAMPLE = "This is an example page in the Steward demo. It shows what donors see, and it takes no gifts.";

module.exports = { accountLinked, orgLinked, EXAMPLE, isDemo, refuseDemo };
