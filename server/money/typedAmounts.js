// server/money/typedAmounts.js · FIX-70 item 4. AN AMOUNT A WRITE SENDS IS READ ONCE, BEFORE ITS ROUTE.
//
// "abc123" saved as $123 and "12abc" as $12: some routes used parseFloat, which reads the digits at the front and
// drops the rest, and some turned what they couldn't read into 0 or nothing. Every POST, PUT and PATCH passes through
// here after the JSON parser. Each money field, by name, is read by the one reader (shared/numbers/amount.js): one it
// can't read is refused with a plain sentence before the route runs, so nothing is half-written, and "$1,250.00"
// arrives at the route as "1250". A blank is left for the route to judge. The file doors (imports, sheets, deposits
// pasted from a bank) read their own cells and set aside what they can't, and Atlas reads its own words. A gift from another
// tool (/api/v1/gifts, server/org/apiInput.js) is read by the same reader there, refusing more than two decimals (FIX-110).
"use strict";

const AMOUNT = require("../../shared/numbers/amount");

const DOLLARS = new Set(["amount", "amountAwarded", "amountRequested", "askAmount", "awardMin", "awardMax", "bidIncrement", "buyNow",
  "committedAmount", "committed_amount", "cost", "revenue", "received", "dollarThreshold", "dollar_threshold", "estimated_value", "estimatedValue", "fmv",
  "giftAmount", "goalAmount", "goal_amount", "memberPrice", "otherIncomeThisYear", "personalGoalAmount", "teamGoalAmount", "price",
  "quidProQuoValue", "slipTotal", "soft_credit_amount", "softCreditAmount", "match_expected_amount", "scAmount", "matchAmount", "startingBid",
  "targetAmount", "target_amount", "monthlyUsd", "annualUsd", "setupUsd", "setup_fee"]);
// Short names that mean money only on their own route.
const ON_ROUTE = [[/^\/settings\/giving-levels/, ["mid", "major"]], [/^\/(receipts\/year-end|settings\/gift-check)/, ["over"]]];
const CENTS = /(?:^c|C|_c)ents$/;
const OWN_READER = /^\/(api\/v1\/gifts|donors\/import|gifts\/import|grants\/import|screening\/import|history-import|old-reports|import|sheet|deposits\/(preview|read|parse)|reconcile|atlas|agent|ask|voice|talk|webhooks?|stripe\/webhook|billing\/webhook|push|ops\/(imports|sales\/import)|setup\/runs|admin\/orgs\/[^/]+\/setup|journeys\/preview|email|templates|portal-page|reports)(\/|-|$)/;

// A saved mapping says which column is the amount ({ amount: "Amount" }); words and designs aren't amounts either.
const NOT_AMOUNTS = new Set(["mapping", "mappings", "columns", "headers", "fields", "labels", "where", "blocks", "design", "draft"]);

const refusal = typed => `"${String(typed).trim().slice(0, 40)}" is not a real amount. Type it in numbers, like 250 or 1,250.00. Nothing was saved.`;
const PLAIN = /^-?\d+(?:\.\d{0,2})?$/;

// Reads the money fields of `body` in place. Returns the first one it can't read, { field, value }, or null.
function readAmounts(body, also = new Set(), depth = 0) {
  if (depth > 5 || !body || typeof body !== "object") return null;
  for (const k of Object.keys(body)) {
    const v = body[k];
    if (NOT_AMOUNTS.has(k)) continue;
    if (v && typeof v === "object") { const bad = readAmounts(v, also, depth + 1); if (bad) return bad; continue; }
    if (typeof v !== "string" || Array.isArray(body) || !v.trim()) continue;
    if (CENTS.test(k)) { if (!/^-?\d+(?:\.0+)?$/.test(v.trim())) return { field: k, value: v }; continue; }
    if (!DOLLARS.has(k) && !also.has(k)) continue;
    if (PLAIN.test(v.trim())) { body[k] = v.trim(); continue; }
    const { cents } = AMOUNT.readAmount(v);
    if (cents == null) return { field: k, value: v };
    body[k] = String(cents / 100);
  }
  return null;
}

function typedAmounts() {
  return (req, res, next) => {
    if (!["POST", "PUT", "PATCH"].includes(req.method) || !req.body || typeof req.body !== "object" || OWN_READER.test(req.path)) return next();
    const bad = readAmounts(req.body, new Set(ON_ROUTE.filter(([re]) => re.test(req.path)).flatMap(([, keys]) => keys)));
    if (!bad) return next();
    const sentence = refusal(bad.value);
    return res.status(400).json({ error: sentence, message: sentence, sentence, field: bad.field, code: "invalid_money" });
  };
}

module.exports = { typedAmounts, readAmounts, refusal, DOLLARS, OWN_READER };
