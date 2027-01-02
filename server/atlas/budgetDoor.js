// server/atlas/budgetDoor.js · FIX-63 item 3. WHAT ATLAS DOES WITH THE DAY'S AI BUDGET SPENT.
//
// It says the budget's one sentence (server/org/aiBudget.js), asks no model, and answers what Steward counts without one
// (how many donors, a briefing, a person's brief). Anything else it says it couldn't look up, with the page that has it.
// It never says the figure isn't in Steward: it didn't look.
"use strict";
const CL = require("./couldntLook");
const { budget } = require("../org/aiBudget");

// A briefing is what the budget's reserve is kept for.
const isBriefing = t => /\b(?:brief(?:ing)?|catch me up|prep(?:are)? me)\b/i.test(String(t || ""));

const gateFor = req => (req.atlasBudget ? Promise.resolve({ ok: false, reason: "ai_budget" }) : null);

// "I couldn't look that up without it. Ask me again after 7:00 PM EST today, or open Reports yourself."
const missed = (req, text, all = []) => CL.couldntLook(text, { all, until: req.atlasBudget.resets, later: !req.atlasBudget.resets });
// FIX-150: the AI account's limit takes the same path as the day's budget. Anything else is null.
const limitOf = e => (e && e.reason === "ai_limit" ? { resets: e.resets, sentence: e.message } : null);

// Ask's own door (routes/why.js): a question may be read by the model while more than the briefings' reserve is left.
// Below it, req.askBudget holds the state and the answer says the budget's sentence.
async function readGate(req, { query, aiGate }) {
  const [gate, b] = await Promise.all([aiGate(req.user.orgId), req.askBudget || budget(query, req.user.orgId)]);
  if (!gate.ok || !(b.spent || b.low)) return gate;
  req.askBudget = b; req.askLookFailed = true;
  return { ok: false, reason: "ai_budget" };
}
// What Ask says it could not look up, and why: { line, page }.
function askMissed(req, typed) {
  const b = req.askBudget, cl = CL.couldntLook(typed, b ? { until: b.resets, later: !b.resets } : undefined);
  return b ? { ...cl, line: `${b.sentence} ${cl.line}` } : cl;
}

// The lines one request writes: "I couldn't find X in Steward" is not something Atlas knows about a question it did not
// look up, so it says it couldn't look instead, once. Something to do ("log a call with Ada") keeps its own words.
function linesOf(req, text, isTask, log) {
  if (!req.atlasBudget || isTask(text)) return log;
  let said = false;
  return async a => {
    if (a.kind !== "not_found") return log(a);
    if (said) return null;
    said = true;
    const { line, link } = missed(req, text);
    return log({ kind: "answer", state: "done", line, link });
  };
}

module.exports = { isBriefing, gateFor, readGate, askMissed, linesOf, missed, limitOf };
