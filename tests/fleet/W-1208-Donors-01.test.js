// fleet: "Gift History Type column mixes payment type and frequency."
// fixed by: HONEST-10
// inputs: the gift type keys stored on staging (cash, check, one-time, ach, daf, stock, refund, wire, online, pledge payment) with and without a monthly plan or a pledge behind them, read by the profile's Gift History (shared/giftWords.js giftKindLabel, giftFrequencyLabel)
//
// HONEST-10 item 6. A gift's type key held either what was given (cash, check, stock) or how often (a form wrote
// "one-time", a pledge "pledge payment"), and one "Type" column printed both, so "Cash", "One-time" and "Pledge payment"
// sat side by side as if they were three kinds. Gift History now has Type (what was given) and How often (one-time, a
// monthly plan, or a pledge payment). Red on main: no giftKindLabel or giftFrequencyLabel; one column read giftTypeLabel.
"use strict";
const path = require("path");
const { ok } = require("../helpers");
const { run } = require("./lib/org");
const ROOT = path.join(__dirname, "..", "..");

run(async () => {
  const W = await import(path.join(ROOT, "shared", "giftWords.js"));
  ok("setup: the two words exist", typeof W.giftKindLabel === "function" && typeof W.giftFrequencyLabel === "function");
  if (typeof W.giftKindLabel !== "function") return;
  ok("Type says what was given, never how often",
    W.giftKindLabel("cash") === "Cash" && W.giftKindLabel("check") === "Check" && W.giftKindLabel("stock") === "Stock"
    && W.giftKindLabel("one-time") === "Not recorded" && W.giftKindLabel("pledge payment") === "Not recorded",
    ["cash", "check", "stock", "one-time", "pledge payment"].map(W.giftKindLabel));
  ok("How often: a monthly plan's gift is Recurring whatever its type key says",
    W.giftFrequencyLabel({ type: "cash", recurring_subscription_id: "rsub_x" }) === "Recurring"
    && W.giftFrequencyLabel({ type: "cash", offline_plan_id: "orp_x" }) === "Recurring");
  ok("How often: a pledge's payment is a Pledge payment, and anything else is One-time",
    W.giftFrequencyLabel({ type: "check", pledge_id: "pl_x" }) === "Pledge payment" && W.giftFrequencyLabel({ type: "pledge payment" }) === "Pledge payment"
    && W.giftFrequencyLabel({ type: "one-time" }) === "One-time" && W.giftFrequencyLabel({ type: "cash" }) === "One-time");
});
