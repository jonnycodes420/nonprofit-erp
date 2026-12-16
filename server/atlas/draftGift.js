// server/atlas/draftGift.js · AGENT-6. A THANK-YOU FOR A GIFT SHE NAMED NAMES THAT GIFT.
//
// Jarvis (16 Dec): "Draft a thank-you to Fenwick Holdings for the $24,000 gift" wrote "your generous gift" and "98 gifts":
// the draft was given the record's last gift and its totals, never the one she said. The gift is the one of that amount on
// their record, the newest when there are several, or the one in the year she named. A draft that leaves out its amount or
// its date is not used: the template, which names both, is.
"use strict";
const { GIFT } = require("../../shared/numbers/money");
const { formatCentsPlain } = require("../money/cents");

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const shortDay = d => `${MONTHS[+d.slice(5, 7) - 1].slice(0, 3)} ${+d.slice(8, 10)}, ${d.slice(0, 4)}`;

// { amount: "$24,000", date, on: "Sep 15, 2026", line, fact } or null when she named no gift of theirs.
async function giftNamed({ query, orgId, donorId, words, amountFromWords }) {
  const said = String(words || "");
  const cents = /\b(?:thank|gift|gave|donat)/i.test(said) ? amountFromWords(said) : null;
  if (!cents) return null;
  const rows = await query(`SELECT LEFT(g.date, 10) AS date FROM gifts g WHERE g.org_id = ? AND g.donor_id = ? AND ROUND(g.amount * 100) = ? AND ${GIFT("g")} AND g.date IS NOT NULL ORDER BY g.date DESC, g.id`, [orgId, donorId, cents]);
  const year = (said.match(/\b(19|20)\d\d\b/) || [])[0];
  const g = (year && rows.find(r => r.date.startsWith(year))) || rows[0];
  if (!g) return null;
  const amount = formatCentsPlain(cents), on = shortDay(g.date);
  return { amount, date: g.date, on, line: `The gift this email is about: ${amount} on ${on}. Say its amount and its date in the email.`, fact: `Thank you for your gift of ${amount} on ${on}. It made a real difference here.` };
}

// The draft says the gift's amount and its day.
function names(body, gift) {
  if (!gift) return true;
  const t = String(body || ""), m = MONTHS[+gift.date.slice(5, 7) - 1], d = +gift.date.slice(8, 10);
  return t.includes(gift.amount) && new RegExp(`\\b(?:${m}|${m.slice(0, 3)}\\.?|Sept\\.?)\\s+${d}\\b`).test(t);
}

module.exports = { giftNamed, names };
