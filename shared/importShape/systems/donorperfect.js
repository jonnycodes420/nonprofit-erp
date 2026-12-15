// shared/importShape/systems/donorperfect.js · DonorPerfect.
//
// SPLIT-5: moved VERBATIM from shared/exportShapes.js and shared/migrationPresets.js. Nothing in it changed.

// SHAPES: its exports' columns, as the one reader knows them (shared/exportShapes.js reads this)
export const SHAPES = [
  {
    key: "donorperfect", system: "DonorPerfect", part: "gifts",
    signals: ["donor id", "gl code", "solicit code", "sub solicit code", "record type", "gift id"],
    columns: {
      "donor id": "externalId", "gift id": "giftId", "gift date": "date", "amount": "amount", "gl code": "fund", "solicit code": "campaign",
      "sub solicit code": "giftNote", "gift type": "method",
      // DonorPerfect's record types (its XML API manual): G a gift or a split's part, P a pledge,
      // M a split's main row (its parts carry the money), S a soft credit on the person thanked
      "record type": { role: "status", values: { g: "received", p: "pledged", m: "split main", s: "soft credit" } },
      "plink": "pledgeLink", "glink": "giftLink", "memory honor": "tributeType", "gfname": "tributeName", "glname": "tributeLast", "split gift": { role: "ignore", reason: "Y on a split's part; each part is its own gift" },
      "pledge payment": { role: "ignore", reason: "Y on a payment; PLINK names the pledge it pays" },
    },
  },
  {
    // IMPORT-12: DonorPerfect's donor file, paired with its gifts by DONOR_ID
    key: "donorperfect-donors", system: "DonorPerfect", part: "Donors", pairWith: "donorperfect",
    signals: ["donor id", "org rec", "donor type", "nomail", "nomail reason", "opt line", "spouse id"],
    signature: ["org rec", "nomail", "nomail reason"],
    columns: {
      "donor id": "externalId", "nomail": "doNotMail", "home phone": "phone", "mobile phone": "phone", "opt line": "address2",
      // NOMAIL_REASON DE is deceased (DonorPerfect's own code); NC asked not to be contacted
      "nomail reason": { role: "deceased", values: { de: "yes", nc: "no", ia: "no" } },
      "org rec": { role: "ignore", reason: "Y for an organization; Steward reads that from the name" },
      "donor type": { role: "ignore", reason: "DonorPerfect's donor type code (IN, CO, FD); Steward reads an organization from its name" },
      "spouse id": { role: "ignore", reason: "the spouse's DONOR_ID; the two are linked as one household (both rows are in the file)" },
      "salutation": "keep", "created date": { role: "ignore", reason: "when the record was made in DonorPerfect, not a gift" },
    },
  },
];

// MIGRATION: its answers for the column mapper (shared/migrationPresets.js reads this)
export const MIGRATION = {
  donorperfect: {
    label: "DonorPerfect",
    confidence: "documented-not-walked",
    signals: ["donor id", "gl code", "solicit code"],
    columns: {
      firstName: ["first name"], lastName: ["last name"], donorName: ["name"],
      donorEmail: ["email"], externalId: ["gift id"],
      date: ["gift date"], amount: ["amount"],
      fund: ["gl code"], campaign: ["solicit code", "campaign"],
      // DonorPerfect's gift_type is HOW it was paid (CC, CK, CASH), not what it was.
      paymentMethod: ["gift type"],
    },
    noTarget: {
      "donor id": "DonorPerfect's donor id; kept on each record and matched on FIRST when you re-import, before email or name",
      "record type": "DonorPerfect marks pledges as record type P; filter the report to G (gifts) before exporting",
      "sub solicit code": "Steward has one campaign field, and Solicit Code took it",
    },
    checklist: [
      "In DonorPerfect, build a gift report filtered to Record Type = G (gifts only), all dates, and export it.",
      "Pledges (Record Type P) are left out on purpose: import them as pledges on each donor, or they would count as money received.",
      "Import the gift file here and compare its total against DonorPerfect's for the same dates.",
    ],
    loses: ["Pledges (see step 2)", "Sub-solicitation codes", "Contact history, a separate export"],
  },
};
