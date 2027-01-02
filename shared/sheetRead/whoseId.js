// shared/sheetRead/whoseId.js · IMPORT-15. AN ID IN A FILE IS SOMEBODY'S ONLY WHEN THE ROW AGREES.
//
// The old system's ID is tried before the email and the name, so that a corrected address still finds its person (TRANS-1). It was
// the whole answer: "1001, Bo Moss, bo@..." went to Ann Lark because she has 1001, and two systems that both count from 1 share
// many numbers. Now the row's own name is asked, by the one rule for two names (./oneEmail.js).
//   "same"       the name fits somebody with that ID, or the row has no name and one person has the ID, or their email is the same too
//   "ask"        the names are close (another surname, a middle initial): theirs, unless the row is certainly somebody else here
//   "different"  the ID says nothing about this row
// Pure: no database.
import { whoAtEmail, namesNobody } from "./oneEmail.js";

const lc = v => String(v || "").trim().toLowerCase();
const text = x => lc(x && typeof x === "object" ? x.name : x);
const surname = x => { const t = text(x); return t.includes(",") ? t.split(",")[0].trim().split(/\s+/).at(-1) : t.split(/\s+/).at(-1); };

// holders: everybody with the ID, oldest first, [{ names: [own, ...merged, ...former], email, pastEmails, kin: [spouse, household] }]
// row: { name, email }, the name as text or { name, title, middle, suffix } -> { is, who }
export function whoseId(holders, row) {
  if (!holders.length) return { is: "different", who: null };
  const e = lc(row.email), same = e ? holders.find(h => lc(h.email) === e) : null;
  if (namesNobody(row.name)) { const who = same || (holders.length === 1 ? holders[0] : null); return { is: who ? "same" : "different", who }; }   // an ID two people have names neither
  const said = whoAtEmail(holders, row.name);
  if (said.is === "same") return said;
  if (same) return { is: "same", who: same };   // the ID and the email both say so
  if (said.is === "ask") {
    // Only the first name agrees, and the emails don't: John Moss's number on John Lark's row
    const h = said.who, apart = e && lc(h.email) && !(h.pastEmails || []).includes(e) && h.names.every(n => surname(n) !== surname(row.name));
    return apart ? { is: "different", who: null } : said;
  }
  const kin = holders.find(h => (h.kin || []).some(k => k && whoAtEmail([{ names: [k] }], row.name).is === "same"));
  return kin ? { is: "same", who: kin } : { is: "different", who: null };
}
