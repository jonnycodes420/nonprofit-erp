// shared/sheetRead/names.js · names: one person, a couple, a household or an organisation.
//
// SPLIT-5: moved VERBATIM from shared/sheetRead.js, which stays as the index. Nothing in it changed.
import { resolveDonorIdentity } from "../importShape.js";
import { isGivenName } from "../givenNames.js";
import { ORG_WORDS, TITLE_RE } from "./words.js";
import { s } from "./cells.js";

// HARDEN-1: a business's own words, matched as whole tokens of the name (the
// imports rule: word boundaries, never substrings), beside ORG_WORDS above.
// Dots are dropped first, so "U.S.A." is "usa" and "L.L.C." is "llc".
const ORG_TOKENS = new Set(["store", "stores", "farm", "farms", "services", "service", "realty", "construction", "excavating", "inn", "community",
  "unlimited", "cafe", "café", "restaurant", "grill", "market", "shop", "ltd", "limited", "enterprises", "enterprise", "industries", "holdings",
  "properties", "motors", "insurance", "agency", "associates", "stables", "stable", "ranch", "vineyards", "winery", "distillery", "brewing",
  "brewery", "plumbing", "electric", "roofing", "landscaping", "lawncare", "contracting", "contractors", "consulting", "solutions", "dental",
  "clinic", "hospital", "pharmacy", "studio", "salon", "academy", "center", "centre", "co", "corp", "inc", "llc", "lp", "llp", "pllc", "plc",
  "usa", "pc", "pa", "dba", "partnership"]);
