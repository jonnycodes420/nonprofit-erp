// server/qbo/sentRows.js · FIX-296 part 2. EVERY GIFT BESIDE ITS ROW FOR THE COMPANY CONNECTED NOW.
//
//   STANDING(...)     every gift since the start day, or with no date, or sent and changed since: one row each, with the total
//                     it is in when SQL can tell ("in", "not"), or "look" when server/qbo/standing.js has to.
//   SENT_TODAY(...)   the sent gifts named by id, as they are today, with what was kept about each.
// What a gift is and what it comes to are shared/numbers/' own (sentGift.js, money.js, booksGifts.js).
"use strict";
const { MONEY, GIFT, LIVE } = require("../../shared/numbers/money"), BG = require("../../shared/numbers/booksGifts");
const { SENT_KEY, TYPE, UNDATED, NET_CENTS, SINCE, NOT_SENDABLE } = require("../../shared/numbers/sentGift");

// `s` is the gift's row for the company connected now. Args: org, since.
function STANDING({ types, realm, open, vendor = "quickbooks" }) {
  const same = `(s.sent_key IS NOT NULL AND s.sent_key = ${SENT_KEY("g")} AND s.change_try IS NULL AND s.ask_customer IS NULL)`;
  return `SELECT g.id, g.donor_id, LEFT(COALESCE(g.date, ''), 10) AS day, ${NET_CENTS("g")} AS cents, ${UNDATED("g")} AS undated, ${TYPE("g")} IN (${types}) AS in_kind, g.read_from_vendor IS NOT NULL AS was_read, s.status,
      CASE WHEN s.status = 'synced' AND ${same} THEN CASE WHEN ${NOT_SENDABLE("g", types)} THEN 'not' ELSE 'in' END
           WHEN s.status = 'synced' THEN 'look' WHEN s.status = 'skipped' THEN 'not'
           WHEN s.id IS NOT NULL AND ${open("s")} THEN 'look'
           WHEN ${NOT_SENDABLE("g", types)} THEN 'not' ELSE 'look' END AS stands
    ${BG.FROM}
    LEFT JOIN gift_bookkeeping_syncs s ON s.org_id = g.org_id AND s.gift_id = g.id AND s.vendor = '${vendor}' AND s.realm_id = ${realm}
   WHERE g.org_id = ? AND ${LIVE("d")} AND ${NET_CENTS("g")} > 0 AND COALESCE(g.is_sample, false) = false
     AND (${GIFT("g")} OR (s.status = 'synced' AND NOT ${same}))
     AND (${UNDATED("g")} OR ${SINCE("g")} OR s.status = 'synced' OR (s.id IS NOT NULL AND s.status <> 'skipped' AND ${open("s")}))`;
}
// The sent gifts named by id, as they are today, with what was kept about each. Args: org, vendor, realm, ids.
const SENT_TODAY = ({ kind, givenBack, places }) => `SELECT g.id, g.donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name, d.email AS donor_email, LEFT(COALESCE(g.date, ''), 10) AS date,
      ROUND(g.amount::numeric * 100)::bigint AS gift_cents, ${NET_CENTS("g")} AS net_cents, 0 AS fee_cents, ${givenBack} AS fmv_cents, ${kind} AS kind, g.type, g.fund_id, f.name AS fund_name, g.campaign_id, c.name AS campaign_name, ${MONEY("g")} AS is_money,
      ${SENT_KEY("g")} AS now_key, ${require("../../shared/numbers/refundFacts").BACK_SINCE_SQL("s")}::bigint AS back_cents,
      s.netted_refunds,
      s.id AS sync_id, s.qbo_id, s.txn_type, s.amount_cents, s.sent_lines, s.account_id, s.class_id, s.sent_on, s.customer_id, s.sent_customer, s.sent_donor_id, s.sent_key, s.read_back_at, s.change_try, s.ask_customer, s.error, s.synced_at, s.deposit_account_id,
      COALESCE(s.sent_customer, (SELECT b.customer_name FROM bookkeeping_customers b WHERE b.org_id = s.org_id AND b.vendor = s.vendor AND b.realm_id = s.realm_id AND b.customer_id = s.customer_id LIMIT 1)) AS customer_name,
      (SELECT b.customer_id FROM bookkeeping_customers b WHERE b.org_id = s.org_id AND b.vendor = s.vendor AND b.realm_id = s.realm_id AND b.donor_id = g.donor_id LIMIT 1) AS today_customer,
      EXISTS (SELECT 1 FROM bookkeeping_customers b ${BG.toPerson("bd", "b", "b.org_id")} WHERE bd.id IS NOT NULL AND b.org_id = s.org_id AND b.vendor = s.vendor AND b.realm_id = s.realm_id AND b.customer_id = s.customer_id AND b.donor_id <> g.donor_id) AS customer_is_anothers,
      EXISTS (SELECT 1 FROM bookkeeping_entries e WHERE e.org_id = s.org_id AND e.vendor = s.vendor AND e.realm_id = s.realm_id AND e.kind = 'refund' AND e.gift_id = g.id AND (e.status IN ('synced', 'sending') OR COALESCE(e.send_step, '') = 'posted')) AS refund_went
    FROM gift_bookkeeping_syncs s ${BG.toGift("g", "s.gift_id", "s.org_id")} ${BG.toPerson("d", "g", "g.org_id")} ${places}
   WHERE s.org_id = ? AND s.vendor = ? AND s.realm_id = ? AND s.status = 'synced' AND g.id = ANY(?) AND d.id IS NOT NULL`;

module.exports = { STANDING, SENT_TODAY };
