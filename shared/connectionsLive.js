// shared/connectionsLive.js · BOOKS-1 item 4. WHICH CONNECTIONS WORK TODAY, AND HOW WE KNOW.
//
// Every connection Steward could offer, once, with whether it works end to end on the live site: somebody can connect
// it, Steward reads from it, writes to it where it should, and lets go of it. Setup, onboarding, Settings' Connections,
// the public page and the sign-in routes all read this list (shared/oauth.js sets `held` from it; server/give/sources.js
// sets `available` from it), so no screen can offer what another calls "Not available yet".
//
// THE RULE for `live`. A connection that WRITES into somebody else's system is offered only once it has been walked
// against a real account: a wrong write lands in a customer's books or mailing list. A connection that only READS is
// offered when a bad key is refused at connect and everything it read is shown before it is kept; its `evidence` says
// plainly when no real account has been walked. Anything else is `live: false`, and is not offered anywhere.
// QuickBooks is the one that is between the two: its sending has only been run against our copy of QuickBooks, so it stays
// off for every organization until Jonathan turns it on for that one (orgs.qbo_sync_enabled), after the sandbox walk.
//
// Turning one on is one edit here: walk it, write down when and on what, set live: true. tests/connect5-every-source.test.js
// §10 fails when a screen offers one that is false, or when a connection exists and is not on this list.
//   connect, read, write, disconnect   "real"     done against a real account
//                                      "stand-in" only ever run against our copy of the provider
//                                      null       this connection does not do it
export const CONNECTIONS = {
  stripe: { label: "Stripe", live: true, connect: "real", read: "stand-in", write: null, disconnect: "real",
    evidence: "Giving pages take gifts through it on the live site. Reading Stripe's older history has not been walked on a real account." },
  paypal: { label: "PayPal", live: true, connect: "stand-in", read: "stand-in", write: null, disconnect: "stand-in",
    evidence: "Read only. Not walked on a real PayPal account yet (docs/needs-jonathan/CONNECT-5.md)." },
  zeffy: { label: "Zeffy", live: true, connect: "stand-in", read: "stand-in", write: null, disconnect: "stand-in",
    evidence: "Read only. Not walked on a real Zeffy account yet (docs/needs-jonathan/CONNECT-5.md)." },
  givebutter: { label: "Givebutter", live: true, connect: "stand-in", read: "stand-in", write: null, disconnect: "stand-in",
    evidence: "Read only. Not walked on a real Givebutter account yet (docs/needs-jonathan/CONNECT-5.md)." },
  square: { label: "Square", live: true, connect: "real", read: "stand-in", write: null, disconnect: "stand-in",
    evidence: "Read only. Connect opens Square's own sign-in, and nothing is read until somebody names the locations that take gifts. The first real read is the pilot (docs/needs-jonathan/SQUARE-1.md)." },
  intuit: { label: "QuickBooks Online", live: true, connect: "real", read: "real", write: "stand-in", disconnect: "real",
    evidence: "Intuit approved the app and its live keys were set on 2026-10-07 (docs/needs-jonathan/KEYS.md). Sending has only been run against our copy of QuickBooks, so it is offered one organization at a time, when Jonathan turns it on for them (docs/needs-jonathan/BOOKS-1.md)." },
  xero: { label: "Xero", live: false, connect: "stand-in", read: "stand-in", write: "stand-in", disconnect: "stand-in",
    evidence: "It writes bank transactions, and has only ever been run against our copy of Xero. Needs a walk on Xero's Demo Company (docs/connect-2/xero-walk.md)." },
  mailchimp: { label: "Mailchimp", live: true, connect: "real", read: "real", write: "real", disconnect: "stand-in",
    evidence: "Connected, read and written to from the TEST STEWARD organization on the live site, October 2026 (docs/history/MAILCHIMP-1.md)." },
  constantcontact: { label: "Constant Contact", live: false, connect: "stand-in", read: "stand-in", write: "stand-in", disconnect: "stand-in",
    evidence: "It writes to a mailing list, and has only ever been run against our copy of Constant Contact. Needs a walk on a real account (docs/connect-2/constantcontact-walk.md)." },
  google: { label: "Gmail", live: true, connect: "real", read: "real", write: null, disconnect: "stand-in",
    evidence: "Reads mail and calendar. Connected on the live site in October 2026; the settings left to check are in docs/needs-jonathan/FIX-33.md." },
  microsoft: { label: "Outlook", live: true, connect: "real", read: "real", write: null, disconnect: "stand-in",
    evidence: "Reads mail and calendar. Connected on the live site in October 2026 (docs/needs-jonathan/FIX-33.md)." },
};

export const isLive = key => !!(CONNECTIONS[key] && CONNECTIONS[key].live === true);
// What a person reads in place of a Connect button, or null when it is offered.
export const notLiveSentence = key => (isLive(key) ? null : `${(CONNECTIONS[key] || {}).label || "This connection"} isn't available yet.`);
