// shared/doNotWords.js · FIX-153. WHAT A FILE'S "DO NOT" MEANS, IN ONE PLACE.
//
// Before it: "Do Not Solicit: Yes" was stored as Do not contact, "Do Not Contact: DNC" marked nobody and nothing was said, and the
// second do-not column of a file was kept as a custom field. One kind of no is never stored as another:
//   · DO_NOT_HEADERS: the headers of each mark. The everyday screen (sheetRead/words.js, columns.js) and the workbook screen
//     (customFieldShape.js classifyExclusionHeader, importShape/workbookFields.js) both read this list.
//   · RESTRICTION_CODES: the words a cell uses. "DNC", "Do not contact" and "No mail please" are marks, whatever column they are in.
//   · readDoNot: one cell of a do-not column: the marks it sets, or that nobody could read it (she is shown the row).
// It imports nothing, so either screen can read it.

export const DO_NOT_HEADERS = {
  doNotEmail: ["do not email", "no email", "dne", "do not e-mail", "donotemail", "no e-mail", "no emails", "do not email?", "email: do not", "no email please", "don't email", "don't e-mail"],
  doNotMail: ["do not mail", "no mail", "dnm", "no mailing", "no mailings", "nomail", "donotmail", "do not mail?", "no postal mail", "no physical mail", "don't mail"],
  doNotCall: ["do not call", "no calls", "no phone calls", "donotcall", "do not phone", "do not call?", "no phone", "don't call"],
  doNotContact: ["do not contact", "dnc", "no contact", "donotcontact", "npsp do not contact c", "do not contact?", "don't contact", "no further contact"],
  // Do not solicit is "do not ask for money". They still get the news and a thank-you, so it is never do not contact.
  doNotSolicit: ["do not solicit", "do not solicit?", "donotsolicit", "npsp do not solicit c", "don't solicit", "no solicitation", "no solicitations", "no solicit", "nosolicit", "dns", "no appeals", "do not ask"],
};
const straight = v => String(v == null ? "" : v).replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u00a0\s]+/g, " ").trim();
// "npsp__Do_Not_Solicit__c", "Do-Not-Solicit?" and "D.N.S." are each their plain words
// and so are "Do Not Contact:", "Do Not Contact (Y/N)", "Do Not Contact Flag", "Do_Not_Contact__c" and "Is Do Not Contact".
// "Do Not Contact Reason" and "Do Not Contact Date" are something else, and stay kept fields.
const plainHeader = h => straight(h).toLowerCase().replace(/[.?!*:;]/g, "").replace(/[\s_-]+/g, " ").trim().replace(/^npsp /, "").replace(/ c$/, "")
  .replace(/\s*[([]?\s*(?:y|yes|t|true|1)\s*(?:\/|or|,)\s*(?:n|no|f|false|0)\s*[)\]]?$/, "").replace(/ (?:flag|indicator|checkbox|check ?box)$/, "").replace(/^is /, "").trim();
const MARK_OF = new Map(Object.entries(DO_NOT_HEADERS).flatMap(([k, list]) => list.map(h => [plainHeader(h), k])));
export const doNotHeader = h => MARK_OF.get(plainHeader(h)) || null;

