// server/shared/orgPapers.js · FIX-312. WHAT AN ORGANIZATION TYPED THAT ITS OWN PAPERS CAN'T PRINT, IN SENTENCES.
//
// Said beside the boxes in Settings, Tax Receipts, because nobody on staff reads every receipt. receiptDraw.js asPrinted()
// is what leaves each off the paper. Reads the organization's row; writes nothing.
"use strict";
const { canPrint } = require("./pdfDoc");
const list = a => (a.length > 1 ? `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}` : a[0]);
const typed = v => String(v || "").replace(/\{\{\s*\w+\s*\}\}/g, "");   // {{donor_name}} is somebody's name, judged on their own paper

function paperNotes(org) {
  const no = k => !canPrint(typed(org[k])), out = [];
  const off = [["receipt_custom_message", "custom message"], ["receipt_signature_name", "signature name"], ["receipt_signature_title", "signature title"]].filter(([k]) => no(k)).map(x => x[1]);
  const need = [["legal_name", "legal name"], ["receipt_address", "receipt address"]].filter(([k]) => no(k)).map(x => x[1]);
  if (off.length) out.push(`Steward can't print some of the letters in your ${list(off)} yet, so receipts and statements leave ${off.length > 1 ? "them" : "it"} off.`);
  if (need.length) out.push(`Steward can't print some of the letters in your ${list(need)} yet. Type ${need.length > 1 ? "them" : "it"} the way your IRS letter has ${need.length > 1 ? "them" : "it"}, so your receipts show ${need.length > 1 ? "them" : "it"}.`);
  if (no("tax_language")) out.push("Steward can't print some of the letters in your brand kit's tax language yet, so receipts and statements use Steward's own tax sentence.");
  return out;
}
module.exports = { paperNotes };
