// shared/billing/payByCheck.js · PAYCHECK-1. PAYING STEWARD BY MAILED CHECK, SAID ONCE.
//
// The one line: the order page and its emails, every email Steward sends about its
// own invoices, and the footer Stripe prints on them (server/billing/invoiceFooter.js) all read it from here.
// Steward's own platform billing only: never an org's donor mail, giving pages or receipts.
// tests/order1.test.js §9 fails when any file but shared/legalEntity.js holds the address.
import { LEGAL_ENTITY_NAME, LEGAL_ENTITY_ADDRESS_LINE } from "../legalEntity.js";

// The name and address are the legal entity's own (shared/legalEntity.js), never typed a second time.
export const CHECK_LINE = `Prefer to mail a check? Make it out to ${LEGAL_ENTITY_NAME}, ${LEGAL_ENTITY_ADDRESS_LINE}.`;
export const PAYING_BY_CHECK = "Paying by check";
// The ways to pay, in the order they are listed. The check is one of them, worded as the line.
export const WAYS = [{ key: "card", label: "Card" }, { key: "bank", label: "Bank account" }, { key: "check", label: CHECK_LINE }];
export const isWay = k => WAYS.some(w => w.key === k);
// A mailed check has this long to arrive after its invoice goes out.
export const DAYS_TO_PAY = 30;
