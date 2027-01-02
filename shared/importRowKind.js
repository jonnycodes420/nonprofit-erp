// shared/importRowKind.js · TYPES-1 item 1. ONE TYPED ROW, FROM READ TO WRITE.
//
// The fleet (29 Nov): "the soft_credit row landed as a received $300 gift ...
// with no soft credit label anywhere." Four doors read a row's Type or Status
// four ways: the one reader knew a soft credit only by a Status of exactly
// "soft credit", the old mapper only by "soft credit"/"soft-credit"/"softcredit",
// the workbook by the mapper's words, and Gift history copied the cell. So
// "soft_credit", "Soft Credit (SC)" and "pledge_payment" were money received.
//
// Here is the one rule. `kindOfWords(cell)` reads a Type, Gift type, Kind or
// Status cell (any case, with _ - or spaces) into exactly one kind:
//
//   gift            money received (cash, check, card, stock, a matching gift's money, a bequest)
//   pledge          a promise, never money until a gift pays it
//   pledge_payment  money that pays a pledge
//   soft_credit     recognition on someone else's gift, never money (creditTypes.js: one check holds the two lists together)
//   match_unpaid    a company's match nobody has paid: set aside (FIX-268)
//   refund          money that went back: a negative row against its gift
//   reversal        a reversal (a human decides when its amount is positive)
//   in_kind         goods or services, at the value stated
//   unrecognized    words this rule does not know: read as a gift, and counted
//
// And `typedRows(understanding)` turns the one reader's plan into one typed
// record per row of the file (gift, pledge, pledge payment, soft credit,
// refund, person only, set aside with its reason) before any writer sees it.
// The commit refuses a plan in which a row is two types or none
// (routes/sheetImport.js), and the receipt counts these records
// (shared/importReceipt.js). Pure: the browser and the server share it.
"use strict";

// "Soft_Credit", "soft-credit", " SOFT  CREDIT " → "soft credit"
export const kindWords = raw => String(raw ?? "").toLowerCase().replace(/[_\-./]+/g, " ").replace(/\s+/g, " ").trim();

const CASH = new Set(["", "cash", "check", "cheque", "credit card", "cc", "ach", "online", "venmo", "stock", "recurring", "grant", "eft", "wire", "paypal", "card",
  "gift", "donation", "contribution", "one time", "onetime", "received", "payment received"]);
// a matching or hard-credit row stays what it always was on these doors: a credit row on gifts, kept out of money (creditTypes.js)
const SOFT_RE = /^(soft ?credits?|sc|soft|soft credit (gift|donation|row))$|\bsoft ?credit/;
const PAYMENT_RE = /^(pledge (payment|pmt|pymt|installment|instalment)s?|installments?|instalments?|pledge paid)$/;
const PLEDGE_RE = /^(pledge|pledged|pledges|commitment|committed|promise|promised|pledge commitment|multi year pledge)$/;

// FIX-268: A MATCH IS THREE THINGS. The company's payment is money. The employee's credit for it is recognition, whatever the
// file calls it ("Matching Gift Credit", "Match Credit", "MG Credit"). A match nobody has paid yet is neither. A credit CARD is money, and
// so are a credit UNION's check and a credit to an account. "Received" or "paid" wins over "expected".
// "MG" alone could be anything, so it says a match only beside one of those words.
const MATCH_RE = /\bmatch(ed|ing)\b|^match(es)?\b|\b(corporate|corp|employer|company|workplace|gift|donation|potential|possible|eligible|expected|pending) match(es)?\b/;
const MG_RE = /\bmg\b/;
const CREDIT_RE = /(?<!\b(via|by|on) )\bcredits?\b(?! ?(cards?|debit|unions?|to (\w+ ){0,3}accounts?)\b)/;
const RECOGNITION_RE = /^(recognition|peer|third party|honorary) credits?$/;
const NEVER_PAID_RE = /\b(write ?off|written off|declined|denied)\b/;
const UNPAID_MATCH_RE = /\b(potential|possible|eligible|expected|anticipated|requested|submitted(?! online)|pending(?! deposit)|unpaid|not (yet )?(paid|received))\b/;
// "Match Eligible" says the gift on the row could be matched: on a person it is their own money, in hand. "Eligible match" is a match nobody paid.
const ELIGIBLE_RE = /\b(match(ed|ing|es)?|mg)( (gifts?|donations?|programs?|contributions?))? eligible\b|\beligible for\b/g;
const PAID_RE = /\b(received|paid)\b/, NOT_PAID_RE = /\b(not|never|be|until|when|if|once) (yet |been |fully )*(received|paid)\b/;
// A campaign, or a donor who offers the match: money, and nothing to ask.
const MATCH_CAMPAIGN_RE = /\b(day|challenges?|grants?|funds?|campaigns?|drive)\b/;

