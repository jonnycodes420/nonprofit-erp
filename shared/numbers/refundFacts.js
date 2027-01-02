// shared/numbers/refundFacts.js · QBO-2 item 3. EVERY REFUND STEWARD KNOWS OF, AS ONE LIST WITH A KEY EACH.
//
// Two shapes: a linked negative gift row (Record a refund, PayPal, Square), keyed row:<id>; and what Stripe took back, which
// comes off the gift or deletes it and leaves a row in gift_refund_facts, keyed fact:<id>. A fact marked reversed is money
// that came back (a dispute won on appeal) and is no refund. Nothing here is a total of giving.
"use strict";
const { LOSS } = require("./refunds");

const ROW_KEY = r => `'row:' || ${r}.id`, FACT_KEY = f => `'fact:' || ${f}.id`;

// The keys of every refund already on gift `g`, read in the same statement as its amount.
const REFUND_KEYS_SQL = (g = "g") => `ARRAY(SELECT ${ROW_KEY("rk")} FROM gifts rk WHERE rk.org_id = ${g}.org_id AND rk.refund_of = ${g}.id AND rk.amount < 0
     UNION ALL SELECT ${FACT_KEY("fk")} FROM gift_refund_facts fk WHERE fk.org_id = ${g}.org_id AND fk.gift_id = ${g}.id AND fk.reversed_at IS NULL)`;
// Every refund, with the Stripe payment it was made on when there is one. Args: org, org.
const REFUNDS_SQL = `SELECT ${ROW_KEY("r")} AS key, r.refund_of AS gift_id, r.id AS row_id, -ROUND(r.amount * 100)::bigint AS cents, LEFT(r.date, 10) AS day, o.stripe_payment_id
      FROM gifts r LEFT JOIN gifts o ON o.org_id = r.org_id AND o.id = r.refund_of WHERE r.org_id = ? AND r.refund_of IS NOT NULL AND r.amount < 0
    UNION ALL SELECT ${FACT_KEY("f")}, f.gift_id, NULL, f.cents, f.refunded_on, f.stripe_payment_id
      FROM gift_refund_facts f WHERE f.org_id = ? AND f.reversed_at IS NULL`;
// The cents Stripe took back off the gift of sent row `b`, less any taken off before it was sent (b.netted_refunds).
const BACK_SINCE_SQL = b => `COALESCE((SELECT SUM(f.cents) FROM gift_refund_facts f WHERE f.org_id = ${b}.org_id AND f.gift_id = ${b}.gift_id AND f.reversed_at IS NULL
       AND NOT COALESCE(${b}.netted_refunds, '[]'::jsonb) @> to_jsonb(${FACT_KEY("f")})), 0)`;
// Sent row `s`: its gift was deleted here, and not because Stripe gave all of it back.
const VOIDED_SQL = s => `NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = ${s}.org_id AND g.id = ${s}.gift_id) AND ${BACK_SINCE_SQL(s)} < ${s}.amount_cents`;
// Sent refund `s` (keyed by source_key): the refund it was is no longer on file.
const TAKEN_BACK_SQL = s => `NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = ${s}.org_id AND ${ROW_KEY("g")} = ${s}.source_key)
        AND NOT EXISTS (SELECT 1 FROM gift_refund_facts f WHERE f.org_id = ${s}.org_id AND ${FACT_KEY("f")} = ${s}.source_key AND f.reversed_at IS NULL)`;

// The cents already on file as given back on one gift, however they got there; `disputed` is the part of `rows` a bank took
// (disputeRows.js), which Stripe never counts as refunded. Args: org, gift, org, gift.
const ON_FILE_SQL = `SELECT (SELECT COALESCE(SUM(f.cents), 0) FROM gift_refund_facts f WHERE f.org_id = ? AND f.gift_id = ? AND f.reversed_at IS NULL) AS facts,
    r.rows, r.disputed FROM (SELECT COALESCE(SUM(-ROUND(x.amount * 100)), 0) AS rows, COALESCE(SUM(-ROUND(x.amount * 100)) FILTER (WHERE ${LOSS("x")}), 0) AS disputed
       FROM gifts x WHERE x.org_id = ? AND x.refund_of = ?) r`;
// SQL: the cents Stripe took back off gift `gift` of org `org`, a dispute that was won since included: that money was there. FIX-231.
const TAKEN_BACK = (org, gift) => `(SELECT COALESCE(SUM(rf.cents), 0) FROM gift_refund_facts rf WHERE rf.org_id = ${org} AND rf.gift_id = ${gift})`;
// One refund fact as the row a figure opens. Args: org, fact id.
const factRowSql = `SELECT f.id, 'refund' AS type, d.id AS donor_id, COALESCE(d.name, 'A donor') AS name, f.refunded_on AS date, -ROUND(f.cents::numeric / 100, 2) AS amount,
    'Given back through Stripe' AS detail FROM gift_refund_facts f LEFT JOIN gifts g ON g.org_id = f.org_id AND g.id = f.gift_id
    LEFT JOIN donors d ON d.org_id = f.org_id AND d.id = g.donor_id AND d.deleted_at IS NULL AND d.erased_at IS NULL WHERE f.org_id = ? AND f.id = ?`;

module.exports = { ON_FILE_SQL, factRowSql, REFUND_KEYS_SQL, REFUNDS_SQL, BACK_SINCE_SQL, VOIDED_SQL, TAKEN_BACK_SQL, TAKEN_BACK };
