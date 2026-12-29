// shared/importShape/workbookFields.js · the standard fields and the header words that map to each.
//
// SPLIT-5: moved VERBATIM from shared/importShape.js, which stays as the index. Nothing in it changed.
import { normalizeHeader } from "./headers.js";
import { validateMappingChoice } from "./columns.js";
import { detectExclusionColumn } from "../customFieldShape.js";
import { DO_NOT_HEADERS } from "../doNotWords.js";

// ── Part 4.2 — THE STANDARD LIST IS COMPLETE. One entry per standard field,
// with the header vocabulary that auto-maps to it. Aliases match the WHOLE
// normalized header (never a substring — "Unnamed: 31" containing "name" is
// the pinned trap that threw away 23,867 donors), case- and punctuation-
// insensitive.
// BUILD-84 census — one normaliser for the whole file (this was a second copy
// with a narrower separator class, so "board (y/n)" normalised differently
// here than in the CSV mapper).
const normHdr = normalizeHeader;
export const STANDARD_DONOR_FIELDS = [
  { key: "donorId",    label: "Donor ID",     aliases: ["donor id", "constituent id", "account id", "account no", "account number", "account", "record id", "supporter id", "member id", "contact id", "customer id", "pid", "cid", "donor no", "donor number", "constituent"] },
  { key: "_firstName", label: "First name",   aliases: ["first", "first name", "firstname", "given name"] },
  { key: "_lastName",  label: "Last name",    aliases: ["last", "last name", "lastname", "surname", "family name"] },
  { key: "name",       label: "Full name",    aliases: ["name", "full name", "donor name", "display name", "contact name"] },
  // BUILD-84 P0-2 — the organization IS the donor when a row carries one.
  { key: "organization", label: "Organization", aliases: ["organization", "organisation", "org", "org name", "organization name", "organisation name", "company", "company name", "business", "business name", "institution", "employer name"] },
  { key: "middleName", label: "Middle",       aliases: ["middle", "middle name", "middle initial", "mi"] },
  { key: "suffix",     label: "Suffix",       aliases: ["suffix", "name suffix"] },
  { key: "salutation", label: "Salutation",   aliases: ["salutation", "title", "prefix", "greeting", "dear"] },
  { key: "spouse",     label: "Spouse",       aliases: ["spouse", "spouse name", "partner", "partner name"] },
  { key: "householdId",label: "Household ID", aliases: ["household id", "household", "hh id", "family id"] },
  { key: "email",      label: "Email",        aliases: ["email", "email address", "e mail", "primary email"] },
  { key: "email2",     label: "Email 2",      aliases: ["email 2", "email2", "secondary email", "alt email", "other email"] },
  { key: "phone",      label: "Phone",        aliases: ["phone", "phone number", "telephone", "home phone", "primary phone"] },
  { key: "mobile",     label: "Mobile",       aliases: ["mobile", "cell", "cell phone", "mobile phone"] },
  { key: "address1",   label: "Address 1",    aliases: ["address", "address 1", "address1", "street", "street address", "addr 1", "address line 1"] },
  { key: "address2",   label: "Address 2",    aliases: ["address 2", "address2", "addr 2", "address line 2", "apt", "unit"] },
  { key: "city",       label: "City",         aliases: ["city", "town"] },
  { key: "state",      label: "State",        aliases: ["state", "province", "region", "st"] },
  { key: "zip",        label: "ZIP",          aliases: ["zip", "zip code", "postal", "postal code", "postcode"] },
  { key: "country",    label: "Country",      aliases: ["country"] },
  { key: "donorType",  label: "Donor type",   aliases: ["donor type", "constituent type", "record type", "entity type"] },
  { key: "board",      label: "Board",        aliases: ["board", "board member", "board?"] },
  // BUILD-98 Part 6 — a wealth screen (DonorSearch / iWave) the old CRM carried.
  { key: "wealthRating",   label: "Wealth screen rating",   aliases: ["ds rating", "donorsearch rating", "donor search rating", "iwave score", "iwave rating", "wealth rating"] },
  // WEALTH-1: Steward's own 1 to 5, set by her team (a vendor's score is the rating above).
  { key: "wealthScore",    label: "Wealth Score (1 to 5)",  aliases: ["wealth score", "wealth rank", "wealth ranking", "steward wealth score"] },
  { key: "wealthCapacity", label: "Wealth screen capacity", aliases: ["ds capacity", "donorsearch capacity", "iwave capacity", "wealth capacity", "estimated capacity", "gift capacity", "capacity range"] },
  { key: "wealthDate",     label: "Wealth screen date",     aliases: ["ds date", "donorsearch date", "iwave date", "wealth screen date", "screening date"] },
  { key: "birthday",   label: "Birthday",     aliases: ["birthday", "birth date", "birthdate", "date of birth", "dob", "bday"] },
  { key: "aboutThem",  label: "About them",   aliases: ["about them", "about"] },   // DATES-1
  // The flag family (BUILD-58/BUILD-80) — detectExclusionColumn routes these;
  // they are here so the DROPDOWN shows them as standard targets too.
  { key: "doNotMail",    label: "Do not mail",    aliases: DO_NOT_HEADERS.doNotMail.map(normHdr), flag: true },
  { key: "doNotSolicit", label: "Do not solicit", aliases: DO_NOT_HEADERS.doNotSolicit.map(normHdr), flag: true },
  { key: "doNotEmail",   label: "Do not email",   aliases: DO_NOT_HEADERS.doNotEmail.map(normHdr), flag: true },
  { key: "doNotContact", label: "Do not contact", aliases: DO_NOT_HEADERS.doNotContact.map(normHdr), flag: true },
  { key: "deceased",     label: "Deceased",       aliases: ["deceased", "is deceased", "deceased?"], flag: true },
  { key: "deceasedDate", label: "Date of death",  aliases: ["date of death", "deceased date"], flag: true },
  { key: "status",     label: "Status",       aliases: ["status", "donor status"] },
  { key: "notes",      label: "Notes",        aliases: ["notes", "note", "comments", "memo", "remarks", "background"] },
  { key: "owner",      label: "Owner",        aliases: ["owner", "assigned to", "assigned officer", "solicitor", "gift officer", "relationship manager", "account manager", "managed by", "assigned fundraiser"] },
  // aggregate history columns a donors sheet legitimately carries
  { key: "total",      label: "Lifetime giving", aliases: ["lifetime giving", "lifetime", "total giving", "total", "total donated", "cumulative giving"] },
  { key: "lastGift",   label: "Last gift date",  aliases: ["last gift", "last gift date", "last donation date", "most recent gift date"] },
  { key: "firstGift",  label: "First gift date", aliases: ["first gift", "first gift date"] },
  { key: "gifts",      label: "Gift count",      aliases: ["gift count", "gifts", "number of gifts", "# gifts", "# donations", "donations"] },
];
export const STANDARD_GIFT_FIELDS = [
  { key: "externalId", label: "Gift ID",      aliases: ["gift id", "gift no", "gift number", "transaction id", "ref", "reference", "ref no", "receipt id"] },
  { key: "donorId",    label: "Donor ID",     aliases: ["donor id", "constituent id", "account id", "account no", "id", "pid", "cid", "supporter id", "member id", "donor no", "constituent"] },
  { key: "date",       label: "Date",         aliases: ["date", "gift date", "donation date", "transaction date", "posted", "post date"] },
  { key: "amount",     label: "Amount",       aliases: ["amount", "gift amount", "donation amount", "amt", "total", "value"] },
  { key: "type",       label: "Gift type",    aliases: ["type", "gift type", "payment type", "transaction type"] },
  { key: "fund",       label: "Fund",         aliases: ["fund", "designation", "restriction", "purpose", "allocation"] },
  { key: "campaign",   label: "Appeal",       aliases: ["appeal", "campaign", "appeal code", "source", "source code", "solicitation"] },
  { key: "paymentMethod", label: "Payment method", aliases: ["payment method", "payment", "pay method", "tender", "method"] },
  { key: "receipt",    label: "Receipt",      aliases: ["receipt", "receipt no", "receipt #", "receipt number", "receipted"] },
  { key: "softCreditTo", label: "Soft credit to", aliases: ["soft credit", "soft credit id", "soft credit to", "credited to"] },
  { key: "pledgeId",   label: "Pledge ID",    aliases: ["pledge id", "pledge no", "pledge #"] },
  { key: "donorName",  label: "Donor name",   aliases: ["donor name", "donor", "name", "constituent name", "full name", "donor email"] },
  { key: "donorEmail", label: "Donor email",  aliases: ["email", "donor email", "email address"] },
  { key: "notes",      label: "Notes",        aliases: ["notes", "note", "comments", "memo", "background"] },
];
export const STANDARD_RECURRING_FIELDS = [
  { key: "donorId",    label: "Donor ID",     aliases: ["donor id", "constituent id", "id", "account id"] },
  { key: "frequency",  label: "Frequency",    aliases: ["frequency", "freq", "cadence", "interval"] },
  { key: "amount",     label: "Amount",       aliases: ["amount", "gift amount", "amt"] },
  { key: "startDate",  label: "Start date",   aliases: ["start date", "started", "since", "first charge"] },
  { key: "lastCharge", label: "Last charge",  aliases: ["last charge", "last charged", "last payment", "last gift"] },
  { key: "status",     label: "Status",       aliases: ["status", "state"] },
  { key: "cardOnFile", label: "Card on file", aliases: ["card on file", "card", "payment method"] },
];