// onOrg: the row is an organization's, so what it is "eligible" for is the match it would pay itself.
export function kindOfWords(raw, { onOrg = false } = {}) {
  const t = kindWords(raw), rest = onOrg ? t : t.replace(ELIGIBLE_RE, " match ");
  if (CASH.has(t)) return { kind: "gift" };
  if (t === "bequest") return { kind: "gift", neverSolicit: true };
  if (RECOGNITION_RE.test(t)) return { kind: "soft_credit" };
  const match = MATCH_RE.test(t), pledge = /\bpledges?\b/.test(t);
  if (match || MG_RE.test(t)) {
    if (CREDIT_RE.test(t)) return { kind: "soft_credit", matching: true };
    if (NEVER_PAID_RE.test(t) || (!pledge && (UNPAID_MATCH_RE.test(rest) || NOT_PAID_RE.test(t)) && (!PAID_RE.test(t) || NOT_PAID_RE.test(t)))) return { kind: "match_unpaid", matching: true };
    if (rest !== t && !pledge) return { kind: "gift" };
    if (match && !pledge) return MATCH_CAMPAIGN_RE.test(t) ? { kind: "gift", campaign: true } : { kind: "gift", matching: true };
  }
  if (SOFT_RE.test(t)) return { kind: "soft_credit" };
  if (PAYMENT_RE.test(t)) return { kind: "pledge_payment" };
  if (PLEDGE_RE.test(t)) return { kind: "pledge" };
  if (t === "in kind" || t === "inkind" || t === "gik" || t === "gift in kind") return { kind: "in_kind" };
  if (t === "refund" || t === "refunded") return { kind: "refund" };
  if (t === "reversal" || t === "reversed" || t === "hard credit reversal") return { kind: "reversal" };
  return { kind: "unrecognized" };
}
export const saysSoftCredit = raw => kindOfWords(raw).kind === "soft_credit";

// ── the one reader's plan → one typed record per row ──────────────────────────
// Kinds a record may carry. A record is { kind, sheet, line, cents, reason? }.
export const ROW_TYPES = ["gift", "pledge", "pledge_payment", "soft_credit", "refund", "monthly", "person", "aside"];   // monthly: what somebody gives each month, never a gift (FIX-292)

