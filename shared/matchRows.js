// shared/matchRows.js · FIX-268. "MATCHING GIFT" ON A PERSON'S OWN ROW IS ASKED, NEVER GUESSED.
//
// Systems disagree. DonorSnap, eTapestry, Raiser's Edge, Salesforce and Bloomerang put a match on the company that paid it;
// Little Green Light puts a "Matching" row on the employee, as credit for the company's check. A row on a company is the
// company's money. A row on a person can be either, and counting a credit counts the company's check twice. One question for
// the file, its rows listed, and the import waits for it. Pure.
"use strict";
import { kindOfWords, saysSoftCredit } from "./importRowKind.js";

// A column that says what KIND of row this is, when the reader kept it as a note ("Donation Type", "Type of Gift", "Record
// Type", "Status", "Category"). Never an Appeal, an Approach, a Campaign, a Fund or a note: eTapestry and Bloomerang write
// "Matching Gift" there on the employee's OWN gift, which is real money.
const KIND_HDR_RE = /\b(type|kind|subtype|status|category|credit)\b/i;
// Nor a column about the person ("Donor Type"), or about the match of the gift on the row ("Matching Gift Status": Pending).
const NOT_KIND_HDR_RE = /\b(appeal|approach|campaign|fund|note|notes|comment|comments|reason|card|event|donor|constituent|contact|member|membership|match|matched|matching|mg)\b/i;
const kept = new WeakMap();
export function kindCells(t) {
  if (!kept.has(t)) kept.set(t, (t.cols || []).filter(c => (c.role === "giftNote" || c.role === "category") && KIND_HDR_RE.test(c.header || "") && !NOT_KIND_HDR_RE.test(c.header || "")));
  return kept.get(t);
}

// "SC" and "Soft" alone are short for a credit only under a heading that says credit.
export const creditCell = (c, v) => saysSoftCredit(v) && (/credit/i.test(c.header || "") || !/^\s*(sc|soft)\s*$/i.test(String(v)));

const usd = c => "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = d => (d ? `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}, ${d.slice(0, 4)}` : "no date");

export function matchRowsOf(answers = {}) {
  const rows = [], a = answers.matchRows;
  return {
    // { wait } | "credit" | { aside } | null (read it as before)
    read({ words, raw, onOrg, row }) {
      const i = words.findIndex(w => kindOfWords(w, { onOrg }).matching);
      if (i < 0) return null;
      const k = kindOfWords(words[i], { onOrg }).kind, said = raw[i] || words[i];
      if (k === "match_unpaid") return { aside: `marked "${said}" in your file, a match the company hasn't paid` };
      if (k !== "gift" || onOrg) return null;
      rows.push({ ...row, words: said });
      if (a === "credit") return "credit";
      if (a === "money") return null;
      if (a === "out") return { aside: `marked "${said}" on a person's row, left out as you chose` };
      return { wait: `marked "${said}" on a person's row: it waits for your answer` };
    },
    question(gifts) {
      if (!rows.length) return null;
      let cents = 0; for (const r of rows) cents += r.cents;
      const one = rows.length === 1, sum = usd(cents);
      const said = [...new Set(rows.map(r => r.words))].slice(0, 3).map(w => `"${w}"`).join(", ");
      const at = new Set(rows.map(r => `${r.sheet}:${r.line}`));
      const twin = rows.map(r => ({ r, g: gifts.find(g => g.kind === "gift" && g.cents === r.cents && g.date === r.date && g.who !== r.who && !at.has(`${g.sheet}:${g.line}`)) })).filter(x => x.g);
      const seen = twin.length ? (twin.length === 1 && one ? `The file also has ${usd(twin[0].g.cents)} from ${twin[0].g.who} on ${day(twin[0].g.date)}, so counting both could count the same money twice. ` : `${twin.length === rows.length ? "Each has" : twin.length === 1 ? "1 of them has" : `${twin.length} of them have`} a gift of the same amount on the same day from somebody else in the file, so counting both could count the same money twice. `) : "";
      return { id: "matchRows", kind: "matchRows", ...(a ? { optional: true } : {}), count: rows.length, cents,
        rows: rows.slice(0, 50).map(r => ({ ...r, note: r.words, day: day(r.date) })),
        text: one ? `${rows[0].who}'s row says ${said}, ${sum}. Is it money you received, or credit for what the company paid?`
          : `${rows.length.toLocaleString("en-US")} rows say ${said} on a person, ${sum} in all. Are they money you received, or credit for what the companies paid?`,
        hint: `${seen}Credit thanks the person and is never counted as money.`,
        options: [{ key: "credit", label: one ? "Credit, the company paid it" : "Credit, the companies paid" }, { key: "money", label: "Money we received" }, { key: "out", label: one ? "Leave it out" : "Leave them out" }] };
    },
  };
}
