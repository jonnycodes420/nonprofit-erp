// shared/sheetRead/words.js · the words: every header, status, type and method this reader knows, and what each column can be.
//
// SPLIT-5: moved VERBATIM from shared/sheetRead.js, which stays as the index. Nothing in it changed.
import { AUCTION_HEADER_ROLES, AUCTION_ROLE_LABELS } from "../auctionSheet.js";
import { EUROPEAN_HEADER_ROLES } from "../localeCells.js";
import { GIFT_EXTRA_HEADER_ROLES, GIFT_EXTRA_ROLE_LABELS } from "../giftExtras.js";

// ── vocabularies (declared before every reader, the TDZ rule) ─────────────
const ROLE_LABELS = {
  name: "Full name", first: "First name", last: "Last name", lastFirst: "Name (Last, First)",
  org: "Organization", email: "Email", phone: "Phone", address: "Street address",
  address2: "Address line 2", city: "City", state: "State", zip: "ZIP", country: "Country", amount: "Amount",
  date: "Date given", method: "Payment method", frequency: "How often", paid: "Paid yet? (yes/no)",
  status: "Status", type: "Transaction type", pledgeTotal: "Pledge total (all years)", dueDate: "Pledge due date", pledgedOn: "Date pledged",
  fund: "Fund", campaign: "Campaign or appeal", note: "Note", giftNote: "On each gift's note", externalId: "Donor ID (old system)",
  category: "Gift category (an event or appeal becomes the campaign)",
  giftId: "Gift or transaction ID",
  // IMPORT-4: the engagement, communication and role layers. Each lands on the
  // person; nothing in a file with data is left out by default.
  invited: "Invited", rsvp: "RSVP", attended: "Attended", table: "Table", partySize: "Party size",
  logistics: "Event logistics (kept on the attendance)", mailingList: "Mailing list (on or off)",
  optOut: "Opted out of email", doNotEmail: "Do not email", doNotMail: "Do not mail", doNotCall: "Do not call",
  tags: "Tags", aboutThem: "About them", spouse: "Spouse or partner", householdName: "Household",
  // CONNECT-1: who brought them in, matched by name or email to someone already in Steward, never a new person.
  introducedBy: "Introduced by", guestOf: "Guest of",
  doNotContact: "Do not contact", commRestrictions: "Communication restrictions", deceased: "Deceased", volunteer: "Volunteer (yes or x)", board: "Board member",
  staff: "Staff", keep: "Keep as a custom field", totalOf: "A total of another sheet", ignore: "Leave out",
  ...AUCTION_ROLE_LABELS,   // ASKS-1: an auction sheet's item and its fair market value
  ...GIFT_EXTRA_ROLE_LABELS,   // IMPORT-12: soft credits, tributes, anonymous, pledge links, refunds
};
export const SHEET_ROLES = Object.keys(ROLE_LABELS).map(k => ({ key: k, label: ROLE_LABELS[k] }));

