// shared/importShape/systems/benevity.js · Benevity's donations report, what a workplace giving company sends. FIX-112.
//
// One line of the report is one person's gift and what their company added. They are two gifts on two givers: the
// person's own, and the company's match on the company as an organization, as shared/giftCredit.js says ("the match is
// the employer's hard credit", and the employee has a soft credit for it: docs/decisions/house.md). So a line with a match is read as two rows that share
// the line, and the match takes the transaction ID with ":match" after it, so the same report again adds nothing.
// The column names are the two layouts Benevity documents (its older report and its newer glossary), not a customer's file.
import { FEES } from "./words.js";

const s = v => (v == null ? "" : String(v)).replace(/\s+/g, " ").trim();
const norm = h => s(h).toLowerCase().replace(/[_]+/g, " ").replace(/\s+/g, " ");
const COLS = {
  company: ["company", "company name"], date: ["donation date", "date of donation"], first: ["donor first name"], last: ["donor last name"], id: ["transaction id"],
  amount: ["total donation to be acknowledged", "total amount to be acknowledged", "donation amount", "original amount"], match: ["match amount", "matched amount"],
  email: ["donor email", "email"], source: ["source", "donation method"], reason: ["reason", "donation type"],
};
// what only the giver's row carries
const GIVERS = new Set(["donor first name", "donor last name", "email", "donor email", "address", "donor address", "city", "donor city", "state/province", "donor state / province", "original donor state / province",
  "donor state/province", "postal code", "donor zip / postal code", "donor zip/postal code", "country", "donor country", "comment", "donor comment", "donation frequency", "source", "donation method", "reason", "donation type"]);
const HIDDEN = /^(not shared( by (the )?donor)?|undisclosed|withheld|anonymous)$/i;
const NOTE = "Workplace giving", WHO = "Giver", ANON = "Anonymous gift";

export const SHAPES = [
  {
    key: "benevity", system: "Benevity", part: "workplace giving", adaptive: true,
    signals: ["transaction id", "donor first name", "donor last name"],
    test: hs => COLS.company.some(h => hs.has(h)) && COLS.date.some(h => hs.has(h)) && hs.has("transaction id") && COLS.amount.some(h => hs.has(h)) && COLS.match.some(h => hs.has(h))
      && (hs.has("donor first name") || hs.has("donor last name")),
    giftKey: id => `benevity:${id}`,
    fees: [["cause support fee", "merchant fee"]],
    columns: {
      ...Object.fromEntries(COLS.company.map(h => [h, "org"])), ...Object.fromEntries(COLS.date.map(h => [h, "date"])), ...Object.fromEntries(COLS.amount.map(h => [h, "amount"])),
      ...Object.fromEntries(COLS.match.map(h => [h, { role: "ignore", reason: "the company's match: its own gift, on the company" }])),
      "donor first name": "first", "donor last name": "last", "email": "email", "donor email": "email", "donor address": "address", "donor city": "city",
      "donor state / province": "state", "original donor state / province": "state", "donor state/province": "state", "donor zip / postal code": "zip", "donor zip/postal code": "zip", "donor country": "country",
      "transaction id": "giftId", "project": "giftNote", "project name": "giftNote", "activity": "giftNote", "corporate / peer campaign": "giftNote", "comment": "giftNote", "donor comment": "giftNote",
      "donation frequency": "giftNote", "source": "giftNote", "donation method": "giftNote", "reason": "giftNote", "donation type": "giftNote", "fee comment": { role: "ignore", reason: FEES },
      "cause support fee": { role: "ignore", reason: FEES }, "merchant fee": { role: "ignore", reason: FEES }, "disbursement check fee": { role: "ignore", reason: FEES }, "check fee": { role: "ignore", reason: FEES },
      "project remote id": { role: "ignore", reason: "the report's own number for the project" }, "project id": { role: "ignore", reason: "the report's own number for the project" },
      "disbursement id": { role: "ignore", reason: "the report's own number for the payment to you" },
      [norm(NOTE)]: "note", [norm(WHO)]: "name", [norm(ANON)]: "anonymous",
    },
    rows,
  },
];

