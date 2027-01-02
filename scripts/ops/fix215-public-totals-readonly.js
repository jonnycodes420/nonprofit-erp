// scripts/ops/fix215-public-totals-readonly.js · FIX-215. PUBLIC TOTALS THAT STILL COUNT MONEY GIVEN BACK. READS ONLY.
//
//   DATABASE_URL=... node scripts/ops/fix215-public-totals-readonly.js [--ids]
//
// One read-only transaction. It prints counts for each organization's id, and with --ids the gift ids. Never a name or an amount.
// Nothing here needs repairing: every line comes right by itself when FIX-215 is live, because the totals are worked out each time
// they are read. Run it again after the Ship and the counts are the same, because no record changes; only what the pages say does.
"use strict";
const { Client } = require("pg");
const BACK = "EXISTS (SELECT 1 FROM gifts r WHERE r.org_id = g.org_id AND r.refund_of = g.id)";
const COUNTS = `g.refund_of IS NULL AND NOT (g.amount_asked_at IS NOT NULL AND g.amount_confirmed_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM donors d WHERE d.id = g.donor_id AND d.org_id = g.org_id AND (d.deleted_at IS NOT NULL OR d.erased_at IS NOT NULL))`;
const GIFT = "SELECT DISTINCT g.org_id, g.id FROM gifts g";
const PAIR = `${GIFT} JOIN gifts r ON r.org_id = g.org_id AND r.refund_of = g.id`;
const OUT = (g, c) => `((${c}.start_date IS NOT NULL AND LEFT(${g}.date, 10) < ${c}.start_date::text) OR (${c}.end_date IS NOT NULL AND LEFT(${g}.date, 10) > ${c}.end_date::text))`;
const KINDS = {
  "PUBLIC, TOO HIGH: a giving page with no campaign still counts a gift given back in part or in full":
    `${GIFT} JOIN giving_pages p ON p.id = g.giving_page_id AND p.org_id = g.org_id WHERE p.campaign_id IS NULL AND ${COUNTS} AND ${BACK}`,
  "PUBLIC, TOO HIGH: a fundraiser's page, and its team, still count one": `${GIFT} WHERE g.peer_fundraiser_id IS NOT NULL AND ${COUNTS} AND ${BACK}`,
  "PUBLIC, TOO HIGH: a campaign's bar still counts one, because the refund came after its last day":
    `${PAIR} JOIN campaigns c ON c.id = g.campaign_id AND c.org_id = g.org_id WHERE ${COUNTS} AND NOT ${OUT("g", "c")} AND ${OUT("r", "c")}`,
  "A refund that counts against a different campaign from its gift's": `${PAIR} WHERE ${COUNTS} AND r.campaign_id IS DISTINCT FROM g.campaign_id`,
  "A campaign goes down by the refund of a gift nobody has confirmed, which it doesn't count":
    `${PAIR} WHERE g.campaign_id IS NOT NULL AND r.campaign_id = g.campaign_id AND g.amount_asked_at IS NOT NULL AND g.amount_confirmed_at IS NULL`,
  "Could be in a public list of recent gifts: a page's, a fundraiser's or a campaign's gift given back in full":
    `${GIFT} WHERE g.refunded_in_full AND ${COUNTS} AND (g.giving_page_id IS NOT NULL OR g.peer_fundraiser_id IS NOT NULL OR g.campaign_id IS NOT NULL)`,
  "Staff only: an event still counts a gift given back": `${PAIR} WHERE g.event_id IS NOT NULL AND r.event_id IS DISTINCT FROM g.event_id AND ${COUNTS}`,
  "Staff only: an auction still counts a payment given back": `${PAIR} JOIN auction_items i ON i.org_id = g.org_id AND i.paid_gift_id = g.id WHERE ${COUNTS}`,
};
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await c.connect();
  await c.query("BEGIN READ ONLY");
  await c.query("SET LOCAL statement_timeout = '60s'");
  for (const [what, sql] of Object.entries(KINDS)) {
    const rows = (await c.query(sql)).rows, by = {};
    for (const r of rows) (by[r.org_id] = by[r.org_id] || []).push(r.id);
    console.log(`${what}: ${rows.length}`);
    for (const [org, ids] of Object.entries(by)) console.log(`   ${org}: ${ids.length}${process.argv.includes("--ids") ? "  " + ids.join(" ") : ""}`);
  }
  await c.query("ROLLBACK"); await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