// after a comma: a company's ending ("Car Town Kia, U.S.A") or a person's
// suffix ("Perel V. Warville, Jr"); either way the name is not "Last, First"
const ORG_SUFFIX = new Set(["inc", "llc", "ltd", "corp", "co", "lp", "llp", "pllc", "plc", "pc", "pa", "usa", "us", "na", "company", "incorporated", "limited"]);
const PERSON_SUFFIX = new Set(["jr", "sr", "ii", "iii", "iv", "v", "esq", "md", "phd", "dds", "cpa", "rn", "dvm", "do"]);
const nameTokens = x => s(x).replace(/\./g, "").toLowerCase().split(/[^a-z0-9'’&é-]+/).filter(Boolean);
export function isOrgName(x) { return ORG_WORDS.test(s(x)) || nameTokens(x).some(w => ORG_TOKENS.has(w)); }
// "Last, First" only when the part after the comma can be a first name: not a
// company's ending, not a suffix, not a place in capitals after a mixed-case
// name ("Cranwick Allow Glenstead, OAKWOOD"), and not after three or more words.
function commaIsLastFirst(before, after) {
  const a = nameTokens(after);
  if (!a.length || a.every(w => ORG_SUFFIX.has(w) || PERSON_SUFFIX.has(w))) return false;
  if (after === after.toUpperCase() && /[A-Z]{2}/.test(after) && before !== before.toUpperCase()) return false;
  if (before.split(/\s+/).filter(w => !/^(van|von|de|del|der|da|di|la|le|st\.?|mac|mc|o')$/i.test(w)).length >= 3) return false;
  return true;
}
// IMPORT-5 · A COUPLE WRITTEN WITH A COMMA. "Alex, Brad Hollins": one first
// name before the comma, a first name and a surname after it, is two people of
// one household ("Alex & Brad Hollins"), never "Last, First". The last word must
// not itself be a first name ("Thomas, Paul James" stays Paul James Thomas).
// FIX-59: the second first name need not be on the list ("Josh, Kesi Tanabe"):
// a known first name before the comma, then exactly two capitalised words, the
// last not a first name either. "Last, First Middle" would need a surname that
// is also a first name, so the first names that are common surnames ("Grant,
// Kesi Mae") keep reading "Last, First".
const SURNAME_LIKE = new Set(("thomas lewis grant dean wade mitchell marshall howard james allen lee scott morgan taylor carter russell "
  + "warren wayne gordon curtis craig kelly ross ray jordan bruce henry george arthur martin owen wesley clay chase lance kent kirk "
  + "glenn dale mason logan tyler douglas stanley herbert vernon norman milton marion lynn neil neal bernard clifford calvin drew "
  + "frank franklin austin lloyd miles barry graham elliott gilbert harvey cooper nelson spencer fay grace rose joy").split(" "));
// IMPORT-6: a middle initial, a suffix (Jr., III) or a title (Dr.) is one
// person's ("Thomas, Anthony C" is Anthony C Thomas), never a sign of two.
const ONE_PERSON_WORD = w => /^[A-Za-z]\.?$/.test(w) || PERSON_SUFFIX.has(w.toLowerCase().replace(/[.,]/g, "")) || TITLE_RE.test(w);
function commaCouple(before, after) {
  const b = s(before).split(/\s+/).filter(Boolean), a = s(after).split(/\s+/).filter(Boolean);
  if (b.length !== 1 || a.length < 2 || a.length > 3) return null;
  if (ONE_PERSON_WORD(b[0]) || ONE_PERSON_WORD(a[a.length - 1]) || ONE_PERSON_WORD(a[0])) return null;
  if (a.length === 3 && !/^[A-Za-z]\.?$/.test(a[1])) return null;
  if (!isGivenName(b[0]) || isGivenName(a[a.length - 1])) return null;
  if (!isGivenName(a[0]) && (a.length !== 2 || SURNAME_LIKE.has(b[0].toLowerCase()) || TITLE_RE.test(a[0])
      || !/^[A-Z][a-z'’-]{2,}$/.test(a[0]) || !/^[A-Z]/.test(a[1]))) return null;
  return { first: `${b[0]} & ${a.slice(0, -1).join(" ")}`, last: a[a.length - 1] };
}
// The same couple on a record already here, for Data health's review: written
// as typed ("Alex, Brad Hollins"), or as the old reading left it ("Brad Hollins
// Alex", only on a record an import made). Never applied without her click.
// IMPORT-6 (1 Nov): with no comma and no joining word, three words are a couple
// only when the first and last are both given names, neither is a common
// surname, AND the record itself says two people (a household, or two emails).
// "Anthony C Thomas" and "Erin Swanson Russell" are one person each.
export function commaCoupleFix(name, { imported = false, together = false } = {}) {
  const n = s(name);
  let c = null;
  const m = n.match(/^([^,]+),\s*(.+)$/);
  if (m) c = commaCouple(m[1], m[2]);
  else if (imported && together) {
    const w = n.split(/\s+/);
    if (w.length === 3 && isGivenName(w[0]) && !isGivenName(w[1]) && isGivenName(w[2]) && !SURNAME_LIKE.has(w[2].toLowerCase()) && !isOrgName(n)) c = commaCouple(w[2], `${w[0]} ${w[1]}`);
  }
  // FIX-59: "Randy or Jessamy Barlow", "Conrad and Celia Hartwell" (or
  // "Or", as the older reading left it): the joining word makes two people,
  // the way the import's reader reads it. "&" is how Steward itself writes a
  // joint name, so a record named with "&" is left as she has it.
  const j = !c && n.match(/^([A-Za-z'’-]+)\s+(and|or)\s+([A-Za-z'’-]+)\s+([A-Za-z'’-]+)$/i);
  if (j && (isGivenName(j[1]) || isGivenName(j[3])) && !isOrgName(n)) c = { first: `${j[1]} & ${j[3]}`, last: j[4] };
  if (!c) return null;
  const r = readName({ first: c.first, last: c.last });
  return r.kind === "household" && r.people.length === 2 ? { before: n, household: r.household, people: r.people.map(p => p.name) } : null;
}

// ── 3. names ──────────────────────────────────────────────────────────────
// "Suzanna & Walt" + "Arnold" → two people, one household. "Arnold, Suzanna
// & Walt", "Mr. and Mrs. Walt Arnold", "Walt and Suzanna Arnold" too. An
// organisation's name stays whole.
const JOINT_RE = /\s*(?:&|\band\b|\bor\b|\+)\s*/i;   // FIX-59: "Rafe or Joan Ashgrove" is a couple too
function titleCase(w) { return w && (w === w.toUpperCase() || w === w.toLowerCase()) ? w.replace(/[A-Za-zÀ-ÿ][^\s-]*/g, x => x[0].toUpperCase() + x.slice(1).toLowerCase()) : w; }
function cleanPart(x) { return titleCase(s(x).replace(/^[,.\s]+|[,.\s]+$/g, "")); }

export function readName({ first, last, full, lastFirst, org }) {
  first = s(first); last = s(last); full = s(full || lastFirst); org = s(org);
  if (org && !first && !last && !full) return { kind: "organization", name: org, people: [] };
  if (!first && !last && full) {
    if (/^anonymous at \S/i.test(full)) return { kind: "anonymous", name: full, people: [] };   // FIX-112: a hidden name, by its company
    if (isOrgName(full) || resolveDonorIdentity({ name: full }).kind === "organisation") return { kind: "organization", name: full, people: [] };
    if (/^anonymous$/i.test(full)) return { kind: "anonymous", name: "Anonymous", people: [] };
    const comma = full.match(/^([^,]+),\s*(.+)$/);
    // a company's ending after the comma is an organisation; a person's suffix,
    // or anything else that is not a first name, keeps the name as written
    if (comma && nameTokens(comma[2]).length && nameTokens(comma[2]).every(w => ORG_SUFFIX.has(w))) return { kind: "organization", name: full, people: [] };
    if (comma && !commaIsLastFirst(comma[1].trim(), comma[2].trim())) return { kind: "person", name: full, people: [{ name: full }] };
    const couple = comma && commaCouple(comma[1], comma[2]);
    if (couple) return readName({ first: couple.first, last: couple.last });
    // "S & S Westford", "R & R Hardware": initials joined are a business's name, never two people of one initial
    if (!comma && /^([A-Za-z]\.?\s*(&|and|\+)\s*)+[A-Za-z]\.?\s+\S/.test(full)) return { kind: "organization", name: full, people: [] };
    if (comma) { last = comma[1]; first = comma[2]; }
    else {
      // "Mr. and Mrs. Walt Arnold" / "Walt and Suzanna Arnold" / "Walt Arnold"
      const words = full.split(/\s+/);
      const lastWord = words[words.length - 1];
      const rest = words.slice(0, -1).join(" ");
      if (/^(the )?[A-Za-z'’-]+ family$/i.test(full)) return { kind: "person", name: titleCase(full), people: [{ name: titleCase(full) }] };
      if (JOINT_RE.test(rest)) {
        if (/family$/i.test(full)) return { kind: "person", name: titleCase(full), people: [{ name: titleCase(full) }] };
        first = rest; last = lastWord;
      } else return { kind: "person", name: titleCase(full), people: [{ name: titleCase(full.replace(/^(mr|mrs|ms|dr|rev)\.?\s+/i, "")) }] };
    }
  }
  // HARDEN-1: a Last Name of two or more words with no First Name is a
  // business or a farm ("Linhurst Bradmore Farm"), its words exactly as
  // written. One word alone ("Foxland") is a family's surname: a person.
  if (!first && last) {
    if (isOrgName(last) || s(last).split(/\s+/).length >= 2) return { kind: "organization", name: s(last), people: [] };
    return { kind: "person", name: cleanPart(last), people: [{ name: cleanPart(last) }] };
  }
  if (first && !last) return { kind: "person", name: cleanPart(first), people: [{ name: cleanPart(first) }] };
  const L = cleanPart(last);
  // IMPORT-5: "Alex, Brad" in a First Name column is two first names, a couple
  const firstComma = first.match(/^([^,\s]+),\s*([^,\s]+)$/);
  if (firstComma && isGivenName(firstComma[1]) && isGivenName(firstComma[2])) first = `${firstComma[1]} & ${firstComma[2]}`;
  const parts = first.split(JOINT_RE).map(cleanPart).filter(Boolean);
  if (parts.length >= 2) {
    // titles only ("Mr. and Mrs. Walt") → one named person and a spouse by title
    const named = [], titled = [], attached = [];
    for (const p of parts) {
      const all = p.split(/\s+/);
      const ws = all.filter(w => !TITLE_RE.test(w));
      if (ws.length) { named.push(ws.join(" ")); attached.push(...all.filter(w => TITLE_RE.test(w))); } else titled.push(p);
    }
    const household = `${parts.join(" & ")} ${L}`;
    if (named.length >= 2) return { kind: "household", name: household, household, people: named.map(n => ({ name: `${n} ${L}` })) };
    if (named.length === 1) {
      const t0 = (attached[0] || titled[0] || "").replace(/\.$/, "");
      return { kind: "household", name: household, household, people: [{ name: `${named[0]} ${L}`, spouse: t0 ? `${titleCase(t0)}. ${L}` : null }] };
    }
  }
  const one = parts[0] || cleanPart(first);
  const clean = one.split(/\s+/).filter(w => !TITLE_RE.test(w)).join(" ") || one;
  return { kind: "person", name: `${clean} ${L}`, people: [{ name: `${clean} ${L}` }] };
}