// Headers, normalised to lower-case words. Exact header match only (the
// imports rule: a header is matched whole, never by substring).
const HEADER_ROLES = [
  ["first", ["first", "first name", "firstname", "fname", "given name", "contact first name", "primary contact first name", "donor first name", "contact: first name", "first_name"]],
  ["last", ["last", "last name", "lastname", "lname", "surname", "family name", "contact last name", "primary contact last name", "donor last name", "contact: last name", "last_name"]],
  ["name", ["name", "full name", "donor", "donor name", "contact", "contact name", "constituent", "constituent name", "customer", "customer name", "received from", "from", "giver", "account name", "household name", "supporter", "supporter name", "payer", "donor/organization", "name (full)", "person", "guest", "guest name", "attendee"]],
  ["org", ["organization", "organisation", "company", "company name", "organization name", "business", "business name"]],
  ["email", ["email", "e-mail", "email address", "e-mail address", "from email address", "contact email", "primary email", "donor email", "email_address", "personal email"]],
  ["phone", ["phone", "phone number", "phone #", "mobile", "cell", "telephone", "home phone", "mobile phone", "primary phone"]],
  // IMPORT-6: each address family in its mailing, home, billing and primary forms, so
  // "Mailing Zip" goes into the address and never into a custom field (1 Nov)
  ["address", ["address", "street", "address 1", "address1", "address line 1", "mailing address", "street address", "mailing street", "address_1", "addr1", "home street",
               "street 1", "street1", "street line 1", "mailing address 1", "mailing address line 1", "mailing street address", "mailing street 1", "home address", "home street address",
               "billing street", "billing address", "billing address 1", "primary street", "primary address", "address street", "street/address"]],
  ["address2", ["address 2", "address2", "address line 2", "address_2", "apt", "suite", "street 2", "street2", "mailing address 2", "mailing address line 2", "mailing street 2", "apt/suite", "unit"]],
  ["city", ["city", "town", "mailing city", "home city", "billing city", "primary city", "address city", "city/town", "town/city"]],
  ["state", ["state", "st", "province", "state/province", "mailing state/province", "mailing state", "home state", "region", "state province", "province/state",
             "mailing province", "billing state", "billing state/province", "primary state", "address state", "state code", "home state/province"]],
  ["zip", ["zip", "zip code", "zipcode", "postal code", "postcode", "zip/postal code", "mailing zip/postal code", "home zip", "zip_code", "mailing zip", "mailing zip code",
           "mailing zipcode", "mailing postal code", "mailing postcode", "home zip code", "home postal code", "billing zip", "billing zip code", "billing postal code",
           "primary zip", "address zip", "zip+4", "zip 4", "zip + 4", "postal", "postal/zip code", "postal code/zip", "zip/postal"]],
  ["country", ["country", "mailing country", "home country", "billing country", "primary country", "address country", "country/region", "nation"]],
  ["amount", ["amount", "soft credit amount", "gift amount", "donation", "donation amount", "gross", "amount (total)", "gift", "payment amount", "amt", "gift_amount", "total amount", "received amount", "contribution", "amount received", "pledge amount", "gift $", "$"]],
  ["date", ["date", "received", "date of gift", "timestamp", "gift date", "donation date", "close date", "received date", "payment date", "datetime", "transaction date", "deposit date", "date received", "gift_date", "date given", "created at", "donated at"]],
  ["method", ["method", "payment method", "payment type", "pay method", "tender", "paid by", "payment", "pay type", "payment_method", "gift method", "how paid"]],
  ["frequency", ["frequency", "recurring", "recurrence", "interval", "schedule", "how often", "gift frequency"]],
  ["paid", ["completed", "paid", "paid?", "collected", "fulfilled", "received?", "complete", "paid yet"]],
  ["status", ["status", "stage", "payment status", "gift status", "transaction status"]],
  ["type", ["type", "transaction type", "txn type", "gift type", "kind", "gift kind", "credit type", "credit kind", "hard/soft", "hard or soft", "soft/hard"]],   // FIX-76 item 4
  ["pledgeTotal", ["pledge total", "total pledged", "total pledge", "3 yr total", "3 year total", "three year total", "multi-year total", "commitment", "total commitment"]],
  ["fund", ["fund", "designation", "fund name", "gl code", "fund/designation", "restricted to", "gl_code", "transaction fund", "gift fund", "donation fund", "fund description"]],
  ["campaign", ["campaign", "appeal", "campaign title", "campaign name", "solicit code", "appeal name", "event", "solicit_code", "transaction campaign", "gift campaign", "donation campaign", "campaign description"]],
  ["note", ["note", "notes", "memo", "memo/description", "description", "comments", "comment", "message", "dedication", "gift note"]],
  ["externalId", ["donor id", "constituent id", "account number", "account id", "donor_id", "id number", "donor number", "contact id", "supporter id", "account #", "account no"]],
  ["giftId", ["transaction id", "gift id", "receipt", "receipt #", "num", "ref", "reference", "payment id", "id", "receipt number", "check #", "check number", "opportunity id", "gift_id"]],
  ["invited", ["invited", "invite", "invitation", "invited?", "on invite list"]],
  ["rsvp", ["rsvp", "rsvp'd", "rsvpd", "rsvp?", "rsvp status", "registered", "responded", "coming", "attending"]],
  ["attended", ["attended", "attended?", "checked in", "check in", "checked-in", "came", "present", "attendance", "showed", "showed up"]],
  ["table", ["table", "table #", "table number", "table no", "seat", "seating", "table assignment"]],
  ["partySize", ["party size", "guests", "# guests", "number of guests", "guest count", "party", "headcount", "tickets", "seats"]],
  ["logistics", ["name tag", "nametag", "name badge", "invite sent", "invitation sent", "called", "call made", "reminder sent", "thank you sent"]],
  ["mailingList", ["mailing list", "newsletter", "email list", "opt in", "opt-in", "subscribed", "email opt in", "on mailing list", "mailing", "e-news"]],
  // IMPORT-8: a communication choice comes only from a column whose header
  // names one, in the plain words and the other systems' own spellings
  // (Salesforce HasOptedOutOfEmail / DoNotCall / npsp__Do_Not_Contact__c,
  // Bloomerang and Neon "Email Opt-Out", DonorPerfect NOMAIL / NO_EMAIL).
  ["optOut", ["unsubscribed", "opt out", "opted out", "opt-out", "unsubscribe", "email opt out", "email opt-out", "email optout", "emailoptout",
    "hasoptedoutofemail", "has opted out of email", "opted out of email", "email opted out", "email unsubscribed", "unsubscribed from email", "global unsubscribe"]],
  ["doNotEmail", ["do not email", "no email", "dne", "do not e-mail", "donotemail", "no e-mail", "no emails", "do not email?", "email: do not", "no email please"]],
  ["doNotMail", ["do not mail", "no mail", "dnm", "no mailings", "nomail", "donotmail", "do not mail?", "no postal mail", "no physical mail"]],
  ["doNotCall", ["do not call", "no calls", "no phone calls", "donotcall", "do not phone", "do not call?", "no phone"]],
  ["doNotContact", ["do not contact", "dnc", "no contact", "do not solicit", "donotcontact", "npsp do not contact c", "do not contact?", "do not solicit?", "donotsolicit", "no solicitation", "nosolicit"]],
  ["commRestrictions", ["communication restrictions", "communication restriction", "contact restrictions", "solicitation restrictions"]],
  ["deceased", ["deceased", "is deceased", "passed away", "died"]],
  // IMPORT-8 · FIELDS LAND WHERE THEY BELONG: tags are Steward tags, About
  // them is the About-them note, a partner is offered as a link, a household
  // column puts its people in one household. None is a custom field.
  ["tags", ["tags", "tag", "labels", "keywords", "constituent codes", "groups"]],
  ["aboutThem", ["about them", "about", "bio", "background", "about him", "about her"]],
  ["spouse", ["spouse", "partner", "spouse/partner", "spouse / partner", "spouse name", "partner name", "spouse or partner", "significant other"]],
  ["householdName", ["household", "household name", "account household", "household account", "family household"]],
  // CONNECT-1: only the unambiguous headers. "Referred by", "Invited by" and the like often hold a
  // first name or a channel, and stay a custom field (kept whole) unless she picks the role.
  ["introducedBy", ["introduced by", "introduced through"]],
  ["guestOf", ["guest of"]],
  ["volunteer", ["volunteer", "volunteered", "volunteer?", "is volunteer", "volunteers"]],
  ["board", ["board", "board member", "on board", "trustee", "board?"]],
  ["staff", ["staff", "employee", "staff member", "staff?"]],
  ...AUCTION_HEADER_ROLES,   // ASKS-1: Bidder, Winning bid, Item, Value (shared/auctionSheet.js)
  ...GIFT_EXTRA_HEADER_ROLES,   // IMPORT-12 (shared/giftExtras.js)
  ...EUROPEAN_HEADER_ROLES,   // IMPORT-14: Nom, Montant, Datum (shared/localeCells.js)
];
// A column that adds up money kept elsewhere ("Gave at dinner" beside a Gifts
// sheet). Checked against the gifts before it is skipped; one that does not
// foot is kept, never dropped.
const TOTAL_OF_RE = /^(gave at .+|gift total|total gifts?|total given|total donated|amount given|giving total|.+ gift total|total giving|gave)$/i;
// Columns that mean "this sheet is about volunteers" when nothing else says so.
const VOLUNTEER_HDR = new Set(["hours", "volunteer hours", "shifts", "shift", "volunteer role", "availability", "skills", "hours served", "hours volunteered"]);
const OPT_OUT_WORDS = /^(unsubscribed?|opt(ed)?[- ]?out|remove|removed|no emails?|do not email|stop|off|bounced? and removed)$/i;
const EVENT_WORD_RE = /\b(dinner|gala|lunch|luncheon|breakfast|auction|benefit|banquet|celebration|party|golf|walk|run|5k|concert|reception|fundraiser|night|brunch|tea|festival|open house)\b/i;
// The roles that put a value on the person (core Steward fields).
const PERSON_ROLES = new Set(["name", "first", "last", "lastFirst", "org", "email", "phone", "address", "address2", "city", "state", "zip", "country", "externalId",
  "tags", "aboutThem", "spouse", "householdName", "introducedBy", "guestOf"]);
