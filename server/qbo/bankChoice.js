// server/qbo/bankChoice.js · FIX-296 item 7. HOW DOES CARD MONEY REACH YOUR BANK?
//
// Stripe takes its fee, then pays out several gifts at once. Sent as sales receipts, QuickBooks says more than the bank does,
// and nothing said so. A company that has been sent nothing is asked before the first send, with one deposit for each payout
// picked for it; nothing goes until somebody saves an answer (`bankChosen` in the mapping). A company that has been sent
// something keeps what it has, and finds the question under Review the mapping.
"use strict";
const { query } = require("../../db");
const BG = require("../../shared/numbers/booksGifts"), whole = BG.whole;
const { formatCents } = require("../money/cents");
const { orgDayOf } = require("../../shared/numbers/orgTime");
const { SOURCES } = require("../figures/registry");
const QS = () => require("./qboSync"), PO = () => require("./payouts");
const FIRST = "Choose how card money reaches your bank first. Nothing has been sent.";
const LOOK_BACK_MS = 35 * 24 * 3600 * 1000;
const REALM = "(SELECT COALESCE(bc.realm_id, '') FROM bookkeeping_connections bc WHERE bc.org_id = ? AND bc.vendor = 'quickbooks' AND bc.status <> 'disconnected' LIMIT 1)";

// Did anything of Steward's ever go to the company connected now?
async function sentAnything(orgId) {
  const [r] = await query(`SELECT (EXISTS (SELECT 1 FROM gift_bookkeeping_syncs s WHERE s.org_id=? AND s.vendor='quickbooks' AND s.status='synced' AND s.realm_id=${REALM})
    OR EXISTS (SELECT 1 FROM bookkeeping_entries e WHERE e.org_id=? AND e.vendor='quickbooks' AND e.status='synced' AND e.realm_id=${REALM})) AS yes`, [orgId, orgId, orgId, orgId]);
  return !!(r && r.yes);
}
const mustChoose = async (orgId, conn, map) => !!conn && !map.demo && !map.bankChosen && !(await sentAnything(orgId));