// a line of the report's own is a label it is known to write, with nobody named and no transaction on it
const clear = x => (HIDDEN.test(x) ? "" : x);
function rows(t, { moneyOf, cents, isLabel }) {
  const hs = t.header.map(norm), at = k => { for (const h of COLS[k]) { const i = hs.indexOf(h); if (i >= 0) return i; } return -1; };
  const ix = Object.fromEntries(Object.keys(COLS).map(k => [k, at(k)])), w = t.header.length;
  // two columns can say one thing (an original amount and the donation's): the one read here is the only one read at all
  const unused = Object.fromEntries(Object.entries(COLS).flatMap(([k, l]) => hs.map((h, i) => [i, l.includes(h) && i !== ix[k] ? `the report also has "${t.header[ix[k]]}", which is the one read` : null])).filter(([, why]) => why));
  const header = [...t.header, NOTE, WHO, ANON], used = [...t.used, true, true, true];
  const givers = hs.map((h, i) => (GIVERS.has(h) ? i : -1)).filter(i => i >= 0);
  const money = v => cents(moneyOf(v) || 0);
  let stated = null, otherFees = 0;
  const body = [];
  for (const b of t.body) {
    if (b.blank || b.repeatHeader) { body.push(b); continue; }
    const v = k => (ix[k] < 0 ? "" : s(b.cells[ix[k]])), raw = i => (b.raw ? b.raw[i] : b.cells[i]);
    const company = v("company"), hidden = [v("first"), v("last")].some(x => HIDDEN.test(x)), first = clear(v("first")), last = clear(v("last")), who = [first, last].filter(Boolean).join(" ");
    const gave = money(raw(ix.amount)), matched = money(raw(ix.match)), label = s(b.cells[0]), few = b.cells.filter(x => s(x)).length <= 3;
    // the report's own lines: its totals and fees, and a note with no money on it
    if (!v("id") && !v("first") && !v("last") && (isLabel(label) && (few || !v("date")) || !v("date") && !gave && !matched)) {
      const says = money(b.cells.slice(1).find(x => s(x)));
      if (/^total donations?\b/i.test(label)) stated = says;
      else if (/^totals?$/i.test(label) && stated == null) stated = money(raw(ix.amount)) + money(raw(ix.match));
      else if (/^check fee$/i.test(label)) otherFees += Math.abs(says);
      body.push({ ...b, report: true });
      continue;
    }
    const piece = (set, extra) => {
      const cells = [...b.cells], r = b.raw ? [...b.raw] : [...b.cells];
      for (let i = cells.length; i < w; i++) { cells[i] = ""; r[i] = r[i] ?? ""; }
      for (const [i, x] of [...set, ...extra.map((x, n) => [w + n, x])]) if (Number(i) >= 0) { cells[i] = s(x); r[i] = x; }
      return { line: b.line, cells, raw: r };
    };
    const own = !who && /corporate|company/i.test(v("reason"));   // the company's own gift, with nobody behind it
    const pieces = [];
    if (gave || !matched) {
      const hide = givers.filter(i => HIDDEN.test(s(b.cells[i]))).map(i => [i, ""]);
      pieces.push(own ? piece([...givers.map(i => [i, ""])], [`A gift from ${company}, sent by its workplace giving company`, "", ""])
        : piece(hide, [company ? `Given at work, through ${company}` : "", who ? "" : `Anonymous at ${company.replace(/[()]/g, "") || "a company"}`, who ? "" : "yes"]));
    }
    if (matched) {
      const why = /volunteer/i.test(v("source")) && !gave ? `The company's gift for ${who || "an employee"}'s volunteer time`
        : `Company match of ${who ? `${who}'s` : "an employee's"} gift${v("id") ? ` (${v("id")})` : ""}`;
      pieces.push(piece([...givers.map(i => [i, ""]), [ix.amount, raw(ix.match)], [ix.id, v("id") ? `${v("id")}:match` : ""]], [why, "", ""]));
    }
    // a line the report gives no transaction and no day waits for her, with its money
    const hold = !v("id") && !v("date") ? "no transaction ID and no date on this line of the report" : null;
    if (hold) for (const p of pieces) Object.assign(p, { hold, who: gave ? who || company : company });
    if (matched && !company) pieces[pieces.length - 1].hold = "a company match with no company named, so there is nobody to put it on";
    if (matched && who && !hidden) pieces[pieces.length - 1].credit = { name: who, email: clear(v("email")) };   // the employee's soft credit
    if (matched) pieces[pieces.length - 1].match = true;   // the money an expected match on the company was waiting for (server/imports/giftExtrasWrite.js)
    if (pieces[1]) pieces[1].part = "match";
    body.push(...pieces);
  }
  return { ...t, header, used, body, stated, otherFees, unused };
}
