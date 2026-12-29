// server/admin/statusPublic.js · FIX-176. WHAT THE PUBLIC STATUS PAGE SAYS A CHECK FOUND.
//
// status_checks.detail is written for us. /status/summary is read by anybody, so every reason on it, the card's own and
// the ones its dip lines quote, is worded here as the page is read (rows already stored are worded too, and none is
// rewritten). Each answer is one of the sentences below; a stored sentence that is none of them is never passed through.
// Only words are decided here: states, counts and percentages are the stored rows' own.
"use strict";
const { UNREAD } = require("./statusDips");
const { HEARTBEAT_MS } = require("./statusHeading");

const WRONG = "The check found something wrong.";
const NOT_RUN = "The check could not run.";
const MISSING = "The latest check found a card payment in Stripe that isn't a gift in Steward yet. Each organization sees its own in Finance.";
const RAN = "The check ran and found nothing wrong.";
const GIFTS = {
  stripe: { coming: "Online gifts are coming through.", quiet: `No online gift has come through in the last 14 days. ${RAN}`, none: "No live Stripe connection to measure yet." },
  connections: { coming: "Gifts from other tools are coming through.", quiet: `No gift from another tool has come through in the last 14 days. ${RAN}`, none: "No live giving-source connection to measure yet." },
};
// The failures a check states plainly (server/boot/helpers-2.js statusCheckOnce, stripeGuardLine, applyPublicLines).
const PLAIN = [
  "The database did not answer.", "Sign-in could not complete its own check.",
  "Not checked since the last restart.", "The reconciliation guard is overdue.", UNREAD,
  "No sync has run since the last restart.", "The latest sync stopped with an error.", "The sync is overdue.",
  "The check could not read its own gift records.",
  "Email is not configured.", "No scheduled job has run in the last two hours.",
];
// Steward's own machinery, counted: matched whole, so nothing else can ride along.
const COUNTED = /^\d+ (notifications are waiting to retry|jobs? stopped with an error)\.$/;
const MISSING_STORED = /^([\d,]+ charges? (of \$[\d,.]+ )?reached Stripe with no gift in Steward|A charge reached Stripe without a gift)\b/;

// (service key, stored state, stored detail) → the sentence anybody may read, or null when the check said nothing.
// `checkedAt`, for a card's own reason: a good answer older than the page's heartbeat says nothing about now, so it isn't said.
function publicDetail(service, state, detail, checkedAt = null) {
  const said = String(detail || "").trim(), g = GIFTS[service];
  if (!said) return null;
  const none = g && said.endsWith(g.none) ? g.none : "";
  if ((state === "up" || state === "quiet") && checkedAt && Date.now() - new Date(checkedAt).getTime() > HEARTBEAT_MS) return null;
  if (state === "up") return g ? g.coming : null;   // stored "up" only while gifts come through (proof.js publicLine)
  if (state === "quiet") return g ? (none ? `${RAN} ${none}` : g.quiet) : null;
  if (said === none) return none;
  const known = MISSING_STORED.test(said) ? MISSING : COUNTED.test(said) ? said : PLAIN.find(p => said === p || said.startsWith(p + " "));
  return [known || (state === "unknown" ? NOT_RUN : WRONG), none].filter(Boolean).join(" ");
}

module.exports = { publicDetail };
