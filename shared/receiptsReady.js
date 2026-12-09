// shared/receiptsReady.js · MONEY-3 item 4. WHAT TAX RECEIPTS STILL NEED, SAID ONCE.
//
// Fleet (8 to 9 Dec): "Settings Tax Receipts reads 'Off', legal name, EIN, and
// receipt address are empty, and 'Enable receipts' is disabled", while the giving
// page promised a receipt. Receipts can be turned on only when the three fields
// a receipt prints are filled (the server refuses otherwise, PUT /org/:id). This
// is that one rule, read by:
//   · the server's refusal to turn receipts on (server/org/routes.js),
//   · Settings, Tax Receipts (the Enable button and the line naming what is missing),
//   · Home's setup checklist (/org/setup-status, step "receipts").
// Works on a database row (legal_name, ein, receipt_address) and on the Settings
// form's own fields (legalName, ein, receiptAddress).
export const RECEIPT_FIELDS = [
  { key: "legalName", column: "legal_name", label: "legal name" },
  { key: "ein", column: "ein", label: "EIN" },
  { key: "receiptAddress", column: "receipt_address", label: "receipt address" },
];

const filled = v => v != null && String(v).trim() !== "";

// The fields a receipt needs that are still empty, by their labels, in the order a receipt prints them.
export function receiptFieldsMissing(org) {
  const o = org || {};
  return RECEIPT_FIELDS.filter(f => !filled(o[f.column] !== undefined ? o[f.column] : o[f.key])).map(f => f.label);
}

// "legal name", "legal name and EIN", "legal name, EIN and receipt address".
export function fieldList(labels) {
  const l = (labels || []).filter(Boolean);
  if (l.length <= 1) return l[0] || "";
  return `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`;
}

// The setup step's line under "Turn on tax receipts", and Settings' line beside the Enable button.
export function receiptsStepSentence({ enabled = false, missing = [] } = {}) {
  if (enabled) return "Tax receipts are on: online gifts get a receipt by email.";
  if (missing.length) {
    const what = fieldList(missing);
    return `Still needed: ${what}. Until receipts are on, your giving page promises no receipt.`;
  }
  return "Your legal details are in. Turn receipts on in Settings, Tax Receipts, and your giving page will promise a receipt again.";
}