// guessStandardField(header, entity) — WHOLE-HEADER alias match (normalized),
// with the evidence sentence the BUILD-80 rule requires per guess. Entity
// vocabulary differs: a bare "ID" on a GIFTS sheet is the donor key (the
// legacy-export shape this build exists for); on a donors sheet it is the
// Donor ID too; "Ref" on gifts is the gift id; "Designation"→Fund,
// "Campaign"→Appeal.
export function guessStandardField(header, entity = "donor") {
  const h = normHdr(header);
  if (!h) return null;
  const list = entity === "gift" ? STANDARD_GIFT_FIELDS : entity === "recurring" ? STANDARD_RECURRING_FIELDS : STANDARD_DONOR_FIELDS;
  if (entity === "gift" && h === "id") return { key: "donorId", evidence: `“${header}” on a gift sheet is the donor key — the column that links each gift to its person` };
  if (entity === "donor" && h === "id") return { key: "donorId", evidence: `“${header}” — the donor's identifier from the source system` };
  for (const f of list) {
    if (f.aliases.includes(h)) return { key: f.key, evidence: `“${header}” matches the standard ${f.label} field` };
  }
  return null;
}

// buildStandardMapping(headers, rows, entity) — the auto-mapper, rebuilt on
// three rules the Part 0 catastrophe demands:
//  1. WHOLE-header vocabulary only (substring matching is how "Unnamed: 31"
//     became the name column and 23,867 of 25,300 donors were thrown away).
//  2. ONE header per field: a second header guessing an already-taken field
//     falls to its secondary slot (Email→Email 2, Phone→Mobile) or stays
//     unmapped — never a silent overwrite (Email 2 overwriting Email was the
//     other half of the catastrophe).
//  3. Every guess still passes validateMappingChoice over the full values.
const SECONDARY_SLOT = { email: "email2", phone: "mobile", address1: "address2" };
const FLAG_KEYS = new Set(STANDARD_DONOR_FIELDS.filter(f => f.flag).map(f => f.key));
export function buildStandardMapping(headers = [], rows = [], entity = "donor") {
  const mapping = {};   // header → field key
  const evidence = {};  // header → sentence
  const taken = new Set();
  for (const header of headers) {
    // FIX-138: a column the screen calls a mark is a mark, by the screen's own test (detectExclusionColumn), and two columns may say
    // the same one. Solicit Code ("exclusion", several marks in one column) has no field here.
    const mark = entity === "donor" ? detectExclusionColumn(header, rows.map(r => r[header])) : null;
    if (mark && FLAG_KEYS.has(mark.flag)) {
      mapping[header] = mark.flag; taken.add(mark.flag);
      evidence[header] = mark.via === "header" ? `“${header}” is a mark that keeps people off asks` : `the values in “${header}” are marks that keep people off asks`;
      continue;
    }
    const g = guessStandardField(header, entity);
    if (!g) continue;
    let key = g.key;
    if (taken.has(key)) {
      const alt = SECONDARY_SLOT[key];
      if (alt && !taken.has(alt)) { key = alt; }
      else { evidence[header] = `“${header}” also looks like ${g.key}, but that field is already mapped — left for you`; continue; }
    }
    const legacyKey = { address1: "address", middleName: "middle" }[key] || key;
    const v = validateMappingChoice(headers, rows, header, legacyKey === "donorId" ? "" : legacyKey);
    if (!v.ok) { evidence[header] = `“${header}” → ${key} refused: ${v.summary}`; continue; }
    mapping[header] = key;
    taken.add(key);
    evidence[header] = g.evidence + (v.summary ? ` — ${v.summary}` : "");
  }
  return { mapping, evidence };
}
