// fleet: "Auction r3pv9: 3 items and 3 bids with all items 'Closed with no bids'"
// fixed by: HONEST-8
// inputs: the closed item's words (server/events/auctionCore.js closedWords) for the shape staging held: each item with one bid and a recorded winner who was then removed (unassigned_at after the bid), and for an item truly without bids
//
// HONEST-8 item 6. On staging (read by SELECT) each of r3pv9's three items had one bid, a winner recorded at it, then
// Remove winner (FIX-41): the bid is on record and none wins, so "no bids" was false. The staff page and the public page
// read one sentence. Red on main: both said "Closed with no bids" / "Bidding has closed with no bids."
"use strict";
const path = require("path");
const { ok } = require("../helpers");
const { run } = require("./lib/org");

run(async () => {
  const AC = require(path.join(__dirname, "..", "..", "server", "events", "auctionCore.js"));
  const removed = { closed: true, bid_id: null, bid_count: 1, unassigned_at: "2026-11-26T05:10:42Z" };
  ok("an item whose winner was removed says its bid is on record and none wins", AC.closedWords(removed) === "Bidding has closed. Its winner was removed, so none of its 1 bid wins.", AC.closedWords(removed));
  ok("an item with no bid at all still says no bids", AC.closedWords({ closed: true, bid_id: null, bid_count: 0 }) === "Bidding has closed with no bids.");
  ok("an item with a winning bid says closed", AC.closedWords({ closed: true, bid_id: "abid_1", bid_count: 3 }) === "Bidding has closed.");
  ok("an open item has no closed words", AC.closedWords({ closed: false, bid_count: 2 }) === null);
});
