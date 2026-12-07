// server/connections/checkNow.js · HONEST-9 item 3. A "NOT CHECKED SINCE" TAG CARRIES ITS OWN NEXT STEP.
//
// Fleet: the finance tag "Needs attention, not checked since Dec 4" said what was wrong and not what to do. The badge
// (checks.js badgeOf) now carries `next`: "Stripe history hasn't been checked since Dec 4. Check it now", and the link
// runs THE daily check (checks.js checkOrg) for this organization now, the same function the hourly job calls.
//
//   POST /connections/checks/run   run the connection check for the signed-in org; { checked } cards
"use strict";

// The words of a card in "<noun> hasn't been checked since <day>". The Stripe card's reading half is its history.
const nounOf = card => (card.provider === "stripe" || card.kind === "own_stripe" ? "Stripe history" : String(card.label || "This connection"));
// The next step a badge carries when its last check is missing or more than a day old, or null.
function nextStep(card, { day = null } = {}) {
  if (card.kind === "mailbox") return null;   // a mailbox's check is its own read of mail, not this one
  const noun = nounOf(card);
  return { sentence: day ? `${noun} hasn't been checked since ${day}.` : `${noun} hasn't been checked yet.`,
    label: "Check it now", action: "connections-check-run" };
}

function mount(app, { query, run, wrap, requireAuth, requireAdmin, checkWriteAccess, orgTz, orgToday, orgTime }) {
  app.post("/connections/checks/run", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
    const CK = require("./checks");
    const checked = await CK.checkOrg({ query, run, orgTz, orgToday, orgTime }, req.user.orgId);
    res.json({ ok: true, checked, sentence: checked ? `Checked ${checked} ${checked === 1 ? "connection" : "connections"} just now.` : "Nothing is connected to check." });
  }));
}

module.exports = { mount, nextStep, nounOf };
