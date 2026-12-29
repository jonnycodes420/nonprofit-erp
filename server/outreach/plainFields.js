// server/outreach/plainFields.js · FIX-277. THE FIELDS A PLAIN CAMPAIGN FILLS.
//
// The send (legacyCampaignBody) and the check before it (emailCompose.plainPreflight) both fill with this one list, so a
// field the send fills is never refused, and one it doesn't fill is never missed. Spelled exactly, in the order they fill.
"use strict";

const PLAIN_FIELDS = ["first_name", "last_name", "donor_name", "org_name", "gift_amount", "last_gift_amount", "total_giving", "year"];

// `valueOf(field)` gives the words, already escaped for where they go.
const fillPlain = (words, valueOf) => PLAIN_FIELDS.reduce((s, f) => s.replaceAll(`{{${f}}}`, () => valueOf(f)), String(words || ""));

module.exports = { PLAIN_FIELDS, fillPlain };
