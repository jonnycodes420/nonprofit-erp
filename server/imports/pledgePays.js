// server/imports/pledgePays.js · FIX-269. THE GIFTS OF A WORKBOOK OR A GIFT-HISTORY FILE THAT PAY PLEDGES ALREADY IN STEWARD.
//
// The rule is one (server/pledges/openPledges.js choose). Here it is asked for the whole file before anything is written, so the
// preview, the split into older and recent gifts and the job that writes them (recentGifts.js) all go by the same answer: each gift
// carries `pays`, "open", "near" (given just before the pledge was added, and she ticked it) or false.
"use strict";
const OP = require("../pledges/openPledges");

// A dated gift of the person's own: never a refund, a company's match, or a payment of a pledge that is in this same file.
async function plainOf(own = () => false) {
  const { kindOfWords } = await import("../../shared/importRowKind.js");
  return g => !!g.donorId && !!g.date && g.amount > 0 && !kindOfWords(g.fileType || g.type).matching && !(g.pledgePayment && own(g));
}
// gifts: [{ donorId, amount, date, type, pledgePayment }] -> { pays, near }, each Map(gift -> part)
async function choose(query, { orgId, gifts, today, own }) {
  const plain = await plainOf(own), list = gifts.filter(plain);
  return OP.choose(list.map(g => ({ key: g, donorId: g.donorId, cents: Math.round(g.amount * 100), date: g.date })), await OP.openParts(query, orgId, list.map(g => g.donorId)), { today });
}
// What the job is told for each gift, by her two boxes. -> is it one that pays?
async function mark(query, { orgId, gifts, today, own, answers = {} }) {
  const c = await choose(query, { orgId, gifts, today, own });
  for (const g of gifts) g.pays = answers.payPledges !== false && c.pays.has(g) ? "open" : answers.payOlderPledges === true && c.near.has(g) ? "near" : false;
}
// Who a pledge in the same file is from: its person's ID, email or name.
function ownPledges(semantics, donors) {
  const s = new Set((semantics && Array.isArray(semantics.pledges) ? semantics.pledges : []).flatMap(p => [p.donorExternalId, p.donorEmail, p.donorName]).filter(Boolean).map(x => String(x).trim().toLowerCase()));
  return g => { if (!s.size) return false; const d = g.donorIndex != null ? (donors || [])[g.donorIndex] || {} : g; return [d.externalDonorId, d.donorExternalId, d.email, d.name].some(x => x && s.has(String(x).trim().toLowerCase())); };
}
// The preview's two lines, in the words the spreadsheet preview uses. A gift Steward already has, or will ask about, pays nothing yet.
async function preview(query, { orgId, donors, gifts, today, normalizeGiftDate, body }) {
  const names = (await import("../../shared/importShape.js")), { toCents, toDollars } = require("../money/cents"), own = ownPledges(body.semantics, donors);
  let list = gifts.map((g, i) => ({ ...g, i, amount: toDollars(toCents(g.amount) || 0), date: normalizeGiftDate(g.date), pledgePayment: names.isPledgePaymentType(g.type) })).filter(g => g.donorId && g.date && g.amount > 0);
  const ids = [...new Set(list.map(g => String(g.externalId || "").trim()).filter(Boolean))];
  const here = new Set(ids.length ? (await query("SELECT external_id FROM gifts WHERE org_id=? AND external_id = ANY(?::text[])", [orgId, ids])).map(r => r.external_id) : []);
  list = list.filter(g => !here.has(String(g.externalId || "").trim()));
  const owes = new Set((await OP.openParts(query, orgId, list.map(g => g.donorId))).map(p => p.donor_id));
  list = list.filter(g => owes.has(g.donorId));
  if (!list.length) return null;
  await require("../connections/sameGiftFile").takeOut(query, { orgId, importId: null, gifts: list, day: today, ledger: { skipped() {}, errored() {} } });
  return OP.lines(await choose(query, { orgId, gifts: list, today, own }), g => ({ rowId: g.i, line: g.line || g._line || null, who: (donors[g.donorIndex] || g).name || "someone", cents: Math.round(g.amount * 100), date: g.date }), body);
}
module.exports = { mark, preview, ownPledges };