// The words of a cell. Bloomerang's "Communication Restrictions" names each choice in its cells, and so does any do-not column.
const NOT = "\\b(?:do[\\s_-]*not|don'?t|no(?:\\s+more)?|not\\s+to\\s+be)[\\s_-]*";
export const RESTRICTION_CODES = [
  ["doNotCall", new RegExp(`${NOT}(?:phone[\\s_-]*)?call|\\b(?:do[\\s_-]*not|don'?t)[\\s_-]*phone`, "i")],
  ["doNotMail", new RegExp(`${NOT}(?:(?:postal|physical|direct)[\\s_-]*)?mail|\\bDNM\\b`, "i")],
  ["doNotEmail", new RegExp(`${NOT}e[\\s_-]?mail|\\bDNE\\b|^unsubscribed?$`, "i")],
  ["doNotContact", new RegExp(`${NOT}(?:further[\\s_-]*)?contact|\\bDNC\\b|^NC$`, "i")],
  ["doNotSolicit", new RegExp(`${NOT}(?:solicit(?!or)|ask|appeal)|\\bDNS\\b|^newsletters? only$`, "i")],
];
// "Do not mail and email", "Do not mail, call or email", "No calls & emails": each verb in the list is a no. A verb that is let in is
// not one: "Do not call, email only", "Do not mail, email is fine", "Do not mail but email" say the first and allow the second.
// After a comma the verb must stand alone; "Do not call, email her at work" is an instruction, not a list.
const VERB = "(?:contact|solicit|ask|e[\\s-]?mail|mail|phone\\s+calls?|call|phone|text|sms|fax|visit)";
const LET_IN = "(?!\\s*:?\\s*(?:only|ok|okay|fine|is|are|instead|preferred|works|first|yes|allowed))";
const AND = `\\s*(?:,\\s*)?(?:\\b(?:and|or|nor)\\b|[&/+])\\s*(?:by\\s+)?(?:(?:do not|don'?t|no)\\s+)?${VERB}\\w*\\b${LET_IN}`;
const COMMA = `\\s*[,;]\\s*(?:by\\s+)?${VERB}\\w*\\b(?=\\s*(?:$|[,;/&+.()!]|(?:and|or|nor)\\b))`;
const CHAIN = new RegExp(`\\b(do not|don'?t|no)(\\s+${VERB}\\w*\\b(?:${AND}|${COMMA})+)`, "gi");
const LISTED = new RegExp(`${VERB}\\w*`, "gi");
// "No contact info" and "no email on file" say what the old system was missing, never what she asked for
const MISSING = /\bno\s+(?:contact|e-?mail|mail|mailing|phone|call)s?\s+(?:info\w*|address\w*|on file|since|listed|yet|returned|known|number|provided|available|given|details?)\b/gi;
function plainCell(v) {
  return straight(v).replace(/&amp;/gi, "&").replace(/\bd\.\s?n\.\s?([csme])\b\.?/gi, "DN$1").replace(MISSING, " ")
    .replace(/\bcontact\s+(?:them\s+|me\s+|her\s+|him\s+)?(?:by|via)\s+(?=(?:e-?)?mail|phone|call)/gi, "")   // "do not contact by phone" is do not phone
    .replace(CHAIN, (_, not, verbs) => verbs.match(LISTED).map(x => `${not} ${/^phone/i.test(x) ? "call" : x}`).join(", "))
    .trim();
}
// "no longer do not contact", "not on the DNC list", "DNC removed": that mark is taken back, and the rest of the cell is still read
// ("DNS, not DNC" is do not solicit).
const CODE = "(?:do[\\s_-]*not[\\s_-]*\\w+|dn[csme]\\b)";
const TAKEN_BACK = new RegExp(`\\b(?:no longer|not|removed\\s+from|taken\\s+off|no(?=\\s+dn[csme]\\b))\\s+(?:on\\s+|an?\\s+)?(?:the\\s+|our\\s+)?${CODE}(?:\\s+list)?|\\b${CODE}\\s+(?:was\\s+|has been\\s+|is\\s+)?(?:removed|lifted|cancell?ed|expired|ended|cleared)\\b(?!\\s+from)`, "gi");
const codesIn = t => RESTRICTION_CODES.filter(([, re]) => re.test(t)).map(([k]) => k);
function wordsOf(v) {
  const taken = [], left = straight(v).replace(/\bd\.\s?n\.\s?([csme])\b\.?/gi, "DN$1").replace(TAKEN_BACK, m => { taken.push(m.replace(/^(?:no longer|not|no|removed\s+from|taken\s+off)\s+/i, "")); return " "; });
  return { named: codesIn(plainCell(left)), takenBack: taken.flatMap(codesIn) };
}
export const marksNamed = v => wordsOf(v).named;

const ASK_WORD = { doNotContact: "contact", doNotSolicit: "(?:solicit|ask)", doNotMail: "mail", doNotEmail: "e-?mail", doNotCall: "(?:call|phone)" };
const okTo = verb => `(?:ok(?:ay)?|fine)\\s+(?:to|for)\\s+(?:be\\s+)?${verb}\\w*`;
const NO_MARK_RE = new RegExp(`^(?:no|n|false|0|-+|\u2013|\u2014|n/?a|none|ok(?:ay)?|active|${okTo(VERB)})\\.?$`, "i");
const SAYS_NO_RE = /^(?:do[\s_-]*not[\s_-]*\w+|dn[csme])\s*[:=?-]+\s*(?:no|n|false|0)$/i;   // the header written again in the cell: "DNC: No"
// "Yes please", "Yes - per phone call", "T", "checked". A yes with a but in it is hers to read.
const YES_SAID = /^(?:(?:t|checked)$|yes\b(?!\s+to\b)(?!.*\b(?:but|except|unless|only|ok|okay|no|not)\b))/i;
// One cell of a do-not column. `yes`: it reads as a yes, an x or a date (each screen has its own reader for those).
// A yes sets the column's mark; a cell that names a "do not" sets the column's mark and the one it names; a plain no sets nothing.
export function readDoNot(mark, raw, yes) {
  const t = straight(raw);
  if (!t || NO_MARK_RE.test(t) || SAYS_NO_RE.test(t)) return { marks: [], unread: false };
  const { named, takenBack } = wordsOf(t);
  if (!(yes || YES_SAID.test(t)) && !named.length) return { marks: [], unread: true };
  const allowed = takenBack.includes(mark) || new RegExp(`\\b${okTo(ASK_WORD[mark])}`, "i").test(t);   // Do Not Mail: "OK to mail, do not call"
  return { marks: [...new Set([...(allowed ? [] : [mark]), ...named])], unread: false };
}

// The box under the questions: the cells nobody could read, with their rows. It has no buttons and never holds up the import.
export function unreadMarksOf(rows) {
  if (!rows.length) return null;
  const one = rows.length === 1, cols = [...new Set(rows.map(r => `"${r.header}"`))];
  const named = cols.length > 1 ? `${cols.slice(0, -1).join(", ")} and ${cols[cols.length - 1]}` : cols[0];
  return { count: rows.length, rows: rows.slice(0, 50),
    text: `${rows.length.toLocaleString("en-US")} ${one ? "cell" : "cells"} in ${named} ${one ? "isn't" : "aren't"} a yes or a no, so nobody is marked for ${one ? "it" : "them"}.`,
    hint: `If ${one ? "it means yes, change that cell" : "one of them means yes, change that cell"} to Yes in your file and choose the file again.` };
}