export const ENGAGE_ROLES = new Set(["invited", "rsvp", "attended", "table", "partySize", "logistics"]);
export const COMMS_ROLES = new Set(["mailingList", "optOut", "doNotEmail", "doNotMail", "doNotCall", "doNotContact", "deceased", "commRestrictions"]);
export const ROLE_FLAG_ROLES = new Set(["volunteer", "board", "staff"]);
const HEADER_INDEX = new Map();
for (const [role, list] of HEADER_ROLES) for (const h of list) if (!HEADER_INDEX.has(h)) HEADER_INDEX.set(h, role);
// Columns that are deliberately left out, with the reason said out loud.
const IGNORED_HEADERS = new Map([
  ["fee", "a processing fee, not the gift"], ["fees", "a processing fee, not the gift"],
  ["net", "the amount after fees; the gift is the gross"], ["net amount", "the amount after fees; the gift is the gross"],
  ["fee amount", "a processing fee, not the gift"], ["processing fee", "a processing fee, not the gift"],
  ["fee covered", "whether the donor covered the fee"], ["amount (fee)", "a processing fee, not the gift"],
  ["amount (net)", "the amount after fees; the gift is the gross"], ["amount (tip)", "a tip, not the gift"],
  ["time", "the time of day"], ["timezone", "the time zone"], ["time zone", "the time zone"],
  ["currency", "the currency (dollars)"], ["clr", "the bank's cleared mark"],
  ["opportunity name", "a label the old system made from the name and date"],
  ["to", "who received the payment (you)"], ["funding source", "the payer's bank or card"],
  ["destination", "where the money went"], ["beginning balance", "a running balance"],
  ["ending balance", "a running balance"], ["balance", "a running balance"], ["vendor", "a bill paid, not a gift"],
  ["split", "the account it posted to"], ["account", "the account it posted to"],
  ["statement period venmo fees", "a fee"], ["terminal location", "where it was taken"],
  ["year to date", "a running total"], ["to email address", "your own address"], ["amount (tax)", "sales tax, not the gift"],
  ["tax rate", "sales tax, not the gift"], ["tax exempt", "sales tax, not the gift"], ["disclaimer", "the statement's small print"],
  ["year to date venmo fees", "a fee"], ["receipt id", "the processor's receipt"], ["ytd", "a running total"], ["lifetime giving", "a running total from the old system"],
]);
// FIX-52: a sheet of review notes about people already listed ("Check these":
// Person, What to check, How matched) is not a list of people. These headers
// are a reviewer's, never a person's field.
const NOTES_HDR_RE = /^(what to check|to check|check|check this|needs checking|how matched|matched (by|on|how)|match(ed)?|match type|match reason|why|reason|issue|issues|problem|problems|question|questions|review|review note|flag|flags|reviewer note|comment|comments|note|notes|action|to do|todo)$/;
// The sheet's own counts above a header ("People 443", "Attended (checked in) 172").
const SHEET_FIGURE_RE = /^(.{2,40}?)[\s:=]+([\d,]+)$/;
const NUMERIC_TOTAL_RE = /\b(sub-?total|grand total|total|totals|sum)\b/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const YES = new Set(["yes", "y", "true", "x", "paid", "done", "complete", "completed", "received", "collected", "1", "✓", "✔"]);
const NO = new Set(["no", "n", "false", "unpaid", "not yet", "pending", "0", "open", "outstanding", "pledged", "promised"]);
// Status words, read as stage words (imports rule). Anything not listed is a
// question for a person, never a guess.
const STATUS_PAID = new Set(["completed", "complete", "succeeded", "success", "paid", "closed won", "posted", "received", "settled", "cleared", "approved", "captured", "deposited"]);
const STATUS_PLEDGE = new Set(["pledged", "promised", "open", "outstanding", "committed", "not yet received", "not received", "unpaid", "balance due", "pledge", "awaiting payment",
  "not yet paid", "not paid", "not paid yet", "to be paid", "owed", "due"]);
