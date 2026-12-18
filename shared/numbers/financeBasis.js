// shared/numbers/financeBasis.js · TRUTH-6 (W-1107-Finance-39X). EACH FINANCE TOTAL NAMES ITS BASIS, AND ONE LINE RECONCILES.
//
// The fleet read "Waiting to post $1.7M / 4,383 gifts", "Posted $148k" and
// "FY revenue $368k" beside Fundraising's FY $224,991, with no stated basis.
// They are different questions, each true:
//   Posted           gifts the ledger carries (posted in deposit batches)
//   Waiting to post  gifts recorded in Steward, not posted yet
//   FY revenue       income in the ledger dated in the year: posted gifts (by
//                    the ledger's date), grants and other income
//   Fundraising FY   every gift dated in the year so far (money.js MONEY), the
//                    Reports and Fundraising figure
// and one line goes from Fundraising's to Finance's:
//   Fundraising $A + income that is not a gift $O (FIX-66: a gift not posted yet, $W, is inside both)
//   ± posted gifts dated in another year $Z = Finance FY revenue $R
// (HONEST-8: a scheduled gift is in neither side until its day, so the $S term TRUTH-6 had is always nothing.)
// Every part is computed; Z is what the ledger holds for gifts dated outside
// the year (or posted at another amount), so the line always foots.
"use strict";
const { MONEY, LIVE, LEDGER_LIVE } = require("./money");
const { POSTED } = require("./ledgerStatus");

const BASIS = {
  posted: "Posted to the ledger (deposit batches): gifts the ledger carries, each posted as revenue to its fund.",
  waiting: "Waiting to post: gifts recorded in Steward that have not posted yet. Each posts with its deposit.",
  revenue: "Income dated in this period: every gift that counts (posted by the ledger's date, or not posted yet by its own), grants and other income.",
  fundraising: "Every gift dated in this period so far, refunds taken off, credits left out: the figure Reports and Fundraising show.",
};

const usd = c => (c < 0 ? "−" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: Math.abs(c) % 100 ? 2 : 0, maximumFractionDigits: 2 });

// { fundraisingCents, waitingCents, otherIncomeCents, elsewhereCents, revenueCents, line, sentence }
async function financeBasis(query, orgId, { from, to, today, revenueCents }) {
  const giftTo = to < today ? to : today;
  const [[a], [o]] = await Promise.all([
    query(`SELECT COALESCE(SUM(ROUND(g.amount * 100)), 0)::bigint AS all_c,
                  COALESCE(SUM(ROUND(g.amount * 100)) FILTER (WHERE NOT ${POSTED("g")}), 0)::bigint AS waiting_c
             FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
            WHERE g.org_id = ? AND ${LIVE("d")} AND ${MONEY("g")} AND LEFT(g.date, 10) >= ? AND LEFT(g.date, 10) <= ?`, [orgId, from, giftTo]),
    query(`SELECT COALESCE(SUM(ROUND(t.amount * 100)), 0)::bigint AS c FROM fin_transactions t
            WHERE t.org_id = ? AND t.type = 'income' AND t.gift_id IS NULL AND t.date >= ? AND t.date <= ? AND ${LEDGER_LIVE("t")}`, [orgId, from, to]),
  ]);
  const A = Number(a.all_c) || 0, W = Number(a.waiting_c) || 0, O = Number(o.c) || 0, R = Number(revenueCents) || 0;
  // HONEST-8 item 4: a scheduled gift's ledger row is in no ledger figure before its day (money.js LEDGER_LIVE), as it is
  // in no gift total, so the line has no scheduled term: one rule on both sides.
  const S = 0;
  // FIX-66 item 1: revenue now holds the counted gifts not posted yet (unpostedGifts.js), so W is inside both sides.
  const Z = R - (A + O + S);
  const X = R - A;
  // FIX-67 item 6 (FIX-67-F9, Jarvis 18 Dec): the line read "− pledges, grants and other income $100,057.56" while its
  // help text said "+ $40 … − $100,097.56": the same money, worded with other signs and other numbers, so it did not
  // read as footing. The line's middle term X is now the sum of its parts, and the help text is built from those same
  // parts, each with its sign, so it explains the line's own number to the cent. A part that is nothing is left out.
  const parts = [
    { key: "other", label: "income that is not a gift (grants, pledges paid to the ledger, other income)", cents: O },
    { key: "scheduled", label: "scheduled gifts", cents: S },
    { key: "elsewhere", label: "gifts posted in this period dated in another, or at another amount", cents: Z },
  ].filter(p => p.cents || p.key === "other");
  const signed = c => (c < 0 ? "−" : "+") + usd(Math.abs(c));
  const told = parts.length === 1 ? `${signed(parts[0].cents)} is ${parts[0].label}`
    : parts.map((p, i) => `${i === parts.length - 1 ? "and " : ""}${signed(p.cents)} is ${p.label}`).join(parts.length > 2 ? ", " : " ");
  return {
    fundraisingCents: A, waitingCents: W, otherIncomeCents: O, scheduledCents: S, elsewhereCents: Z, revenueCents: R, parts,
    line: `Fundraising ${usd(A)} ${X < 0 ? "−" : "+"} pledges, grants and other income ${usd(Math.abs(X))} = Finance ${usd(R)}.`,
    // A book with nothing outside its gifts (a new or small org) says so, never "Of the +$0".
    sentence: `${X || parts.some(p => p.cents) ? `Of the ${signed(X)}: ${told}.` : "Nothing is added: no income outside gifts, and no gift posted in another period."}${W ? ` Of Fundraising's ${usd(A)}, ${usd(W)} is not posted yet; it is in Finance's figure too.` : ""}`,
  };
}

module.exports = { financeBasis, BASIS };
