// server/core/aiLimit.js · FIX-150 item 1. THE AI ACCOUNT IS AT ITS LIMIT, AND WHEN IT IS BACK.
//
// The provider answers every call with a 400 saying the usage limit is reached, often with the time access returns. That is
// not a fault in our request and not "ask me again in a minute": aiClient.js turns exactly this error into an AiOffError
// with reason "ai_limit", and the daily budget's door (server/atlas/budgetDoor.js) says when to come back. Nothing is
// remembered: the limit can be raised at any moment, so every question tries again.
"use strict";

// Anthropic answers an empty account with a 400 invalid_request_error whose
// message reads "Your credit balance is too low to access the Anthropic API".
// Or the workspace reached the usage limit set for it: its message says when access returns.
// scripts/nightly-ai/proxy.js reads the same pattern.
const CREDIT_OUT = /credit balance is too low|reached your specified (?:workspace )?API usage limits/i;
const BACK_AT = /regain access on (\d{4}-\d{2}-\d{2}) at (\d{2}:\d{2}) UTC/i;

const isLimit = err => !!err && Number(err.status) === 400 && CREDIT_OUT.test(String(err.message || ""));

// "7:00 PM EST on Thu, Dec 31", in the organization's zone; "" when the provider gave no date.
function backWords(message, tz) {
  const m = BACK_AT.exec(String(message || ""));
  const at = m ? new Date(`${m[1]}T${m[2]}:00Z`) : null;
  if (!at || Number.isNaN(at.getTime())) return "";
  const timeZone = tz || "America/New_York";
  const say = o => new Intl.DateTimeFormat("en-US", { timeZone, ...o }).format(at).replace(/[\u202f\u00a0]/g, " ");
  return `${say({ hour: "numeric", minute: "2-digit", timeZoneName: "short" })} on ${say({ weekday: "short", month: "short", day: "numeric" })}`;
}
const noticeFor = back => back ? `Steward's AI is unavailable until ${back}. Nothing on your side caused it.` : "Steward's AI is unavailable right now. Nothing on your side caused it.";

module.exports = { CREDIT_OUT, isLimit, backWords, noticeFor };
