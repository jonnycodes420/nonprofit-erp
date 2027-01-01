// shared/numbers/sentGift.js · FIX-296 part 2. A GIFT AS IT WAS WHEN IT WENT TO QUICKBOOKS.
//
//   SENT_KEY(g)       what an entry in QuickBooks is made from, in one line: the amount, day, person, fund, campaign, type, the
//                     value given back, and the fund lines. Kept with the gift when it goes; the same line today means nobody
//                     changed it. A different line only means it is worth looking (server/qbo/changed.js decides).
//   NET_CENTS(g)      its amount today, less what was refunded: what every total on the QuickBooks panel counts.
//   NOT_SENDABLE(g)   in-kind or stock, no date, or it came from QuickBooks.
// The gift's side only. Which row of which company it is read beside is server/qbo/sentRows.js's.
"use strict";
const { MONEY } = require("./money");
const { NET_AMOUNT } = require("./refunds");

const TYPE = g => `LOWER(TRIM(COALESCE(${g}.type, '')))`;
const UNDATED = (g = "g") => `(${g}.date IS NULL OR ${g}.date = '')`;
const SENT_KEY = (g = "g") => `CONCAT_WS('|', ROUND(${g}.amount::numeric * 100)::bigint, LEFT(COALESCE(${g}.date, ''), 10), COALESCE(${g}.donor_id, ''), COALESCE(${g}.fund_id, ''), COALESCE(${g}.campaign_id, ''),
    ${TYPE(g)}, ROUND(COALESCE(${g}.quid_pro_quo_value, 0)::numeric * 100)::bigint, ${MONEY(g)},
    COALESCE((SELECT STRING_AGG(kl.fund_id || ':' || ROUND(kl.amount::numeric * 100)::bigint, ',' ORDER BY kl.fund_id) FROM gift_fund_lines kl WHERE kl.org_id = ${g}.org_id AND kl.gift_id = ${g}.id), ''))`;
const NET_CENTS = (g = "g") => `ROUND(${NET_AMOUNT(g)}::numeric * 100)::bigint`;
// Money that never reached a bank (`types`: the list as SQL), or came from QuickBooks in the first place.
const NOT_SENDABLE = (g, types) => `(${TYPE(g)} IN (${types}) OR ${g}.read_from_vendor IS NOT NULL OR ${UNDATED(g)})`;

// Dated on or after the day sending starts. Args: the day.
const SINCE = (g = "g") => `${g}.date >= ?`;

module.exports = { SENT_KEY, TYPE, UNDATED, NET_CENTS, SINCE, NOT_SENDABLE };
