// shared/workbookPeopleWords.js · FIX-194. WHAT THE WORKBOOK SCREEN SAYS ABOUT PEOPLE.
//
// The people only another sheet names, the emails with a "do not" and no name, and a second sheet of one kind. The screen prints
// these and its test reads them, so the words and what was saved are checked together. They load with the import screens only.
import { countLabel } from "./countWords.js";

const MARK = { doNotContact: "do not contact", doNotSolicit: "do not solicit", doNotMail: "do not mail", doNotEmail: "do not email" };
const money = cents => "$" + (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const list = a => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
const more = (all, shown) => (all.length > shown ? `and ${(all.length - shown).toLocaleString("en-US")} more` : null);
const SHOWN = 100, KIND = { donors: "Donors", pledges: "Pledges", recurring: "Recurring" };

// "Gifts", or "Gifts and Pledges"
export const onlyOn = added => list([...new Set(added.map(a => a.sheet))]);
const gave = (gifts, cents, pledges) => [gifts && `${countLabel(gifts, "gift")}, ${money(cents)}`, pledges && (pledges === 1 ? "a pledge" : countLabel(pledges, "pledge"))].filter(Boolean).join(", and ");

// sub: buildWorkbookSubmission's answer. here: how many of them the server found in Steward.
export function addedWords(sub, here = 0) {
  const added = (sub.people || {}).added || []; if (!added.length) return null;
  const one = added.length === 1, sum = k => added.reduce((n, a) => n + a[k], 0), sheets = new Set(added.map(a => a.sheet)).size;
  return {
    head: `${countLabel(added.length, "person", "people")} ${one ? "is" : "are"} on your ${onlyOn(added)} ${sheets > 1 ? "sheets" : "sheet"} but not on your ${sub.people.sheet} sheet. They come in too, with ${gave(sum("gifts"), sum("cents"), sum("pledges"))}.`
      + (!here ? "" : one ? " They are already in Steward." : ` ${here.toLocaleString("en-US")} of them ${here === 1 ? "is" : "are"} already in Steward.`),
    see: `See the ${countLabel(added.length, "person", "people")}`,
    rows: added.slice(0, SHOWN).map(a => `${a.name}${a.email && a.email !== a.name ? `, ${a.email}` : ""}: ${gave(a.gifts, a.cents, a.pledges)} (${a.sheet}${a.line && a.gifts ? `, row ${a.line}` : ""})`),
    more: more(added, SHOWN),
  };
}

// whose: what the server answered for each email, { names, client, kept }. Without it, nothing is said about who has one.
export function emailMarkWords(sub, whose) {
  const all = sub.emailMarks || []; if (!all.length) return null;
  const one = all.length === 1, kinds = list(Object.keys(MARK).filter(k => all.some(m => m.marks.includes(k))).map(k => MARK[k]));
  return {
    head: `${countLabel(all.length, "row")} on your ${sub.people.sheet} sheet ${one ? "has" : "have"} only an email and ${one ? "says" : "say"} ${kinds}.${all.some(m => m.came) ? "" : ` Nobody is added for ${one ? "it" : "them"}.`} Everybody with ${one ? "that email" : "one of those emails"} is marked.`,
    rows: all.slice(0, SHOWN).map(m => {
      const w = (whose || {})[m.email] || {}, names = [...new Set([...m.inFile, ...(w.names || [])])], at = `row ${m.line}: ${m.email}`;
      if (names.length) return `${at} (${list(names)}), ${list(m.marks.map(k => MARK[k]))}`;
      if (w.client) return `${at} is marked as a client, so Steward keeps nothing about them.`;
      return w.kept ? `${at} isn't anybody in Steward yet. Steward remembers it. If somebody with that email is added later, they start with the same mark.` : `${at}, ${list(m.marks.map(k => MARK[k]))}`;
    }),
    more: more(all, SHOWN),
  };
}

// The sheets Steward would leave out: one of people, one of pledges and one of monthly gifts is read.
export function secondSheets(roled) {
  return Object.keys(KIND).flatMap(role => { const [read, ...rest] = roled.filter(s => s.role === role);
    return rest.map(s => ({ sheet: s.name, read: read.name, text: `Steward reads one ${KIND[role]} sheet from a workbook, and it will read ${read.name}. To bring ${s.rowCount === 1 ? "this 1 row" : `these ${countLabel(s.rowCount, "row")}`} in, copy ${s.rowCount === 1 ? "it" : "them"} onto ${read.name} and choose the file again. To go on without ${s.rowCount === 1 ? "it" : "them"}, set this sheet to “Not data”.` })); });
}
export const secondWhy = second => `Choose what to do with ${list(second.map(s => s.sheet))} first.`;
