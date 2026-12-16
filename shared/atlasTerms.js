// shared/atlasTerms.js · AGENT-6 item 3. WHAT ATLAS MEANS BY EACH WORD, IN ONE FILE.
//
// A director says "first-time donors", "lapsed", "contacted". Each term here has one meaning, the one Steward already
// counts by, and names the function that computes it (`by`: a file in shared/numbers/ and what it exports, held by
// tests/atlas-agent-ground.test.js). Atlas's agent reads this list (its definitions() tool) and asks for a term exactly the way
// `ask` says; a word that isn't here, it asks her about, with choices. Settings > Atlas shows the same list, read-only.
// A group the screens already name keeps that screen's own sentence (shared/populationWords.js), never a second wording.
// ES module, pure data: the browser and the server both read it.
import { POPULATIONS } from "./populationWords.js";

const said = id => POPULATIONS[id].sentence.replace(/^[^:(]*(?:\([^)]*\))?:\s*/, "").replace(/^./, c => c.toUpperCase());
const T = (key, term, also, means, by, ask) => Object.freeze({ key, term, also, means, by, ask });

export const ATLAS_TERMS = Object.freeze([
  T("gave", "Gave", ["donated", "contributed", "gift"], "A gift in the person's own name, above $0, not refunded in full. A pledge is not a gift until it is paid, and soft or matching credit is not a gift.",
    ["money", "GIFT"], "find_people one_gift, gave or lifetime; the gifts tool for the gifts themselves"),
  T("gave_over", "Gave over an amount", ["gave big", "big gift", "gifts over"], "One gift of more than that amount, unless you say in total, lifetime or in a year.",
    ["largestGift", "LARGEST_GIFT"], "find_people field one_gift, op over; for a total use lifetime, or gave_total with gave"),
  T("largest_gift", "Largest gift", ["biggest gift"], "The largest single gift a person has given, the more recent one on a tie.",
    ["largestGift", "largestGifts"], "find_people sort largest_gift"),
  T("lifetime", "Lifetime giving", ["total giving", "has given in all"], "Everything a person has given, refunds taken off, with any total brought over from your old system.",
    ["lifetime", "LIFETIME"], "find_people field lifetime"),
  T("first_time_donor", "First-time donor", ["new donor", "gave for the first time", "first gift"], "A person whose first gift ever is dated in the period. Someone who gave before, even once, is not a first-time donor.",
    ["firstGift", "FIRST_DATE"], "find_people field first_gift_date with the period, or figure new_donor_count"),
  T("lapsed", "Lapsed", ["stopped giving", "lapsed donor"], said("lapsed"), ["lapse", "lapsedSql"], "find_people field status is lapsed"),
  T("lapsing", "Lapsing", ["about to lapse", "slipping"], said("lapsing"), ["lapse", "lapsingSql"], "find_people field status is lapsing"),
  T("lybunt", "LYBUNT", ["gave last year but not this year"], said("lybunt"), ["bunt", "buntSql"], "find_people field status is lybunt, or figure lybunt"),
  T("sybunt", "SYBUNT", ["gave some year but not this year"], "Gave in some fiscal year before last, and nothing last year or this year.", ["bunt", "buntSql"], "find_people field status is sybunt"),
  T("retention", "Retention", ["retention rate", "how many gave again"], "Of the people who gave last fiscal year, the share who have given again this fiscal year.",
    ["retentionFigures", "retentionSql"], "figure retention_rate"),
  T("recaptured", "Came back", ["recaptured", "reactivated"], "A person whose first gift in the period came after twelve months or more with no gift.", ["retained", "GAVE_IN"], "figure recaptured_count"),
  T("monthly_giver", "Monthly giver", ["monthly donor", "recurring donor", "sustainer"], said("monthly_givers"), ["givesMonthly", "givesMonthlyIds"], "figure recurring_donors for how many and who, recurring_monthly_value for how much a month; both read the running plans. find_people field monthly, op yes is wider: it adds people who give about once a month with no plan"),
  T("donor", "Donor", ["supporter", "giver"], said("donors"), ["isDonor", "IS_DONOR"], "find_people; figure donor_count for how many gave in a period"),
  T("contacted", "Contacted", ["in touch with", "reached out to", "talked to", "haven't contacted"], "A call, a meeting, an email or a stewardship touch logged with the person. A note on their record, a receipt and a bulk mailing are not contact.",
    ["contacted", "CONTACT_TYPES"], "find_people field last_contact, op before, with the first day that counts"),
  T("major_donor", "Major donor", ["major gift", "major prospect"], "A person whose largest gift is at or above your organization's major gift amount (Settings sets it).",
    ["largestGift", "LARGEST_GIFT"], "org() gives the amount; then find_people one_gift at_least that amount"),
  T("unthanked", "Not yet thanked", ["thank-yous owed", "needs a thank-you"], "A gift with no thank-you recorded.", ["thanks", "THANKED"], "figure unthanked, or find_people status is not_thanked"),
  T("this_year", "This year", ["this fiscal year", "so far this year"], "Your organization's own fiscal year, from its first day through today.", ["fiscalYear", "fiscalYear"], "org() gives the dates"),
  T("last_year", "Last year", ["the last year", "in the last year"], "\"Last year\" is the whole fiscal year before this one. \"In the last year\" and \"in a year\" are the twelve months up to today.", ["fiscalYear", "thisAndLast"], "org() gives both sets of dates"),
]);

export const atlasTerm = key => ATLAS_TERMS.find(t => t.key === key) || null;
