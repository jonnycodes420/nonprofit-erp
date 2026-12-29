// server/outreach/plainFields.js · FIX-277. THE FIELDS A PLAIN CAMPAIGN FILLS.
//
// The send (legacyCampaignBody) and the check before it (emailCompose.plainPreflight) both fill with this one list, so a
// field the send fills is never refused, and one it doesn't fill is never missed. Two steps, in this order: the name after
// "Dear" or "Hi" ({{donor_name}}, {{full_name}} or {{name}}, shared/greeting.js), then the list, spelled exactly.
"use strict";
const GREETING = import("../../shared/greeting.js");

const PLAIN_FIELDS = ["first_name", "last_name", "donor_name", "org_name", "gift_amount", "last_gift_amount", "total_giving", "year"];

// The filler. `greeting` is the name to greet and `valueOf(field)` the words, both already escaped for where they go.
async function plainFiller(greeting, valueOf) {
  const { greetMerge } = await GREETING;
  return words => PLAIN_FIELDS.reduce((s, f) => s.replaceAll(`{{${f}}}`, () => valueOf(f)), greetMerge(words, greeting));
}

module.exports = { PLAIN_FIELDS, plainFiller };
