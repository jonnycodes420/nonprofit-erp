// shared/numbers/askRows.js · FIX-85. WHAT THE ONE RULE FOR ASKS READS ABOUT SOME PEOPLE, FOR A MOVE MADE AT THE REQUEST.
//
// donorId -> { dated, stated, roomKnown, L12 }, the shape insights.js oneAsk takes: their gifts net of refunds, newest
// first, what the old system stated, whether room to give is known, and their last twelve months.
"use strict";
const ASK = require("./ask"), NM = require("./nextMove"), { LAST_GIFT_ORDER } = require("./lastGift");
const { GIFT } = require("./money"), { NET_AMOUNT } = require("./refunds"), { CONFIRMED } = require("./giftCheck");

async function askRows(query, orgId, ids, today) {
  const [gifts, l12, known, stated] = await Promise.all([
    query(`SELECT g.donor_id, LEFT(g.date, 10) AS date, ROUND((${NET_AMOUNT("g")}) * 100)::float8 AS amount_cents FROM gifts g
            WHERE g.org_id = ? AND g.donor_id = ANY(?::text[]) AND ${GIFT("g")} AND ${CONFIRMED("g")} ORDER BY ${LAST_GIFT_ORDER}`, [orgId, ids]),
    NM.last12For(query, orgId, ids, today), ASK.roomKnown(query, orgId, ids),
    query(`SELECT id, ROUND(COALESCE(imported_total, 0) * 100)::float8 AS cents, imported_gift_count AS count, ROUND(COALESCE(imported_last_gift_amount, 0) * 100)::float8 AS last_cents,
                  LEFT(imported_first_gift_date::text, 10) AS first_date, LEFT(imported_last_gift_date::text, 10) AS last_date
             FROM donors WHERE org_id = ? AND id = ANY(?::text[]) AND imported_import_id IS NOT NULL AND COALESCE(imported_total, 0) > 0`, [orgId, ids])]);
  const of = new Map(ids.map(id => [id, []]));
  for (const g of gifts) of.get(g.donor_id).push(g);
  const st = new Map(stated.map(s => [s.id, { cents: s.cents, count: Number(s.count) || 0, lastCents: s.last_cents, firstDate: s.first_date, lastDate: s.last_date }]));
  return new Map(ids.map(id => [id, { dated: of.get(id), stated: st.get(id) || null, roomKnown: known.has(id), L12: l12.get(id) || 0 }]));
}

module.exports = { askRows };
