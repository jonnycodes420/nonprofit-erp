// fleet: "Billing embeds the full Customer Agreement (version 2026-10-21) with the band table: Up to 500 $199/mo ($1,990/yr, $250 setup); Up to 2,500 $299 ($2,990, $500); Up to 10,000 $449 ($4,490, $1,000); Up to 25,000 $649 ($6,490, $1,500); Over 25,000 Talk to us. But the Billing pages' own next band sentences quote $399 a month for 501 to 2,500 records (agreement: $299, off by $100/mo) and $529 for 2,501 to 10,000 (agreement: $449, off by $80/mo)."
// fixed by: AGREE-1
// inputs: a made-up org on the 500-record band; GET /public/agreement (what Billing embeds) and GET /billing/status
//
// The Agreement Billing embeds names the same band prices Billing's own sentences quote: each row against
// shared/pricing.js, and the next band's "$N a month" against the Agreement's row for that band.
"use strict";
const { ok, api, BASE } = require("../helpers");
const { freshOrg, run } = require("./lib/org");
const T = require("../lib/agreementTable");
const P = require("../../shared/pricing.js");
const R = require("../../shared/numbers/records");

run(async () => {
  const ORG = "org_fleet_w1202b01";
  const tok = await freshOrg(ORG, "Fleet W-1202-Billing-01 (test)", { sql: `UPDATE orgs SET plan='r500_monthly', subscription_status='trialing' WHERE id=$1` });
  const doc = await fetch(BASE + "/public/agreement").then(r => r.json());
  const diffs = T.differences(doc.markdown || "", P, R);
  ok("the Agreement Billing embeds says every band's price, the quote row and the record window pricing.js and records.js say", diffs.length === 0, diffs);
  const b = (await api("GET", "/billing/status", tok)).body || {};
  const row = b.nextBand && T.rowFor(doc.markdown, (P.bandById(b.nextBand.id) || {}).maxRecords);
  const said = /records: \$([\d,]+) a month/.exec((b.nextBand && b.nextBand.sentence) || "");
  ok("Billing's next-band sentence quotes the Agreement's own row for that band",
    !!row && !!said && Number(said[1].replace(/,/g, "")) === row.monthly && row.monthly === P.bandById(b.nextBand.id).monthlyUsd, { sentence: b.nextBand && b.nextBand.sentence, row });
});
