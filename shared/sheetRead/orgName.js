// shared/sheetRead/orgName.js · is this name an organisation's?
//
// IMPORT-15: moved VERBATIM from names.js and words.js. It reads nothing else, on purpose: the gift reader the Donors page
// loads asks it, and names.js would bring the first names and every heading word along (17 KB on the first load).
const s = v => (v == null ? "" : String(v)).replace(/\s+/g, " ").trim();   // as cells.js
const ORG_WORDS = /\b(foundation|fund|inc|incorporated|llc|l\.l\.c|corp|corporation|company|co\.|church|ministries|ministry|trust|bank|association|club|society|school|university|college|council|group|partners|lp|llp|pc|pllc|daf|giving|philanthropies|charitable|rotary|lions|kiwanis|temple|synagogue|parish|diocese|chapel)\b/i;

// HARDEN-1: a business's own words, matched as whole tokens of the name (the
// imports rule: word boundaries, never substrings), beside ORG_WORDS above.
// Dots are dropped first, so "U.S.A." is "usa" and "L.L.C." is "llc".
const ORG_TOKENS = new Set(["store", "stores", "farm", "farms", "services", "service", "realty", "construction", "excavating", "inn", "community",
  "unlimited", "cafe", "café", "restaurant", "grill", "market", "shop", "ltd", "limited", "enterprises", "enterprise", "industries", "holdings",
  "properties", "motors", "insurance", "agency", "associates", "stables", "stable", "ranch", "vineyards", "winery", "distillery", "brewing",
  "brewery", "plumbing", "electric", "roofing", "landscaping", "lawncare", "contracting", "contractors", "consulting", "solutions", "dental",
  "clinic", "hospital", "pharmacy", "studio", "salon", "academy", "center", "centre", "co", "corp", "inc", "llc", "lp", "llp", "pllc", "plc",
  "usa", "pc", "pa", "dba", "partnership"]);
export const nameTokens = x => s(x).replace(/\./g, "").toLowerCase().split(/[^a-z0-9'’&é-]+/).filter(Boolean);
export function isOrgName(x) { return ORG_WORDS.test(s(x)) || nameTokens(x).some(w => ORG_TOKENS.has(w)); }
