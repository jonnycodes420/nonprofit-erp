// shared/numbers/ladderGifts.js · HONEST-10 item 3. THE GIFTS A FORM'S SUGGESTED AMOUNTS ARE BUILT FROM.
//
// Fleet: "the second giving page says 'the middle gift of the last 337 was $25' while Posted gifts are 292". The ladder
// read every row above zero, so it counted gifts of people since deleted and gifts dated after today, which no other
// count does. It now reads a gift the way every count does (money.js GIFT: money above zero, not a credit, not refunded
// in full, on or before today; LIVE: a person not deleted), over the org's last 24 months, newest first, at most 2,000.
// Cover-the-fee comes off first: what the donor meant to give is what an amount is built from.
"use strict";
const { GIFT, LIVE } = require("./money");
const orgTime = require("./orgTime");

const SQL = pageOnly => `SELECT round((g.amount - COALESCE(g.cover_fee_amount,0)) * 100)::bigint AS cents
     FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
    WHERE g.org_id = ? ${pageOnly ? "AND g.giving_page_id = ?" : ""}
      AND g.date >= (${orgTime.orgTodaySql(orgTime.orgTzSql("g.org_id"))} - INTERVAL '24 months')::date::text
      AND ${GIFT("g")} AND ${LIVE("d")}
    ORDER BY g.date DESC NULLS LAST LIMIT 2000`;

// In cents: this form's gifts, or with no page id the organization's.
async function ladderGiftCents(query, orgId, givingPageId = null) {
  const rows = await query(SQL(!!givingPageId), givingPageId ? [orgId, givingPageId] : [orgId]);
  return rows.map(r => Number(r.cents));
}

module.exports = { ladderGiftCents };
