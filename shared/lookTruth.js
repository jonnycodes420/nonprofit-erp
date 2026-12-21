// shared/lookTruth.js · DONOR-1. EVERY LINE A LOOK PRINTS IS TRUE, SAID ONCE.
//
// The page, its editor preview, the server's payload and the test read one answer:
//   · the tax line and the EIN show only when the legal name, a real EIN and the
//     receipt address are all set (YEAREND-2's gate, shared/receiptsReady.js);
//   · "Add $x so the card fee…" shows only with fee coverage on, at the org's
//     real card rate, and the button total is amount + fee to the cent
//     (`lookTotalCents`, the same gross-up the server charges);
//   · "100% goes to…" shows only in the org's own words from Settings;
//   · the bar and "N neighbors have given" come from the page's real figures.
// Kept apart from shared/looks.js (the palettes and the brand check) so the Public
// pages screen, which draws looks but takes no gift, downloads none of it.
//
// Pure: no database, no network, no DOM. The server loads it with import().
import { statementFieldsMissing } from "./receiptsReady.js";
import { grossUpCents, DEFAULT_RATES } from "./processingRates.js";
import AMOUNT from "./numbers/amount.js";   // MONEY-1: the one amount reader
const str = (v, cap) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, cap);

// ── EVERY LINE IS TRUE ───────────────────────────────────────────────────
// facts: { legalName, ein (publicEin already applied), receiptAddress,
//          receiptsEmailed, coverFeesEnabled, coverFeesStartChecked, showCoverFee, feeRate,
//          fullGiftLine, raised, goal, showGoal, donorCount }
// The tax line and the EIN show only when the legal name, a real EIN and the receipt
// address are all set (YEAREND-2's gate). The server says the answer to a page as
// org.facts.taxReady, so the donor's browser never loads the receipt rules.
export function taxReady(facts) {
  const f = facts || {};
  return statementFieldsMissing({ legal_name: f.legalName, ein: f.ein, receipt_address: f.receiptAddress }).length === 0;
}

export function pageTruth(facts) {
  const f = facts || {};
  const tax = taxReady(f);
  // Raised and goal arrive in dollars; read through the one amount reader, kept in dollars for the bar.
  const raised = Math.max(0, AMOUNT.readAmount(f.raised).cents || 0) / 100;
  const goal = Math.max(0, AMOUNT.readAmount(f.goal).cents || 0) / 100;
  const donors = Number.isInteger(f.donorCount) && f.donorCount > 0 ? f.donorCount : 0;
  const feeOn = f.coverFeesEnabled === true && f.showCoverFee !== false;
  return {
    taxReady: tax,
    // The footer's tax status. Never "501(c)(3)": Steward does not hold the
    // org's IRS subsection, so the line says only what the record holds.
    taxLine: tax ? `${str(f.legalName, 200)} · EIN ${str(f.ein, 20)}` : null,
    deductibleLine: tax ? "Tax-deductible as allowed by law." : null,
    // A receipt is promised only when one would really be emailed (receipts
    // on and the receipt mail gate open) AND the paper has its fields.
    receipts: tax && f.receiptsEmailed === true,
    receiptLine: tax && f.receiptsEmailed === true ? "Secure checkout. Your tax receipt comes by email right away." : "Secure checkout.",
    // `startChecked` is the org's setting for how the box starts (HOTFIX-FEE): offering the box is not ticking it.
    fee: feeOn ? { startChecked: f.coverFeesStartChecked === true, rate: f.feeRate && typeof f.feeRate.pct === "number" && Number.isFinite(f.feeRate.pct) ? f.feeRate : DEFAULT_RATES.card } : null,
    fullGiftLine: str(f.fullGiftLine, 160) || null,
    bar: f.showGoal !== false && goal > 0 ? { raised, goal, pct: Math.min(100, Math.round((raised / goal) * 1000) / 10) } : null,
    donorsLine: donors > 0 ? `${donors.toLocaleString("en-US")} ${donors === 1 ? "neighbor has" : "neighbors have"} given so far` : null,
  };
}

// The card fee on a gift of `cents`, and the total the give button shows: the
// same gross-up the server charges (shared/processingRates.js), so the button
// and the card statement agree to the cent.
// `cents` is already integer cents (the amount tile's own value); anything else is no gift.
const wholeCents = c => (Number.isInteger(c) && c > 0 ? c : 0);
export function lookFeeCents(cents, truth) {
  const base = wholeCents(cents);
  if (!truth || !truth.fee || base < 100) return 0;
  return grossUpCents(base, truth.fee.rate) - base;
}
export function lookTotalCents(cents, truth, coverFee) {
  const base = wholeCents(cents);
  return coverFee ? base + lookFeeCents(base, truth) : base;
}
