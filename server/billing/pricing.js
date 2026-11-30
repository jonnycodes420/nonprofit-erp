// pricing.js · THE SERVER'S VIEW OF shared/pricing.js (PRICING-2).
//
// There are no prices in this file. Every plan's dollar amount is in
// shared/pricing.js, the one price file the browser, the server, Stripe's
// price script and the census read (Jonathan, 29 Nov 2026). This module only
// gives the server's older callers the shapes they read (TIERS, tierById,
// tierForRecordCount, planDisplayName …), each computed from that file, so
// no caller holds a second copy of a number. `pricing.json` is gone: it was
// the second source, and the app showed "Team $499" from a third
// (closeLink.js's legacy list), which PRICING-2 also removed.
"use strict";
const P = require("../../shared/pricing.js");
const RECORDS = require("../../shared/numbers/records");

// A band in the shape PRICING-1's callers read. `yearlyUsd` is computed
// (ten months for twelve), never written down.
const asTier = b => ({
  id: b.id, name: b.label, band: b.label, maxRecords: b.maxRecords,
  monthlyUsd: b.monthlyUsd, yearlyUsd: P.annualUsd(b.monthlyUsd), setupUsd: b.setupUsd,
  envMonthly: b.envMonthly, envYearly: b.envYearly, envSetup: b.envSetup,
});
const TIERS = P.BANDS.map(asTier);

// Above the top band: no price, Jonathan sets it on /ops.
const TALK_TO_US = { id: P.QUOTE.id, name: P.QUOTE.label, band: P.QUOTE.label, line: P.QUOTE.line, copy: P.QUOTE.line };

// Earlier plans carry no amount and are never measured against a band.
const LEGACY_TIERS = [];

const INTERNAL_TEST = P.INTERNAL_TEST;
const RECORD_SENTENCE = RECORDS.SENTENCE;

const tierById = id => TIERS.find(t => t.id === id) || null;
const legacyTierById = () => null;
const publicTierIds = () => TIERS.map(t => t.id);

// The band a count falls in; null above the top band (the caller shows
// TALK_TO_US, never the biggest band to an org larger than it).
function tierForRecordCount(n) {
  const b = P.bandForRecords(n);
  return b && b.id !== P.QUOTE.id ? tierById(b.id) : null;
}

function priceIdFor(tierId, interval, env) {
  const name = P.priceEnvFor(tierId, interval);
  return name ? ((env || {})[name] || null) : null;
}

// `r2500_yearly` → the band. Also accepts a bare band id.
function tierForPlanValue(plan) {
  const s = String(plan || "");
  if (!s) return null;
  return tierById(s.includes("_") ? s.split("_")[0] : s);
}

module.exports = {
  ...P,
  TIERS, TALK_TO_US, INTERNAL_TEST, LEGACY_TIERS, RECORD_SENTENCE,
  publicTierIds, tierById, legacyTierById, tierForRecordCount, priceIdFor,
  tierForPlanValue,
};
