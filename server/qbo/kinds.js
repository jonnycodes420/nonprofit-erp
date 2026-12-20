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
  { key: "sale", label: "Auction and store sales", part: "The item's value", one: "auction or store item" },
];
const ALL = new Set([...GIFT_KINDS, ...SALE_KINDS].map(k => k.key));
const saleKind = key => SALE_KINDS.find(k => k.key === key) || SALE_KINDS[2];

const { KIND_SQL, GIVEN_BACK_SQL } = require("../core/incomeKinds");

module.exports = { GIFT_KINDS, SALE_KINDS, ALL, saleKind, KIND_SQL, GIVEN_BACK_SQL };
