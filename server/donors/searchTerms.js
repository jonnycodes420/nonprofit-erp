// searchTerms.js · SEARCH-2. WHAT A SEARCH MEANS, BEFORE IT IS RUN.
//
// ⌘K reads a few kinds of words as more than words:
//
//   "$500", "500.00", "$1,250"   an amount: gifts, pledges and monthly plans of that much
//   "1053"                       a bare number: an amount, or a cheque number
//                                FIX-71: with no cents typed (or .00), it is every amount Steward shows as that many dollars. A
//                                gift of $2,686.40 reads "$2,686" on the screens, and searching what she read found nothing.
//   "Oct 3", "October 3 2025",
//   "10/3", "10/3/2025",
//   "2025-10-03"                 a day: that day's gifts and meetings (no year: that day in any year)
//   "Rafael gift", "Rafael's gifts"
//                                a name and then "gift": that person's gifts
//   "$325 gift", "325 dollars"   FIX-101: an amount and what it is, the same as "$325"
//   "$300-$400", "$300 to 400"   FIX-101: every amount from one to the other, both included. Only with a $ on the first, so a
//                                phone number or a receipt's number is never taken for one
//   "2026-01105", "2026-01105-R1" FIX-77: a receipt's number, exactly: the gift it was issued for
//
// A day is read by shared/numbers/dateQuery.js, which Finance's Transactions reads too (FIX-101).
//
// Pure: no database, no clock. Every reading is a plain object the route turns
// into a query; anything not recognised stays words.
"use strict";

const { readDate } = require("../../shared/numbers/dateQuery");
const { parseAmountQuery, TWO: TWO_AMOUNTS } = require("../../shared/numbers/amountQuery");

// "$1,250.50" -> { dollars: 1250.5, from: 1250.5, to: 1250.5 }; "1053" -> { dollars: 1053, from: 1052.5, to: 1053.99 }:
// what rounds to it on a screen, and what starts with it on the check (FIX-71).
function readAmount(q) {
  const typed = String(q || "").trim();
  const s = typed.replace(/\s+(?:gifts?|dollars)$/i, ""), named = s !== typed;
  const range = s.startsWith("$") && TWO_AMOUNTS.test(s) ? parseAmountQuery(s) : null;
  if (range) return range.max > 0 && range.max <= 1e11 ? { dollars: null, from: range.min / 100, to: range.max / 100, explicit: true, digits: null, range: true } : null;
  const hit = s.match(/^(\$\s?)?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?$/);
  if (!hit) return null;
  const dollars = Number(hit[2].replace(/,/g, "") + (hit[3] || ""));
  if (!(dollars > 0) || dollars > 1e9) return null;
  const cents = !!hit[3] && Number(hit[3]) > 0;   // ".00" is how whole dollars are written, so "$2,686.00" reads as "$2,686" does
  return { dollars, from: cents ? dollars : dollars - 0.5, to: cents ? dollars : dollars + 0.99, explicit: named || !!hit[1] || !!hit[3] || hit[2].includes(","), digits: named || hit[1] || hit[3] ? null : hit[2].replace(/,/g, "") };
}

// "Rafael's gifts" -> "Rafael". Null when the words do not end in gift/gifts/giving.
function readPersonGifts(q) {
  const hit = String(q || "").trim().match(/^(.{2,}?)(?:'s|’s|s')?\s+(?:gift|gifts|giving)$/i);
  if (!hit) return null;
  const name = hit[1].trim();
  return name.length >= 2 ? name : null;
}

// HONEST-11 item 5: the references Steward tells people to quote. The confirmation page and its email give a donor
// the gift's own reference ("G-80B4A3C9", server/give/confirmation.js giftRef: the first eight characters of the
// gift's id), and Stripe's own records name the payment ("pi_3Uk…"). Either one finds its gift.
//   "G-80B4A3C9" -> { gift: "80B4A3C9" }     "pi_3UkfrD4s…" -> { stripe: "pi_3UkfrD4s…" }
function readReference(q) {
  const s = String(q || "").trim();
  const g = s.match(/^G-([0-9A-Za-z]{8})$/i);
  if (g) return { gift: g[1].toUpperCase() };
  const st = s.match(/^((?:pi|ch|py|in|cs|sub|re)_[0-9A-Za-z_]{6,})$/);
  if (st) return { stripe: st[1] };
  // FIX-77 item 5 (fleet: "2026-01105" found nothing): a receipt is numbered year, dash, five digits
  // (receipt numbering in server/boot/helpers-2.js), and a reissue adds "-R1". Matched exactly, never as a prefix.
  const rc = s.match(/^(\d{4}-\d{3,7}(?:-R\d{1,3})?)$/i);
  if (rc) return { receipt: rc[1].toUpperCase() };
  return null;
}

// FIX-83 item 6: part of a receipt's number ("2026-01", "2026-0110", "01105") finds nothing, because a number is matched
// whole. The box says so. True only when what was typed can be nothing else.
function partOfReceipt(q) {
  const s = String(q || "").trim();
  return /^20\d{2}-\d{0,4}$/.test(s) || /^0\d{3,4}$/.test(s) || /^20\d{2}-\d{5}-R?$/i.test(s);
}

// FIX-87 item 3: the same for part of the reference a gift's confirmation gives ("G-2F96").
function partOfReference(q) { return /^G-[0-9A-F]{1,7}$/i.test(String(q || "").trim()); }

function readSearch(q) {
  const amount = readAmount(q);
  return { amount, date: readDate(q), personGifts: amount ? null : readPersonGifts(q), ref: readReference(q) };
}

module.exports = { partOfReceipt, partOfReference, readSearch, readAmount, readPersonGifts, readReference };
