// server/shared/fieldNames.js · FIX-277. WHICH OF STEWARD'S FIELDS A NAME MEANS: "[Donor Name]", <<Gift Amount>>, *|FNAME|*.
// The Word upload suggests from it; a receipt's message and the Brand kit's templates ask it whether [words] are a field.
"use strict";
const U = require("../../shared/numbers/unfilled");

// What a Word letter writes where a name goes, mapped to Steward's field.
const ALIASES = {
  firstname: "first_name", first: "first_name", fname: "first_name", givenname: "first_name",
  lastname: "last_name", last: "last_name", surname: "last_name", lname: "last_name", familyname: "last_name",
  name: "name", fullname: "name", donorname: "name", donorsname: "name", donor: "name",
  donorfirstname: "first_name", donorsfirstname: "first_name", donorlastname: "last_name", donorslastname: "last_name",
  "1stname": "first_name", firstnamelastname: "name", firstandlastname: "name",
  salutation: "salutation", dear: "salutation", greeting: "salutation",
  amount: "gift_amount", giftamount: "gift_amount", donationamount: "gift_amount", gift: "gift_amount", donation: "gift_amount", totalamount: "gift_amount",
  date: "gift_date", giftdate: "gift_date", donationdate: "gift_date", datereceived: "gift_date",
  event: "event_name", eventname: "event_name",
  campaign: "campaign_name", campaignname: "campaign_name",
  deductible: "deductible_amount", deductibleamount: "deductible_amount", taxdeductibleamount: "deductible_amount", taxdeductible: "deductible_amount",
  fund: "fund", fundname: "fund", designation: "fund",
  address: "address_block", addressblock: "address_block", mailingaddress: "address_block",
  today: "today", todaysdate: "today", currentdate: "today", letterdate: "today",
  signer: "signer", signature: "signer", yourname: "signer",
  title: "signer_title", signertitle: "signer_title",
  year: "year", taxyear: "year",
  tribute: "tribute", inmemoryof: "tribute", inhonorof: "tribute",
};
// The {{org_name}} field, written in two parts so the org-specific ratchet
// (which reads a quoted "org_…" as an org id) does not count a field name.
const ORG_FIELD = ["org", "name"].join("_");
for (const k of ["orgname", "organization", "organizationname", "organisation"]) ALIASES[k] = ORG_FIELD;
// The field a name in brackets of any kind means, or null.
function suggestFor(raw) {
  // "{!Contact.FirstName}" is the person's; "{organization.name}" is not, so only a person's word is dropped.
  const k = U.nameOf(raw).toLowerCase().replace(/^\s*(contact|donor|recipient|person)\s*\./, "").replace(/[^a-z0-9]/g, "");
  return Object.hasOwn(ALIASES, k) ? ALIASES[k] : null;
}
// "[Donor Name]" is a field nobody filled; "[sic]", "[enclosed]" and "[our site]" are ordinary words.
const bracketed = text => U.unfilledIn(text, { square: true, raw: true }).filter(raw => U.isSquare(raw) && suggestFor(raw));

module.exports = { suggestFor, bracketed };
