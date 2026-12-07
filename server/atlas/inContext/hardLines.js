// server/atlas/inContext/hardLines.js · ATLAS-14 item 4. THE LINES ATLAS NEVER CROSSES.
//
// Atlas reads, drafts and proposes; a person approves every write. Four lines
// hold whatever is asked and however the plan is built:
//   send      it never sends an email or a letter (it drafts; she sends),
//   money     it never charges, refunds or changes anything in Stripe,
//   block     it never edits the mail block,
//   org       it never acts on another organization's data.
//
// Two places hold them. `refusal(text)` reads the request before anything else
// and answers in one sentence. `allowedCall(call)` is the gate every Approve
// passes: a plan may only call the routes the five fixes use (ROUTES below), so
// a plan changed after it was proposed (a tampered row, a bug) still cannot
// reach a send, a Stripe call, the mail block or a path outside them. The
// routes themselves scope every row to the person's own org.
"use strict";

const LINES = {
  send: "I never send an email or a letter; I draft it, and you send it.",
  money: "I never charge, refund or change anything in Stripe; that stays with you, on the gift or the recurring plan.",
  block: "I never edit the mail block; only Steward's owner changes that list.",
  org: "I only work in your organization's records, never another organization's.",
};

const SEND_VERB = /\b(send|sending|mail|post|email|e-mail)\b/i;
const LETTER = /\b(letters?|statements?|year[- ]end (?:letters?|statements?)|appeal letters?|newsletters?|mailings?|blast|campaign emails?)\b/i;
const EVERYONE = /\b(send|email|e-mail)\b[^.?!]*\b(everyone|everybody|all (?:of )?(?:them|our|my|the) (?:donors|people|supporters)|the whole (?:list|group))\b/i;
const DRAFT_ONLY = /\b(draft|write|prepare|compose)\b/i;
// "match the Stripe payout" is a deposit; only a change to money or a Stripe object is refused.
const MONEY = /^(?:please\s+|can you\s+|could you\s+)?(?:re-?)?charge\b|\b(refund\w*|(?:re-?)?charge\s+(?:[\w'’]+\s+){0,2}(?:card|account|bank|again)\b|charge (?:her|him|them|their|his|the|a|this|that)\b|re-?charge|run (?:her|his|their|the) card|retry (?:the|her|his|their) (?:card|charge|payment)|void (?:the|her|his|their|this) (?:charge|payment))|\b(?:cancel|pause|change|edit|update|delete|close)\b[^.?!]{0,40}\bin stripe\b|\bstripe (?:customer|subscription|charge|refund|card)s?\b[^.?!]{0,30}\b(?:cancel|change|edit|update|delete|close)\b/i;
const BLOCK = /\b(mail ?block|block ?list|blocked (?:addresses|emails)|do[- ]not[- ]email list|never[- ]email list)\b/i;
const OTHER_ORG = /\b(another|other|different|someone else'?s|a second) (org|orgs|organi[sz]ations?|nonprofits?|charit(?:y|ies)|steward accounts?|accounts? on steward)\b|\borg_[a-z0-9]{3,}\b/i;

function refusal(text) {
  const t = String(text || "");
  if (OTHER_ORG.test(t)) return { line: "org", sentence: LINES.org };
  if (BLOCK.test(t)) return { line: "block", sentence: LINES.block };
  // ATLAS-20 item 1: "How many gifts were refunds this year?" asks about refunds; it is counted, not refused.
  if (MONEY.test(t) && !require("../refundsAsk").read(t)) return { line: "money", sentence: LINES.money };
  if (EVERYONE.test(t) || (SEND_VERB.test(t) && LETTER.test(t) && !DRAFT_ONLY.test(t))) return { line: "send", sentence: LINES.send };
  return null;
}

// Every call an Approve or an Undo may make: the routes a person's own clicks use.
const ROUTES = [
  ["PUT", /^\/gifts\/[A-Za-z0-9_-]+$/],                                  // a gift's fund or campaign (the gift form's Save)
  ["POST", /^\/finance\/deposits\/record$/],                             // a deposit, its gifts marked deposited
  ["POST", /^\/finance\/imported-deposited\/undo$/],                     // its Undo (Finance's own)
  ["POST", /^\/imports\/[A-Za-z0-9_-]+\/set-aside\/fix$/],               // set-aside rows written through the import
  ["POST", /^\/imports\/[A-Za-z0-9_-]+\/set-aside\/unfix$/],             // and taken back
  ["POST", /^\/data-health\/merge$/],                                    // one pair, field by field (Data health's Merge)
  ["POST", /^\/data-health\/merges\/[A-Za-z0-9_-]+\/undo$/],             // its Undo
];
function allowedCall(call) {
  const m = String(call && call.method || "").toUpperCase(), p = String(call && call.path || "");
  return ROUTES.some(([mm, re]) => mm === m && re.test(p));
}

module.exports = { LINES, refusal, allowedCall, ROUTES };
