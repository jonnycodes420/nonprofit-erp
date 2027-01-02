// fleet: "Billing states the current band (up to 500 records) at $249 a month and the next band at $399 a month; the withdrawn order SW-2026-0032 is $3,990 a year ... $3,990 is 10 x $399, the NEXT band."
// fixed by: HONEST-8
// inputs: the staging walk's deal (server/admin/sales/walkDeal.js make) for a walk org with up to 500 records, against Sales settings' default plans, through a stand-in database; the band words Billing shows (shared/pricing.js bandWords)
//
// HONEST-8 item 2. The walk's step 9b (and step 9) always quoted the "501 to 2,500 records" plan yearly, so the walk org,
// which holds up to 500 records, was sent an order at 10 x $399 = $3,990: the next band's price, which is also why the
// order number moved three times on Dec 5 (0020, 0024, 0032) with no fleet action. The walk now quotes the walk org's
// own band, and Billing says the band an order was written for beside the org's own (tests/onboard1 §4). Red on main:
// the quote was $3,990 and there were no band words.
"use strict";
const path = require("path");
const { ok } = require("../helpers");
const { run } = require("./lib/org");
const ROOT = path.join(__dirname, "..", "..");

// A stand-in for the database: answers the reads make() and the quote save make, and keeps the quote written.
function fakeCtx() {
  let quote = null;
  const query = async (sql, args) => {
    if (/FROM sales_stages/.test(sql)) return [{ id: "sst_1", pipeline_id: "spi_1" }];
    if (/FROM sales_settings/.test(sql)) return [];
    if (/FROM sales_deals WHERE id/.test(sql)) return [{ id: args[0], name: "walk" }];
    if (/status IN \('accepted', 'ordered'\)/.test(sql)) return [];
    if (/MAX\(version\)/.test(sql)) return [{ n: 1 }];
    if (/SELECT price_cents, plan_name FROM sales_quotes/.test(sql)) return [quote];
    return [];
  };
  const run = async (sql, args) => { if (/INSERT INTO sales_quotes/.test(sql)) quote = { plan_name: args[4], tier_id: args[5], price_cents: args[9] }; };
  return { query, run, get quote() { return quote; } };
}

run(async () => {
  const WD = require(path.join(ROOT, "server", "admin", "sales", "walkDeal.js"));
  const P = require(path.join(ROOT, "shared", "pricing.js"));
  const who = { id: "system:test", name: "test" }, signer = { first: "Wren", last: "Walker", title: "Director" };
  const startOn = require("../clock").dayOffset(60);   // well past the quote's lead days, on the test's own clock
  const ctx = fakeCtx();
  const band = P.bandForRecords(212);
  const r = await WD.make(ctx, { orgId: "org_fleet_w1206", orgName: "Walk", tag: "abc123", startOn, signer, who, bandId: band.id });
  ok("the walk's yearly order for an org with 212 records is at its own band: $1,490 a year, never the next band's $3,990",
    r.ok && ctx.quote.tier_id === "b500" && r.quoteCents === 149000 && r.quoteCents !== 399000, { r, quote: ctx.quote });
  ok("Billing's words for the order's band and the org's band are one rung each, with both cadences",
    P.bandWords(P.bandById("b2500")) === "1,001 to 2,500 records: $399 a month, or $3,990 a year (ten months' price for twelve months, about $332.50 a month)" && P.bandWords(band) === "Up to 500 records: $149 a month, or $1,490 a year (ten months' price for twelve months, about $124.17 a month)");
});
