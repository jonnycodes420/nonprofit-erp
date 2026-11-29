// shared/exportShapes.js · IMPORT-5 item 4. OTHER SYSTEMS' EXPORTS READ
// WITHOUT QUESTIONS.
//
// Real customers come from somewhere: a Salesforce Contacts + Donations pair,
// a Bloomerang transactions file, a QuickBooks report. Each is a known shape:
// its own headers, read the way that system means them. The one reader
// (sheetRead.js understand) asks this module which shape a table is, and a
// table that matches has its columns placed from the shape instead of asking.
//
// The rules (imports.md):
//   * A shape claims a table only on TWO of its own signal headers (a value
//     shape, like a Salesforce record id, counts as one). A tie is no answer.
//   * A shape places columns; it never invents money. Every role it gives is
//     still checked against the cells (contentFits in sheetRead), and a role
//     the cells refuse falls back to the reader's own reading.
//   * A person's own answer (an override) still wins over the shape.
//   * Every spelling is from the system's documented common export, not a real
//     customer file: `documented-not-walked`, like the mapper presets
//     (migrationPresets.js, npspPreset.js), which serve the old mapper.
//
// Pure: no DB, no network, no clock, no JSX.

const s = v => (v == null ? "" : String(v)).replace(/\s+/g, " ").trim();
const hnorm = h => s(h).toLowerCase().replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();

