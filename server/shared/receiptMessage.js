// server/shared/receiptMessage.js · FIX-277. THE OPTIONAL MESSAGE ON A RECEIPT, FILLED OR LEFT OFF.
//
// Her message has two fields, {{donor_name}} and {{org_name}}. One with anything else in it can't be saved. One saved
// before that is left off receipts, year-end statements and the preview until she fixes it, and Settings says so.
// MUST NEVER HAPPEN: a receipt held back, or a figure on it changed, because of the message.
"use strict";
const U = require("../../shared/numbers/unfilled");
const NAMES = require("./fieldNames");

let GREET = null, KIT = null;   // loaded while the server boots
import("../../shared/greeting.js").then(m => { GREET = m; });
import("../../shared/brandKit.js").then(m => { KIT = m; });

function fill(message, org, donor) {
  // FIX-46: "Dear {{donor_name}}" greets (shared/greeting.js).
  const greeted = GREET ? GREET.greetMerge(message, GREET.greetingName(donor || {})) : String(message);
  return greeted.replace(/\{\{\s*donor_name\s*\}\}/g, () => donor.name || "").replace(/\{\{\s*org_name\s*\}\}/g, () => org.name || "");
}
// "[First Name]" and "[Donor Name]" are fields; "[sic]" is not.
const bracketed = text => [...NAMES.bracketed(text), ...(KIT ? KIT.placeholdersIn(text).filter(p => p.startsWith("[")) : [])];
// What would still show once the two are filled, as it was written.
function leftIn(message) {
  if (!message) return [];
  const after = U.spelledRight(fill(message, { name: "Name" }, { name: "Name" }));
  return [...new Set([...U.unfilledIn(message, { paper: true }), ...after, ...bracketed(message)])];
}
const receiptMessage = (message, org, donor) => (!message || leftIn(message).length ? "" : fill(message, org, donor));

const refusal = left => `Your message has ${U.wouldPrint(left)} The fields it can use are {{donor_name}} and {{org_name}}.`;
// The tax sentence is required wording and nothing fills it, so it is refused at save and never left off by itself.
const taxLeftIn = text => [...new Set([...U.unfilledIn(text, { paper: true, raw: true }), ...bracketed(text || "")])];
const taxRefusal = left => `Your tax sentence has ${U.wouldPrint(left)} Write the words out.`;

module.exports = { receiptMessage, leftIn, refusal, taxLeftIn, taxRefusal };