const STATUS_ASIDE = new Set(["refunded", "failed", "denied", "declined", "reversed", "canceled", "cancelled", "voided", "void", "pending", "chargeback", "disputed", "closed lost", "partially refunded", "unclaimed", "expired", "split main"]);
const TYPE_GIFT = /^(donation|donation payment|payment|deposit|sales receipt|gift|contribution|charge|website payment|express checkout payment|mobile payment|subscription payment|recurring payment|p2p|merchant transaction|credit card|one-time donation|recurring donation|check|cash)$/i;
const TYPE_ASIDE = /(withdrawal|transfer|refund|fee|journal|bill|expense|hold|reversal|invoice|payout|authorization|currency conversion)/i;
const ORG_WORDS = /\b(foundation|fund|inc|incorporated|llc|l\.l\.c|corp|corporation|company|co\.|church|ministries|ministry|trust|bank|association|club|society|school|university|college|council|group|partners|lp|llp|pc|pllc|daf|giving|philanthropies|charitable|rotary|lions|kiwanis|temple|synagogue|parish|diocese|chapel)\b/i;
const GIFT_CATEGORY_HDR = /^(category|gift category|donation category|giving category|income category|revenue category|class|gift class|income type|contribution type)$/;
// HARDEN-1 (Jonathan, 27 Oct): in a category column only an event or appeal
// label is a campaign ("Bourbon & Breeders Gala", "Gallop & Glow 5K"); an
// accounting label ("Business Contributions") stays on its gift as its category.
const EVENT_APPEAL_WORDS = /\b(gala|ball|5k|10k|half marathon|marathon|fun run|run|walk|race|trot|ride|dinner|luncheon|lunch|breakfast|brunch|banquet|auction|raffle|appeal|campaign|drive|telethon|radiothon|golf|tournament|classic|derby|fundraiser|benefit|concert|festival|fair|party|soiree|celebration|event|night|challenge|giving tuesday|givingtuesday|year[- ]end appeal)\b/i;
const PAID_OUT_RE = /\b(purchase|purchased|paid to|payment to|expense|bill|invoice|reimburse(ment)?|bought|vendor|supplies)\b/i;
const TITLE_RE = /^(mr|mrs|ms|miss|mx|dr|rev|fr|sr|jr|the honorable|hon|prof)\.?$/i;
// Payment methods, mapped to Steward's words; anything else is Other with the
// original text kept on the gift.
const METHOD_MAP = [
  [/^(online|web|website|internet|online giving|web form|givebutter|paypal|venmo|stripe|square|zelle|apple pay|google pay|cash app)$/i, "Card", "online"],
  [/^(credit|credit card|cc|card|debit|debit card|visa|mastercard|amex|american express|discover|creditcard|credit_card|card payment)$/i, "Card", null],
  [/^(check|cheque|chk|ck|personal check|business check|cashier'?s check)$/i, "Check", null],
  [/^(cash|currency)$/i, "Cash", null],
  [/^(stock|stock transfer|securities|shares|stock gift|equities)$/i, "Stock", null],
  [/^(investment dist|investment distribution|investment pledge|brokerage)$/i, "Stock", null],
  [/^(retirement dist|retirement distribution|ira|ira distribution|qcd|qualified charitable distribution|ira rollover|rmd)$/i, "Qualified charitable distribution", null],
  [/^(foundation|foundation grant|grant|private foundation)$/i, "Foundation", null],
  [/^(daf|donor advised fund|donor-advised fund)$/i, "DAF", null],
  [/^(ach|eft|bank transfer|wire|direct deposit|bank draft)$/i, "ACH", null],
  [/^(in[- ]?kind|ik|goods|gift in kind|non-?cash)$/i, "In-kind", null],
];
const RECURRING_RE = /^(rec+ur+ing|monthly|recurring monthly|month|every month|sustainer|recurring gift|per month|\/mo|mo)$/i;
const ONCE_RE = /^(once|one[- ]?time|single|one off|one-off|onetime)$/i;
const MULTIYEAR_RE = /^x\s*(\d)\s*(years?|yrs?)$|^(\d)\s*(years?|yrs?)$|^(\d)[- ]year( pledge)?$/i;
const ANNUAL_RE = /^(annual|annually|yearly|every year)$/i;
const QUARTERLY_RE = /^(quarterly|every quarter)$/i;
const DATE_HDR_WORD = /\b(date|datetime|day|when|given on|received on)\b/i;
const MONTH_LABEL_RE = new RegExp(`^(${MONTHS.join("|")})[a-z]*\\.?(\\s+\\d{4})?$`, "i");

// read by the other parts; not one of sheetRead.js's exports
export {
  ROLE_LABELS, TOTAL_OF_RE, VOLUNTEER_HDR, OPT_OUT_WORDS, EVENT_WORD_RE, HEADER_INDEX, IGNORED_HEADERS, NOTES_HDR_RE,
  SHEET_FIGURE_RE, NUMERIC_TOTAL_RE, MONTHS, YES, NO, STATUS_PAID, STATUS_PLEDGE, STATUS_ASIDE, TYPE_GIFT, TYPE_ASIDE,
  ORG_WORDS, GIFT_CATEGORY_HDR, EVENT_APPEAL_WORDS, PAID_OUT_RE, TITLE_RE, METHOD_MAP, RECURRING_RE, ONCE_RE,
  MULTIYEAR_RE, ANNUAL_RE, QUARTERLY_RE, DATE_HDR_WORD,
};