// u: shared/sheetRead.js understand()'s output. Returns { rows, conflicts, missing }:
// `conflicts` lists a line read as two types (a gift and a pledge), `missing` a
// line read as none. Both are empty on every plan the commit writes.
export function typedRows(u) {
  const at = new Map();   // "sheet:line" → record
  const conflicts = [];
  const put = (sheet, line, kind, extra = {}) => {
    const k = lineKey({ sheet, line, part: extra.part });
    const prev = at.get(k);
    if (prev && prev.kind !== kind && !(prev.kind === "pledge" && kind === "pledge_payment" && extra.ofPledgeRow)) conflicts.push({ sheet, line, kinds: [prev.kind, kind] });
    if (!prev || prev.kind === "person") at.set(k, { sheet, line, kind, ...extra });
  };
  for (const g of u.gifts || []) if (g.kind !== "refund") put(g.sheet, g.line, g.kind === "installment" || g.pledgeOf || g.typePayment ? "pledge_payment" : "gift", { cents: g.cents, ofPledgeRow: g.kind === "installment", ...(g.part ? { part: g.part } : {}) });
  for (const p of u.pledges || []) {
    const k = `${p.sheet}:${p.line}`;
    // a multi-year pledge whose first year was paid on the same row: one pledge row, its payment rides on it
    if (at.has(k) && at.get(k).ofPledgeRow) { at.set(k, { sheet: p.sheet, line: p.line, kind: "pledge", cents: p.pledgeCents, firstYearPaidCents: at.get(k).cents }); continue; }
    put(p.sheet, p.line, "pledge", { cents: p.pledgeCents });
  }
  for (const r of u.refunds || []) {
    const prev = at.get(lineKey(r));
    // a gift marked refunded on its own row ("Is Refunded: yes") is one row: the gift, with its refund netted against it
    if (prev && (prev.kind === "gift" || prev.kind === "pledge_payment")) { prev.refundedCents = (prev.refundedCents || 0) + (Number(r.cents) || 0); prev.cents += Number(r.cents) || 0; continue; }
    put(r.sheet, r.line, "refund", { cents: r.cents, ...(r.part ? { part: r.part } : {}) });
  }
  for (const c of u.softCredits || []) if (c.line != null && c.fromRow) put(c.sheet, c.line, "soft_credit", { cents: c.cents });
  for (const m of (u.monthlyGivers && u.monthlyGivers.rows) || []) put(m.sheet, m.line, "monthly");
  const ledger = u.rowLedger || {};
  // a row the server set aside after the reader (a client's row, a match to someone deleted) is set aside, whatever it was read as
  for (const a of u.aside || []) if (a.line != null) at.set(lineKey(a), { sheet: a.sheet, line: a.line, ...(a.part ? { part: a.part } : {}), kind: "aside", cents: a.totalLine ? 0 : (a.cents ?? null), reason: a.reason });
  for (const a of ledger.setAside || []) if (!at.has(lineKey(a))) at.set(lineKey(a), { sheet: a.sheet, line: a.line, ...(a.part ? { part: a.part } : {}), kind: "aside", cents: a.total || a.totalLine ? 0 : (a.cents ?? null), reason: a.reason });   // a total line is a row, never money
  // every other row the ledger counted as written is a person (a person row, a soft-credit row's person, a row merged into one)
  for (const l of ledger.writtenLines || []) { const [sheet, line] = splitKey(l); if (!at.has(l)) at.set(l, { sheet, line, kind: "person" }); }
  // in the browser the plan arrives as JSON without writtenLines: the rest of the ledger's written rows are people only
  // FIX-260: every row read is one row. What was held back after the reader (a waiting gift, somebody deleted, a changed gift) is not a person too.
  if (!ledger.writtenLines && ledger.read != null) {
    const seen = [...at.values()].filter(r => !r.part).length + (ledger.missing || []).length;
    for (let k = 0; k < ledger.read - seen; k++) at.set(`person:${k}`, { sheet: null, line: null, kind: "person" });
  }
  const rows = [...at.values()];
  const missing = (ledger.missing || []).map(m => ({ sheet: m.sheet, line: m.line }));
  return { rows, conflicts, missing, byKind: tally(rows), second: rows.filter(r => r.part).length };
}
// FIX-112: a line of a report can hold two gifts (a person's, and their company's match: `part`), each typed on its own
import { lineKey } from "./lineKey.js";
export { lineKey };
const splitKey = k => { const i = k.lastIndexOf(":"); return [k.slice(0, i), Number(k.slice(i + 1))]; };
function tally(rows) {
  const by = Object.fromEntries(ROW_TYPES.map(k => [k, { rows: 0, cents: 0 }]));
  for (const r of rows) { const b = by[r.kind] || (by[r.kind] = { rows: 0, cents: 0 }); b.rows++; b.cents += Number(r.cents) || 0; }
  return by;
}
