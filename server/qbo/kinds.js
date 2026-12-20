// server/qbo/kinds.js · QBO-2 item 2. EVERY KIND OF INCOME, AND THE ACCOUNT IT HAS TO LAND ON.
//
// A gift row can be a one-time gift, a recurring charge, a match, a gift to a peer-to-peer page, a ticket, a membership
// or an auction item. Two things follow from the kind:
//   · THE PART THAT IS NOT A GIFT. A ticket, a membership or an item gives something back, at a fair market value Steward
//     keeps on the gift (gifts.quid_pro_quo_value). That part is a sale. It goes on the account chosen for its kind and
//     never on the fund's, and with none chosen the whole gift waits, because either guess would be wrong in the books.
//   · AN ACCOUNT OF ITS OWN, IF THE ORG WANTS ONE, for recurring, matching and peer-to-peer gifts. Left blank they follow
//     their campaign, then their fund. A campaign with an account always wins, so a peer-to-peer gift is credited to the
//     campaign its fundraiser is raising for.
"use strict";

const GIFT_KINDS = [
  { key: "recurring", label: "Recurring gifts" },
  { key: "peer", label: "Peer-to-peer gifts" },
  { key: "matching", label: "Matching gifts" },
];
const SALE_KINDS = [
  { key: "ticket", label: "Event tickets", part: "The ticket's value", one: "ticket" },
  { key: "membership", label: "Memberships", part: "The membership's benefits", one: "membership" },
  { key: "sale", label: "Auction and store sales", part: "The item's value", one: "sale" },
];
const ALL = new Set([...GIFT_KINDS, ...SALE_KINDS].map(k => k.key));
const saleKind = key => SALE_KINDS.find(k => k.key === key) || SALE_KINDS[2];

// What gift row `g` is, most specific first. Anything else that gave something back is a sale.
const KIND_SQL = (g = "g") => `CASE
    WHEN EXISTS (SELECT 1 FROM event_attendees ea WHERE ea.org_id = ${g}.org_id AND ea.registration_gift_id = ${g}.id) THEN 'ticket'
    WHEN EXISTS (SELECT 1 FROM memberships mb WHERE mb.org_id = ${g}.org_id AND mb.gift_id = ${g}.id) THEN 'membership'
    WHEN EXISTS (SELECT 1 FROM auction_items ai WHERE ai.org_id = ${g}.org_id AND ai.paid_gift_id = ${g}.id) THEN 'sale'
    WHEN ${g}.event_id IS NOT NULL AND COALESCE(${g}.quid_pro_quo_value, 0) > 0 THEN 'ticket'
    WHEN COALESCE(${g}.quid_pro_quo_value, 0) > 0 THEN 'sale'
    WHEN EXISTS (SELECT 1 FROM pledges mp WHERE mp.org_id = ${g}.org_id AND mp.id = ${g}.pledge_id AND mp.is_match = true) THEN 'matching'
    WHEN ${g}.peer_fundraiser_id IS NOT NULL THEN 'peer'
    WHEN ${g}.recurring_subscription_id IS NOT NULL OR ${g}.provider_recurring_ref IS NOT NULL OR ${g}.offline_plan_id IS NOT NULL THEN 'recurring'
    ELSE 'gift' END`;
// The cents given back in return, never more than the gift.
const GIVEN_BACK_SQL = (g = "g") => `LEAST(GREATEST(ROUND(COALESCE(${g}.quid_pro_quo_value, 0) * 100), 0), ROUND(${g}.amount::numeric * 100))::bigint`;

module.exports = { GIFT_KINDS, SALE_KINDS, ALL, saleKind, KIND_SQL, GIVEN_BACK_SQL };
