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
import { isPlaceholderEin } from "./placeholderCopy.js";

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

// YEAREND-1 · WHAT A YEAR-END STATEMENT NEEDS BEFORE ANY OF THEM IS MADE OR SENT. The same three fields, read one step
// harder: the EIN has to be a real one (YEAREND-2, einProblem): there, nine digits, and not an example, because
// publicEin() leaves an example off the paper and the statement would print "EIN: Not set". The signature name is asked for and never blocks. Each has the Settings box it is typed in
// (`focus`, Settings → Tax receipts), so a message can link straight to it.
// Why an EIN can't go on a tax paper, or null. Presence first, then nine digits once dashes and spaces are out, then the examples.
export function einProblem(ein) {
  const s = String(ein == null ? "" : ein).trim();
  if (!s) return "The EIN is empty.";
  if (!/^\d{9}$/.test(s.replace(/[-\s]/g, ""))) return "The EIN on file isn't nine digits, so it can't be your organization's.";
  if (isPlaceholderEin(s)) return "The EIN on file is an example number, not your organization's, so it would print as not set.";
  return null;
}
export function statementFieldsMissing(org) {
  const o = org || {};
  const val = f => (o[f.column] !== undefined ? o[f.column] : o[f.key]);
  const out = [];
  for (const f of RECEIPT_FIELDS) {
    if (!filled(val(f))) out.push({ key: f.key, label: f.label, focus: f.key, why: `The ${f.label} is empty.` });
    else if (f.key === "ein" && einProblem(val(f))) out.push({ key: f.key, label: f.label, focus: f.key, why: einProblem(val(f)) });
  }
  return out;
}
export function signatureMissing(org) {
  const o = org || {};
  return !filled(o.receipt_signature_name !== undefined ? o.receipt_signature_name : o.receiptSignatureName);
}
// The one refusal, which names the field: "Statements can't go out yet. Still needed: EIN. ..."
export function statementBlockSentence(missing) {
  const m = missing || [];
  if (!m.length) return "";
  const ein = (m.find(x => x.key === "ein") || {}).why || "";
  const note = /example/.test(ein) ? " (the one on file is an example number)" : /nine digits/.test(ein) ? " (the one on file isn't nine digits)" : "";
  return `Year-end statements can't be made or sent yet. Still needed: ${fieldList(m.map(x => x.label))}${note}. Fill ${m.length === 1 ? "it" : "them"} in under Settings, Tax receipts. Nothing was made and nothing was sent.`;
}

// YEAREND-2 · A PAPER ALREADY MADE, ASKED THE SAME QUESTION. The organization's EIN can be filled in after a statement was
// made without one, and the paper still has none, so each statement answers for what is printed on it (its snapshot).
export function paperFieldsMissing(snapshot) {
  const s = snapshot || {};
  return statementFieldsMissing({ legal_name: s.orgLegalName, ein: s.orgEin, receipt_address: s.orgAddress });
}
export function paperBlockSentence(missing) {
  const m = missing || [];
  if (!m.length) return "";
  return `This statement was made without ${m.length === 1 && m[0].key === "ein" ? "a real EIN" : `its ${fieldList(m.map(x => x.label))}`}, so it can't be opened, printed or sent. Make the statements again and the new one will have ${m.length === 1 ? "it" : "them"}.`;
}

// What is typed in the boxes and not saved. The statements print what is saved, so a box that says something else (an EIN
// cleared, with the save refused) has to be settled first: staging made 96 papers under an empty EIN box that way.
export function unsavedLegalFields(typed, saved) {
  if (!typed || !saved) return [];
  const t = v => String(v == null ? "" : v).trim();
  return RECEIPT_FIELDS.filter(f => t(typed[f.key]) !== t(saved[f.key])).map(f => ({ key: f.key, label: f.label, focus: f.key,
    why: !t(typed[f.key]) ? `The ${f.label} box is empty, and that isn't saved: a statement would still print the one on file.`
      : `The ${f.label} you typed isn't saved: a statement would still print ${t(saved[f.key]) ? "the one on file" : "nothing"}.` }));
}