// ── THEIR LAST PAYOUT, BOTH WAYS ──────────────────────────────────────────
// Read from Stripe and kept as it is when each payout goes as one deposit, then built by the deposit's own builder. Null when
// there is none, or when its lines don't come to what reached the bank: an example that doesn't add up teaches nothing.
async function lastPayout(orgId, map) {
  await PO().refresh(orgId, orgDayOf(new Date(Date.now() - LOOK_BACK_MS), "UTC"));
  const p = [...(await PO().stored(orgId)).values()].sort((a, b) => String(b.day).localeCompare(String(a.day)) || String(b.ref).localeCompare(String(a.ref)))[0];
  if (!p) return null;
  const charges = p.lines.filter(l => l.kind === "charge"), refunds = p.lines.filter(l => l.kind === "refund"), other = p.lines.filter(l => !["charge", "refund", "fee"].includes(l.kind));
  if (!charges.length || other.length) return null;
  const built = QS().buildPayoutDeposit(p.ref, charges.map(l => ({ g: { cents: l.gross, fee_cents: l.fee }, landing: { accountId: "1" }, customerId: "0" })), { depositAccountId: "1", feeAccountId: "1",
    refunds: refunds.map(l => ({ cents: -l.gross, accountId: "1", customerId: "0" })), otherFeeCents: BG.total(p.lines, l => (l.kind === "fee" ? -l.net : l.kind === "refund" ? l.fee : 0)), bankCents: p.bankCents, day: p.day });
  if (!built.ok) return null;
  const gross = BG.total(charges, l => l.gross), back = BG.total(refunds, l => l.gross), fees = p.bankCents - gross - back, n = charges.length;
  const fig = (part, cents, label) => ({ value: cents / 100, cents, words: formatCents(cents), kind: "money", label, definition: PARTS[part], source: { key: "qbo-payout", params: { payout: p.ref, part } } });
  return { day: p.day, bank: formatCents(p.bankCents), rows: [
    { label: "Gifts", deposit: { figure: fig("gifts", gross, "Gifts in this payout"), after: ` on ${n} ${n === 1 ? "line" : "lines"}` }, receipts: { figure: fig("gifts", gross, "Gifts in this payout"), after: ` on ${n} ${n === 1 ? "receipt" : "receipts"}` } },
    ...(refunds.length ? [{ label: refunds.length === 1 ? "Refund" : "Refunds", deposit: { figure: fig("refunds", back, "Refunds in this payout"), after: "" }, receipts: { figure: fig("refunds", back, "Refunds in this payout"), after: refunds.length === 1 ? ", its own refund receipt" : ", each its own refund receipt" } }] : []),
    ...(fees ? [{ label: "Stripe fees", deposit: { figure: fig("fees", fees, "Stripe's fees in this payout"), after: map.feeAccount ? ` on ${map.feeAccount.name || map.feeAccount.id}` : "" }, receipts: { text: "Not sent" } }] : []),
  ], says: { deposit: formatCents(built.netCents), receipts: formatCents(gross + back) } };
}
const PARTS = { gifts: "What the cards were charged in this payout, before Stripe's fees.", refunds: "What this payout took out to give back to donors.", fees: "What Stripe kept from this payout." };
SOURCES["qbo-payout"] = {
  label: "In this payout", measure: () => "sum", params: { payout: "id:required", part: "word:required" }, sentence: p => PARTS[p.part] || PARTS.gifts,
  js: async (orgId, p) => {
    const x = (await PO().stored(orgId)).get(p.payout);
    if (!x) return [];
    const kind = { gifts: "charge", refunds: "refund" }[p.part], who = await namesOf(orgId, x.lines.map(l => l.pi).filter(Boolean));
    const row = (l, cents, detail) => ({ id: l.id, type: "payout line", donor_id: (who.get(l.pi) || {}).donor_id || null, name: (who.get(l.pi) || {}).name || (l.pi ? "A card payment" : "Stripe"), date: x.day, amount: cents / 100, detail });
    return kind ? x.lines.filter(l => l.kind === kind).map(l => row(l, whole(l.gross), kind === "charge" ? "Charged" : "Given back"))
      : x.lines.map(l => row(l, l.kind === "fee" ? whole(l.net) : -whole(l.fee), "Stripe's fee")).filter(r => r.amount);
  },
};
const namesOf = async (orgId, pis) => new Map((pis.length ? await query(BG.BY_PAYMENT, [orgId, pis]) : []).map(r => [r.pi, r]));

// ── WHAT WAITS FOR ITS DEPOSIT, AND WHAT TO DO ABOUT IT ───────────────────
// With one deposit for each payout, a gift goes with the money it arrived in. Each kind says what it waits for.
const BANKED = /^(check|cheque|cash|bank transfer|wire|ach|eft)/i;
function waitsFor(pending, map) {
  if (map.mode !== "deposit") return [];
  const groups = new Map(), into = (k, g) => { const x = groups.get(k) || groups.set(k, { count: 0, cents: 0 }).get(k); x.count++; x.cents += whole(g.cents); };
  for (const g of pending) if (!g.deposit_ref) into(g.stripe_payment_id ? "stripe" : g.came_through && !/stripe/i.test(g.came_through) ? `via:${g.came_through}` : /paypal/i.test(g.payment_method || "") ? "via:PayPal" : /square/i.test(g.payment_method || "") ? "via:Square" : BANKED.test(String(g.payment_method || "").trim()) ? "bank" : "other", g);
  return [...groups].map(([k, x]) => {
    const n = `${x.count.toLocaleString("en-US")} ${x.count === 1 ? "gift" : "gifts"} (${formatCents(x.cents)})`, one = x.count === 1;
    return k === "stripe" ? { key: k, sentence: `${n} ${one ? "goes" : "go"} when Stripe pays ${one ? "it" : "them"} out to your bank.` }
      : k.startsWith("via:") ? { key: k, sentence: `${k.slice(4)}'s fees and payouts aren't read yet. ${n} ${one ? "goes" : "go"} when you record the deposit in Finance.`, finance: true }
      : { key: k, sentence: `${n} ${one ? "goes when you record its" : "go when you record their"} deposit in Finance.`, finance: true };
  });
}

module.exports = { FIRST, sentAnything, mustChoose, lastPayout, waitsFor };
