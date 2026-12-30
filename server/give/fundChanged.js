// server/give/fundChanged.js · FIX-236. WHAT A DONOR IS TOLD WHEN THEIR MONTHLY GIFT'S FUND CHANGES.
//
// A fund with no public name isn't named to a donor (FIX-82). The email about one read "now supports . Future charges…".
"use strict";
const { storedCentsOr0 } = require("../money/cents");

function fundChangedWords({ amount, interval, org, fundId, fundPublic }) {
  const gift = `Your $${(storedCentsOr0(amount) / 100).toLocaleString()}/${interval || "month"} recurring gift to ${org}`;
  if (!fundId) return `${gift} is no longer designated to a specific fund; it will support the organization's general work.`;
  if (!fundPublic) return `${gift} now supports a different part of its work. The amount and the day haven't changed.`;
  return `${gift} now supports ${fundPublic}. Future charges will be designated there.`;
}

module.exports = { fundChangedWords };