const FEES = "the processor's fee or payout, not the gift: Steward records what the donor gave";
const SF_ID = /^[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?$/;

// columns: header → role, or { role, reason, values, skipWhen }.
//   values    a cell's word → the status word the reader knows (a system's own
//             codes: DonorPerfect's record type G/P, eTapestry's entry types)
//   skipWhen  most cells match → skipped with the reason, else `else` (or kept)
export const EXPORT_SHAPES = [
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
  {
    // IMPORT-12: Bloomerang's constituent report, paired with its transactions by Account Number
    key: "bloomerang-constituents", system: "Bloomerang", part: "Constituents", pairWith: "bloomerang",
    signals: ["account number", "household name", "communication restrictions", "email interest type", "primary zip code", "primary street", "primary email"],
    signature: ["communication restrictions", "email interest type", "household name"],
    columns: {
      "account number": "externalId", "primary email": "email", "primary phone": "phone", "primary street": "address", "primary city": "city", "primary state": "state",
      "primary zip code": "zip", "household name": "householdName", "organization name": "org", "communication restrictions": "commRestrictions",
      "name": { role: "ignore", reason: "the same person as First Name and Last Name, which Steward reads" },
      "type": { role: "ignore", reason: "Bloomerang's Individual or Organization; Steward reads that from the name" },
      "status": { role: "deceased", values: { deceased: "yes", active: "no", inactive: "no" } },
      "email interest type": { role: "optOut", values: { "opted out": "yes", all: "no", custom: "no" } },
      "created date": { role: "ignore", reason: "when the record was made in Bloomerang, not a gift" },
    },
  },
  {
    key: "bloomerang", system: "Bloomerang", part: "Transactions", pairWith: "bloomerang-constituents",
    signals: ["account number", "transaction number", "appeal", "email address", "soft credit name(s)", "is refunded", "pledge transaction number", "has tribute"],
    columns: { "account number": "externalId", "transaction number": "giftId", "appeal": "giftNote", "method": "method", "fund": "fund", "campaign": "campaign",
      // IMPORT-14: Bloomerang's transaction report heads them "Transaction Fund", "Transaction Campaign"
      "transaction fund": "fund", "transaction campaign": "campaign", "transaction appeal": "giftNote",
      "name": { role: "ignore", reason: "the same person as First Name and Last Name, which Steward reads" },
      // IMPORT-12: Bloomerang's own transaction types; a pledge is a promise, its payments are money
      "type": { role: "status", values: { donation: "received", "pledge payment": "received", "recurring donation payment": "received", pledge: "pledged",
        "recurring donation": "void" } },
      "soft credited amount": { role: "ignore", reason: "what the soft credit recognizes, the same money as the gift; never added to anyone's giving" },
      "has tribute": { role: "ignore", reason: "whether the gift has a tribute; the Tribute column names it" },
      "pledge amount": { role: "ignore", reason: "the pledge's whole amount, on its own Pledge row" },
      "pledge balance": { role: "ignore", reason: "what was still owed when the file was made; Steward works it out from the payments" },
    },
  },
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
  {
    key: "lgl", system: "Little Green Light", part: "gifts",
    signals: ["lgl constituent id", "lgl gift id", "constituent name", "gift amount", "payment type", "sort name", "deductible amount"],
    columns: {
      "lgl constituent id": "externalId", "lgl gift id": "giftId", "gift date": "date", "gift amount": "amount", "amount": "amount", "payment type": "method",
      "gift type": { role: "status", values: { gift: "received", "in-kind": "received", "in kind": "received", pledge: "pledged", "pledge payment": "received",
        "soft credit": "soft credit", "other income": "received", "matching gift": "received" } },
      // IMPORT-12: LGL's own columns
      "deductible amount": { role: "ignore", reason: "the part of the gift that is tax-deductible; Amount is the gift" },
      "sort name": { role: "ignore", reason: "the same person as First Name and Last Name, which Steward reads" },
      "preferred email": "email", "preferred phone": "phone", "tribute name": "tributeName", "tribute dedication": "tributeType", "parent gift id": "giftLink",
      "appeal": "giftNote", "fund": "fund", "campaign": "campaign",
      "constituent name": { role: "ignore", reason: "the same person as First Name and Last Name, which Steward reads" },
    },
  },
  {
    // IMPORT-12: Neon's account search export, paired with its donations by Account ID
    key: "neon-accounts", system: "Neon CRM", part: "Accounts", pairWith: "neon",
    signals: ["account id", "email 1", "account type", "company name", "household name", "phone 1 full number (f)", "email opt-out"],
    signature: ["email 1", "phone 1 full number (f)", "email opt-out"],
    columns: {
      "account id": "externalId", "email 1": "email", "phone 1 full number (f)": "phone", "company name": "org", "household name": "householdName", "zip code": "zip",
      "account type": { role: "ignore", reason: "Neon's Individual or Company; Steward reads that from the name" },
      "email opt-out": "optOut", "account created date": { role: "ignore", reason: "when the account was made in Neon, not a gift" },
    },
  },
  {
    key: "neon", system: "Neon CRM", part: "Donations", pairWith: "neon-accounts",
    signals: ["account id", "email 1", "tender type", "donation id", "donation amount", "purpose"],
    columns: { "account id": "externalId", "email 1": "email", "donation id": "giftId", "donation date": "date", "donation amount": "amount",
      "tender type": "method", "campaign name": "campaign", "purpose": "giftNote", "fund": "fund",
      "account name": { role: "name", reason: "the donor's name as Neon writes it on each donation" },
      "donation status": { role: "status", values: { succeeded: "received", refunded: "received", pending: "pending", failed: "failed", canceled: "canceled" } },
      "tribute name": "tributeName", "tribute type": "tributeType", "soft credit name": "softCredit", "anonymous type": "anonymous", "pledge id": "pledgeLink",
      "recurring donation": "recurring" },
  },
  {
    key: "etapestry", system: "Blackbaud eTapestry", part: "journal",
    signals: ["journal entry date", "journal entry type", "approach", "letter", "received", "account number"],
    columns: {
      "account number": "externalId", "journal entry date": "date", "received": "amount", "fund": "fund", "campaign": "campaign",
      "approach": "giftNote", "letter": "giftNote",
      "journal entry type": { role: "status", values: { gift: "received", payment: "received", "recurring gift": "received", "split gift": "received",
        pledge: "pledged", "recurring gift schedule": "void", note: "void", contact: "void" } },
      "account name": { role: "ignore", reason: "the same person as First Name and Last Name, which Steward reads" },
    },
  },
  {
    key: "raisers-edge", system: "Raiser's Edge", part: "gifts",
    signals: ["constituent id", "key indicator", "fund description", "campaign description", "appeal description", "gift payment type"],
    columns: {
      "constituent id": "externalId", "gift id": "giftId", "gift date": "date", "gift amount": "amount", "gift payment type": "method",
      "fund description": "fund", "campaign description": "campaign", "appeal description": "giftNote",
      "key indicator": { role: "ignore", reason: "Raiser's Edge's I (a person) or O (an organization); Steward reads that from the name" },
      // Raiser's Edge's gift type is what the gift is, not how it was paid
      "gift type": { role: "status", values: { cash: "received", "pay-cash": "received", "recurring gift pay-cash": "received", "stock/property": "received",
        "stock/property (sold)": "received", "gift-in-kind": "received", "other": "received", pledge: "pledged", "mg pledge": "pledged",
        "recurring gift": "void", "write off": "void", "mg write off": "void" } },
    },
  },
  {
    key: "givebutter", system: "Givebutter", part: "transactions",
    signals: ["campaign title", "campaign code", "fund code", "fee covered", "payout"],
    columns: { "transaction id": "giftId", "campaign title": "campaign", "campaign code": "giftNote", "fund code": "fund", "transaction date": "date",
      "fee": { role: "ignore", reason: FEES }, "fee covered": { role: "ignore", reason: FEES }, "payout": { role: "ignore", reason: FEES },
      "method": "method", "status": "status" },
  },
  {
    key: "donorbox", system: "Donorbox", part: "donations",
    signals: ["make donation anonymous", "converted amount", "processing fee", "platform fee", "net amount", "donor first name", "recurring donation"],
    columns: {
      "donor first name": "first", "donor last name": "last", "donor email": "email", "donation date": "date", "amount": "amount",
      "donation type": "method", "designation": "fund", "campaign": "campaign", "comment": "note", "recurring donation": "giftNote", "make donation anonymous": "giftNote",
      "name": { role: "ignore", reason: "the same person as Donor First Name and Donor Last Name, which Steward reads" },
      "converted amount": { role: "ignore", reason: "the amount in another currency; Amount is the gift" },
      "processing fee": { role: "ignore", reason: FEES }, "platform fee": { role: "ignore", reason: FEES }, "total fee": { role: "ignore", reason: FEES },
      "net amount": { role: "ignore", reason: FEES }, "fee covered": { role: "ignore", reason: FEES },
      "currency": { role: "ignore", reason: "the currency, read with the amount" }, "donor's phone": "phone", "phone": "phone",
    },
  },
  {
    key: "ppgf", system: "PayPal Giving Fund", part: "donations",
    signals: ["payout transaction id", "program name", "reference information", "payout date", "donor first name"],
    columns: {
      "donation date": "date", "donor first name": "first", "donor last name": "last", "donor email": "email", "donation amount": "amount", "gross amount": "amount",
      "program name": "giftNote", "reference information": "giftNote", "payout date": "giftNote", "payout transaction id": "giftNote",
      "currency code": { role: "ignore", reason: "the currency, read with the amount" },
    },
  },
  {
    key: "quickbooks", system: "QuickBooks", part: "Sales by Customer",
    signals: ["transaction type", "num", "product/service", "memo/description", "sales price", "balance", "customer"],
    columns: {
      "customer": "name", "date": "date", "transaction type": "type", "num": "giftId", "amount": "amount", "memo/description": "note", "product/service": "giftNote",
      "qty": { role: "ignore", reason: "the quantity on the sales receipt; Amount is the gift" },
      "sales price": { role: "ignore", reason: "the price of one item; Amount is the gift" },
      "balance": { role: "ignore", reason: "a running balance down the report, not a gift" },
    },
  },
];

// Which shape is this table? header: its header row; rows: its data rows'
// cells. Two of a shape's own signals (an id that reads as the system's own
// record id counts as one), and a tie is null. A shape with a `signature`
// claims a table only when one of those headers is there (NUMBERS-5).
// IMPORT-8 · A SOURCE IS NAMED ONLY WHEN ITS OWN COLUMNS SAY SO. "Donor ID"
// and "Gift ID" are on any gift file; on 3 Nov they made a generic file "Read
// as a DonorPerfect gifts export". These headers count toward a shape's score
// but never name it alone: a shape needs one column only that system writes.
const GENERIC_HEADERS = new Set(["donor id", "gift id", "account number", "account id", "appeal", "email address", "gift amount", "payment type",
  "constituent id", "constituent name", "donation id", "donation amount", "purpose", "received", "net amount", "processing fee",
  "recurring donation", "num", "balance", "customer", "memo/description", "close date", "stage", "gl code", "transaction type", "fee covered"]);
export function shapeOfTable(header = [], rows = []) {
  const hs = new Set(header.map(hnorm).filter(Boolean));
  const scored = [];
  for (const sh of EXPORT_SHAPES) {
    if (sh.signature && !sh.signature.some(x => hs.has(x))) continue;
    if (!sh.signals.some(x => hs.has(x) && !GENERIC_HEADERS.has(x))) continue;
    let score = sh.signals.filter(x => hs.has(x)).length;
    if (sh.idSignal && hs.has(sh.idSignal.header)) {
      const i = header.findIndex(h => hnorm(h) === sh.idSignal.header);
      const vals = rows.map(r => s(r[i])).filter(Boolean);
      if (vals.length && vals.every(v => SF_ID.test(v) && sh.idSignal.re.test(v))) score++;
    }
    if (score >= 2) scored.push({ sh, score });
  }
  scored.sort((a, b) => b.score - a.score);
  if (!scored.length || (scored[1] && scored[1].score === scored[0].score)) return null;
  return scored[0].sh;
}

// The column spec a shape gives one header, normalised: { role, reason, values }.
// IMPORT-14: a system that heads its gift columns "Transaction Fund" or "Gift
// Campaign" means its own Fund or Campaign; the prefix falls back to the bare
// column only for where the money went (fund, campaign, appeal), never an id or a date.
const PREFIXED = /^(transaction|gift|donation|opportunity) (.+)$/;
const PREFIX_ROLES = new Set(["fund", "campaign", "giftNote"]);
export function shapeColumn(shape, header, cells = []) {
  let spec = shape && shape.columns[hnorm(header)];
  if (!spec && shape) {
    const m = hnorm(header).match(PREFIXED), base = m && shape.columns[m[2]];
    if (typeof base === "string" && PREFIX_ROLES.has(base)) spec = base;
  }
  if (!spec) return null;
  if (typeof spec === "string") return { role: spec };
  if (spec.skipWhen) {
    const vals = cells.map(s).filter(Boolean);
    const hit = vals.length && vals.filter(v => spec.skipWhen.test(v)).length >= vals.length * 0.8;
    return hit ? { role: spec.whenRole || "ignore", reason: spec.reason } : { role: spec.else || "keep" };
  }
  return { role: spec.role, reason: spec.reason || null, values: spec.values || null };
}

// What the preview says when the file is a known shape: "Read as a Salesforce
// Contacts + Donations export". A pair is one sentence.
export function knownShapeSentence(shapes = []) {
  const seen = [];
  for (const sh of shapes) if (sh && !seen.includes(sh)) seen.push(sh);
  if (!seen.length) return null;
  const bySystem = new Map();
  for (const sh of seen) { if (!bySystem.has(sh.system)) bySystem.set(sh.system, []); bySystem.get(sh.system).push(sh.part); }
  const parts = [...bySystem].map(([sys, ps]) => `${/^[AEIOU]/i.test(sys) ? "an" : "a"} ${sys} ${ps.join(" + ")} export`);
  const systems = [...bySystem.keys()];
  return { system: systems.join(" + "), keys: seen.map(x => x.key), parts: seen.map(x => x.part),
           sentence: `Read as ${parts.join(" and ")}.`, confidence: "documented-not-walked" };
}

// QuickBooks's Sales by Customer Detail writes the customer as a row above
// their lines ("Aldous Penhale", then rows with a blank first cell, then
// "Total for Aldous Penhale"). Each line gets its customer, and the blank
// first header reads "Customer". Any other grid comes back unchanged.
export function reshapeKnownGrid(grid = []) {
  const hi = grid.findIndex(r => Array.isArray(r) && !s(r[0]) && ["date", "transaction type", "num", "amount"].every(h => r.some(x => hnorm(x) === h)));
  if (hi < 0) return grid;
  // only when the report names nobody in a column (a Deposit Detail has a
  // Customer column, and its "Checking" above the lines is an account), and a
  // label above the lines is closed by its own "Total for <label>"
  if (grid[hi].some(x => ["customer", "name", "donor", "received from"].includes(hnorm(x)))) return grid;
  const closes = new Set(grid.slice(hi + 1).map(r => (Array.isArray(r) ? s(r[0]) : "")).filter(x => /^total for /i.test(x)).map(x => x.slice(10).toLowerCase()));
  const labels = grid.slice(hi + 1).filter(r => Array.isArray(r) && s(r[0]) && !r.slice(1).some(x => s(x))).map(r => s(r[0]).toLowerCase());
  if (!labels.some(l => closes.has(l)) || labels.some(l => /^(checking|savings|undeposited funds|income|expenses?)$/.test(l))) return grid;
  const out = grid.map(r => (Array.isArray(r) ? r.slice() : r));
  out[hi][0] = "Customer";
  let who = "";
  for (let i = hi + 1; i < out.length; i++) {
    const r = out[i];
    if (!Array.isArray(r)) continue;
    const first = s(r[0]), rest = r.slice(1).filter(x => s(x));
    if (first && !rest.length && !/^total\b/i.test(first)) { who = first; continue; }
    if (/^total for /i.test(first) || /^total$/i.test(first)) { if (/^total$/i.test(first)) who = ""; continue; }
    if (!first && rest.length && who) r[0] = who;
  }
  return out;
}
