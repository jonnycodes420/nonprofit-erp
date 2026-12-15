// shared/importShape/systems/salesforce.js · Salesforce.
//
// SPLIT-5: moved VERBATIM from shared/exportShapes.js. Nothing in it changed.

// SHAPES: its exports' columns, as the one reader knows them (shared/exportShapes.js reads this)
export const SHAPES = [
  {
    key: "sf-contacts", system: "Salesforce", part: "Contacts", pairWith: "sf-donations",
    signals: ["contact id", "mailing street", "mailing city", "mailing state/province", "mailing zip/postal code", "account name", "contact owner"],
    idSignal: { header: "contact id", re: /^003/ },
    // NUMBERS-5: "Mailing Street" and "Mailing City" are on any list of people;
    // only Salesforce's own columns make it Salesforce
    signature: ["contact id", "account name", "contact owner"],
    columns: {
      // IMPORT-8: the household account Salesforce puts its contacts on is their household in Steward
      "contact id": "externalId", "account name": { role: "ignore", skipWhen: /\bhousehold$/i, whenRole: "householdName", else: "keep",
        reason: "the household Salesforce puts these contacts on; Steward links them into one household" },
      "contact owner": "keep", "mobile": "phone", "mobile phone": "phone", "mailing country": "country", "birthdate": "keep",
      // IMPORT-12: NPSP's emails; the preferred one is the person's email, the others are kept under their own names
      "personal email": "email", "preferred email": { role: "ignore", reason: "which of the emails Salesforce prefers; Steward keeps the personal one as the email" },
      "account id": { role: "ignore", reason: "Salesforce's id for the household account; the Account Name makes the household" },
      "created date": { role: "ignore", reason: "when the record was made in Salesforce, not a gift" },
      "deceased": { role: "deceased", values: { true: "yes", false: "no" } }, "do not contact": { role: "doNotContact", values: { true: "yes", false: "no" } },
      "email opt out": { role: "optOut", values: { true: "yes", false: "no" } },
    },
  },
  {
    key: "sf-donations", system: "Salesforce", part: "Donations",
    signals: ["opportunity id", "opportunity name", "close date", "stage", "primary contact", "primary campaign source", "general accounting unit", "contact id"],
    idSignal: { header: "opportunity id", re: /^006/ },
    signature: ["opportunity id", "opportunity name", "contact id"],
    columns: {
      "opportunity id": "giftId", "contact id": "externalId", "primary contact": "name", "close date": "date", "stage": "status",
      "general accounting unit": "fund", "primary campaign source": "campaign", "payment method": "method",
      "opportunity name": { role: "ignore", reason: "the name Salesforce writes for each donation (who, \"Donation\", the date), already read from its own columns" },
      "record type": "giftNote",
      // IMPORT-12: an Opportunity with no contact is its Account's: a business's or a foundation's gift.
      // Beside a contact it is that person's household account, which the contacts file already names.
      "account name": { role: "org", reason: "the organization, for a gift with no contact; beside a contact, that person's household account" },
      "honoree name": "tributeName", "tribute type": "tributeType", "recurring donation": "recurring",
    },
  },
];
