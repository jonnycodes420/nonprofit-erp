// server/qbo/entryFigure.js · QBO-2. WHAT A REFUND, A REGISTER SALE OR A VOID IN PENDING OPENS: its one row.
//
// `of` says where the row is kept: fact (a refund Stripe reported), sale (the register), gift (what went for a gift voided
// here), row-sent and fact-sent (what went for a refund since taken back). A linked refund row opens as the gift row it is.
"use strict";
const { SOURCES } = require("../figures/registry");
const { toLivePerson } = require("../../shared/numbers/booksGifts"), { factRowSql } = require("../../shared/numbers/refundFacts");

const payer = s => `COALESCE((SELECT customer_name FROM bookkeeping_customers b WHERE b.org_id = ${s}.org_id AND b.vendor = ${s}.vendor AND b.realm_id = ${s}.realm_id AND b.customer_id = ${s}.customer_id LIMIT 1), 'A donor')`;
const sent = (table, key, where) => `SELECT s.id, 'sent to quickbooks' AS type, NULL AS donor_id, ${payer("s")} AS name, ${require("../../shared/numbers/orgTime").orgDayTextSql("s.synced_at", "s.org_id")} AS date,
    ROUND(s.amount_cents::numeric / 100, 2) AS amount, CONCAT_WS(' ', s.txn_type, s.qbo_id) AS detail FROM ${table} s WHERE s.org_id = ? AND s.status = 'synced' AND ${key} = ?${where}`;
const maybe = (table, sign) => `SELECT s.id, 'tried' AS type, NULL AS donor_id, ${payer("s")} AS name, LEFT(COALESCE(s.sent_on, ''), 10) AS date,
    ROUND(${sign} * s.amount_cents::numeric / 100, 2) AS amount, 'Sent, with no answer yet' AS detail FROM ${table} s WHERE s.org_id = ? AND s.id = ? AND s.status <> 'synced'`;
const SQL = {
  "open-gift": maybe("gift_bookkeeping_syncs", "1"),
  "open-entry": maybe("bookkeeping_entries", "(CASE WHEN s.kind = 'refund' THEN -1 ELSE 1 END)"),
  fact: factRowSql,
  sale: `SELECT p.id, 'sale' AS type, d.id AS donor_id, COALESCE(p.buyer_name, d.name, 'Register sale') AS name, LEFT(p.occurred_on, 10) AS date,
    ROUND((p.total_cents - p.gift_cents)::numeric / 100, 2) AS amount, 'Sold at the register' AS detail FROM pos_sales p ${toLivePerson("d", "p.person_id", "p.org_id")} WHERE p.org_id = ? AND p.id = ?`,
  gift: sent("gift_bookkeeping_syncs", "s.gift_id", ""),
  went: sent("gift_bookkeeping_syncs", "s.gift_id", " AND s.vendor = 'quickbooks' AND s.realm_id = COALESCE((SELECT c.realm_id FROM bookkeeping_connections c WHERE c.org_id = s.org_id AND c.vendor = 'quickbooks' AND c.status <> 'disconnected' LIMIT 1), '')"),
  "row-sent": sent("bookkeeping_entries", "s.source_key", " AND s.kind = 'refund'"),
  "fact-sent": sent("bookkeeping_entries", "s.source_key", " AND s.kind = 'refund'"),
};
const OPEN = "What Steward tried to send to QuickBooks for this, with no answer yet.";
const WORDS = { "open-gift": OPEN, "open-entry": OPEN, went: "What Steward sent to QuickBooks for this gift.", fact: "What Stripe gave back on this gift.", sale: "What was sold at the register in this sale, without any donation in it." };

SOURCES["qbo-entry"] = {
  label: "One entry for QuickBooks",
  measure: () => "sum",
  params: { of: "id:required", id: "id:required" },
  sentence: p => WORDS[p.of] || "What Steward sent to QuickBooks for this, before it was voided here.",
  sql: (orgId, p) => ({ sql: SQL[p.of] || `${SQL.fact} AND FALSE`, args: [orgId, p.of.endsWith("-sent") ? `${p.of.slice(0, -5)}:${p.id}` : p.id] }),
};

// The source behind one row of Pending. `key` is row:<id> or fact:<id> for a refund.
const of = (what, id) => ({ key: "qbo-entry", params: { of: what, id } });
const ofRefund = (key, isSent) => { const i = key.indexOf(":"), k = key.slice(0, i), id = key.slice(i + 1); return isSent ? of(`${k}-sent`, id) : k === "row" ? { key: "one-gift", params: { id } } : of(k, id); };
module.exports = { of, ofRefund };
