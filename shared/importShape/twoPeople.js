// shared/importShape/twoPeople.js · FIX-294. DO THE TITLES AND SUFFIXES TWO NAMES WERE WRITTEN WITH SAY TWO PEOPLE?
//
// The import's own reader (whoIsNamed in cells.js) says what a name was written with. This says what that means for two records:
//   "two"   Mr. and Mrs., Mr. and Ms., Sr. and Jr., II and III: two people, whatever else they share
//   "ask"   only one side says it ("Mrs. Ned Ash" and "Ned Ash", "Tom Pike Jr." and "Tom Pike"): a person looks. She may be
//           written by her husband's name. "Mr." on one side is not a doubt: a file that adds it to a name is common
//   null    nothing here says two people
// Read by the server only (server/dataHealth/writtenApart.js), so it stays out of importShape.js and out of the client.
import { whoIsNamed } from "./cells.js";

// Data health sets a title or suffix aside wherever it stands in a name, so here it is heard wherever it stands: "Reed, Sam (Mrs.)",
// "Pat Orr Jr., MD". A suffix needs two words before it: "Sr. Mary Agnes" is a Sister, and "Mary Senior" has a surname.
const GEN_COL = /^(jr|sr|junior|senior|ii|iii|iv|v|2nd|3rd|4th|5th)\.?$/i;
const GEN_IN = /^\S+\s+\S.*?[\s,(]+(?:(jr|sr|junior|senior|ii|iii|iv|2nd|3rd|4th|5th)\b|(v)\.?$)/i;
const GEN = { junior: "jr", senior: "sr", "2nd": "ii", "3rd": "iii", "4th": "iv", "5th": "v" };
const TITLES_IN = /(?:^|[\s,(/&])(mr|mrs|ms|miss)(?=[\s.,)/&]|$)/gi;
const lower = s => String(s || "").trim().toLowerCase();

// { he, she, mrs, generation } of one name: { name, salutation, middleName, suffix }
function reads(p) {
  const w = whoIsNamed(p), name = String(p.name || "").trim(), titles = new Set(w.titles);
  if (!w.key.household && !["mr", "mrs", "ms", "miss"].some(t => titles.has(t))) {
    const said = new Set([...name.matchAll(TITLES_IN)].map(m => lower(m[1])));
    if (!(said.has("mr") && said.size > 1)) for (const t of said) titles.add(t);   // both in one name is a couple's record
  }
  const gen = w.generation || lower((String(p.suffix || "").trim().match(GEN_COL) || [])[1] || (name.match(GEN_IN) || []).slice(1).find(Boolean));
  return { he: titles.has("mr"), she: ["mrs", "ms", "miss"].some(t => titles.has(t)), mrs: titles.has("mrs"), generation: GEN[gen] || gen };
}
// `others`: the names of records merged into this one. They say what this name doesn't, and never against it.
export function writtenAs(p, others = []) {
  const me = reads(p);
  for (const o of others.map(reads)) {
    if (!me.he && !me.she) { me.he = o.he; me.she = o.she; me.mrs = o.mrs; }
    if (!me.generation) me.generation = o.generation;
  }
  return me;
}
export function saysTwo(x, y) {
  if ((x.he && y.she) || (x.she && y.he)) return "two";
  if (x.generation && y.generation && x.generation !== y.generation) return "two";
  return (x.mrs && !y.she) || (y.mrs && !x.she) || x.generation !== y.generation ? "ask" : null;
}
export const namesSayTwo = (a, b) => saysTwo(writtenAs(a), writtenAs(b));
