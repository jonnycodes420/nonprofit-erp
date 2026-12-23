// server/atlas/draftGift.js · AGENT-6. A THANK-YOU FOR A GIFT SHE NAMED NAMES THAT GIFT.
//
// Jarvis (16 Dec): "Draft a thank-you to Fenwick Holdings for the $24,000 gift" wrote "your generous gift" and "98 gifts":
// the draft was given the record's last gift and its totals, never the one she said. The gift is the one of that amount on
// their record, the newest when there are several, or the one in the year she named. A draft that leaves out its amount or
// its date is not used: the template, which names both, is.
"use strict";
const { giftsOfAmount } = require("../donors/peopleByIds");
const { formatCentsPlain } = require("../money/cents");

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const shortDay = d => `${MONTHS[+d.slice(5, 7) - 1].slice(0, 3)} ${+d.slice(8, 10)}, ${d.slice(0, 4)}`;

// { amount: "$24,000", date, on: "Sep 15, 2026", line, fact } or null when she named no gift of theirs.
async function giftNamed({ query, orgId, donorId, words, amountFromWords }) {
  const said = String(words || "");
  const cents = /\b(?:thank|gift|gave|donat)/i.test(said) ? amountFromWords(said) : null;
  if (!cents) return null;
  const rows = await giftsOfAmount(query, orgId, donorId, cents);
  const year = (said.match(/\b(19|20)\d\d\b/) || [])[0];
  const g = (year && rows.find(r => r.date.startsWith(year))) || rows[0];
  return g ? shape(cents, g.date) : null;
}

// One gift as a draft names it.
function shape(cents, date) {
  const g = { date }, amount = formatCentsPlain(cents), on = shortDay(date);
  return { amount, date: g.date, on, line: `The gift this email is about: ${amount} on ${on}. Say its amount and its date in the email.`, fact: `Thank you for your gift of ${amount} on ${on}. It made a real difference here.` };
}

// FIX-84 item 1 (fleet, 22 Dec: a draft to a donor named only by name "states no amount in the draft text"). The gift a draft
// is about: the one she named, else the one a step was given (topDonorDraft), else, for a thank-you, their newest gift still
// waiting for one, with a line saying how many others wait. With nothing to thank, Atlas says so and drafts a plain note.
const PLAIN = { plain: true, line: null, fact: null };
const PLAIN_WORDS = "Write them a short, warm note. No gift of theirs is waiting for a thank-you, so do not thank them for a gift and do not name an amount.";
// `pending`: the same message records a gift or pledge of theirs, so the thank-you is about that, as it was said.
async function forDraft({ query, orgId, donorId, words, amountFromWords, given = null, name = "", pending = false }) {
  const named = await giftNamed({ query, orgId, donorId, words, amountFromWords });
  if (named || given || pending || !/\bthank/i.test(String(words || ""))) return { gift: named || given || null, line: null };
  const owed = await require("../donors/peopleByIds").giftsOwedThanks(query, orgId, donorId);
  if (!owed.length) return { gift: PLAIN, line: `${name || "They"} ${name ? "has" : "have"} no gift that waits for a thank-you, so I drafted a plain note instead.` };
  const gift = shape(owed[0].cents, owed[0].date), n = owed.length - 1;
  return { gift, line: n ? `The thank-you is for their newest gift still to thank, ${gift.amount} on ${gift.on}. ${n} other gift${n === 1 ? "" : "s"} of theirs also wait${n === 1 ? "s" : ""} for one.` : null };
}

// The draft says the gift's amount and its day. A plain note thanks for no gift and names no amount.
function names(body, gift) {
  if (!gift) return true;
  if (gift.plain) return !/\$\s?\d/.test(String(body || "")) && !/\b(?:your|the|this|that)\s+(?:\w+\s+)?(?:gift|donation|contribution)\b/i.test(String(body || ""));
  const t = String(body || ""), m = MONTHS[+gift.date.slice(5, 7) - 1], d = +gift.date.slice(8, 10);
  return t.includes(gift.amount) && new RegExp(`\\b(?:${m}|${m.slice(0, 3)}\\.?|Sept\\.?)\\s+${d}\\b`).test(t);
}

module.exports = { giftNamed, shape, names, forDraft, PLAIN, PLAIN_WORDS };
