// server/imports/pledgePays.js · FIX-269. THE GIFTS OF A WORKBOOK OR A GIFT-HISTORY FILE THAT PAY PLEDGES ALREADY IN STEWARD.
//
// The rule is one (server/pledges/openPledges.js choose). Here it is asked for the whole file before anything is written, so the
// preview, the split into older and recent gifts and the job that writes them (recentGifts.js) all go by the same answer: each gift
// carries `pays`, "open", "near" (given just before the pledge was added, and she ticked it) or false.
"use strict";
const OP = () => require("../core/pledgePaid").rule(), { toCents } = require("../money/cents");
const centsOf = g => toCents(g.amount) || 0;

// A dated gift of the person's own, in money: never a refund, a credit, goods, a company's match, or a payment of a pledge that is in this same file.
async function plainOf(own = () => false) {
  const { kindOfWords } = await import("../../shared/importRowKind.js"), { METHOD_MAP } = await import("../../shared/sheetRead/words.js");
  const MONEY = new Set(["gift", "pledge_payment", "unrecognized"]), goods = w => kindOfWords(w).kind === "in_kind" || METHOD_MAP.some(([re, to]) => to === "In-kind" && re.test(String(w || "").trim()));
  const money = g => { const k = kindOfWords(g.fileType || g.type); return MONEY.has(k.kind) && !k.matching && !goods(g.fileType || g.type) && !goods(g.paymentMethod); };
  return g => !!g.donorId && !!g.date && centsOf(g) > 0 && money(g) && !(g.pledgePayment && own(g));
}
// gifts: [{ donorId, amount, date, type, pledgePayment }] -> { pays, near }, each Map(gift -> part)
async function choose(query, { orgId, gifts, today, own }) {
  const plain = await plainOf(own), list = gifts.filter(plain);
  return OP().choose(list.map(g => ({ key: g, donorId: g.donorId, cents: centsOf(g), date: g.date })), await OP().openParts(query, orgId, list.map(g => g.donorId)), { today });
}
// What the job is told for each gift, by her two boxes: whether it pays, and which part.
async function mark(query, { orgId, gifts, today, own, answers = {} }) {
  const c = await choose(query, { orgId, gifts, today, own });
  await allow(gifts, { own, answers });
  for (const g of gifts) { const t = OP().told(c, g, answers); g.pays = t.applyInstallment; if (t.pledgePart) g.pledgePart = t.pledgePart; }
}
// And what each may pay at all, kept with a question about it: "Two gifts" goes by the pledges open that day and by her boxes.
async function allow(gifts, { own, answers = {} }) {
  const plain = await plainOf(own), may = OP().counts(answers);
  for (const g of gifts) g.mayPay = plain(g) ? may : false;
}
// Who a pledge in the same file is from: its person's ID, email or name.
function ownPledges(semantics, donors) {
  const s = new Set((semantics && Array.isArray(semantics.pledges) ? semantics.pledges : []).flatMap(p => [p.donorExternalId, p.donorEmail, p.donorName]).filter(Boolean).map(x => String(x).trim().toLowerCase()));
  return g => { if (!s.size) return false; const d = g.donorIndex != null ? (donors || [])[g.donorIndex] || {} : g; return [d.externalDonorId, d.donorExternalId, d.email, d.name].some(x => x && s.has(String(x).trim().toLowerCase())); };
}
// The preview's two lines, in the words the spreadsheet preview uses. A gift Steward already has, or will ask about, pays nothing yet.
async function preview(query, { orgId, donors, gifts, today, normalizeGiftDate, body }) {
  const names = (await import("../../shared/importShape.js")), { toDollars } = require("../money/cents"), own = ownPledges(body.semantics, donors);
  let list = gifts.map((g, i) => ({ ...g, i, amount: toDollars(centsOf(g)), date: normalizeGiftDate(g.date), pledgePayment: names.isPledgePaymentType(g.type) })).filter(g => g.donorId && g.date && centsOf(g) > 0);
  const ids = [...new Set(list.map(g => String(g.externalId || "").trim()).filter(Boolean))];
  const here = await require("../core/askedGifts").idsHere(query, orgId, ids);
  list = list.filter(g => !here.has(String(g.externalId || "").trim()));
  const owes = new Set((await OP().openParts(query, orgId, list.map(g => g.donorId))).map(p => p.donor_id));
  list = list.filter(g => owes.has(g.donorId));
  if (!list.length) return null;
  await require("./earlierTwins").takeOut(query, { orgId, gifts: list, look: true });
  await require("../connections/sameGiftFile").takeOut(query, { orgId, importId: null, look: true, gifts: list, day: today, ledger: { skipped() {}, errored() {} } });
  return OP().lines(await choose(query, { orgId, gifts: list, today, own }), g => ({ rowId: g.i, line: g.line || g._line || null, who: (donors[g.donorIndex] || g).name || "someone", cents: centsOf(g), date: g.date }), body);
}
module.exports = { allow, mark, preview, ownPledges };
