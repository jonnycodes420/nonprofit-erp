// shared/importTypeWords.js · IMPORT-14 item 4. A PLAIN FILE'S PLEDGES AND SOFT CREDITS ARE REAL.
//
// Round 2: "the Type column was mapped to Transaction type, and the Pledge row
// still imported as a cash gift. Pete has no pledge, no Pledges tab, and no $400
// balance after his $200 payment." Pledge meaning came only from a recognised
// export (Salesforce's Stage) or a Method of "Pledge"; a generic Type, Gift type
// or Kind column only labelled the row. And: "the soft credit is not a soft
// credit: it is custom-field text on Sam, Sue was never created as a person."
// A soft-credit name nobody else in the file was became a note on the gift.
//
// Pure, so the reader (shared/sheetRead.js) and its tests share one rule:
//   · typeSaysPledge(type): a Type whose words say pledge, commitment or promise
//     (and not a payment on one) is a pledge, written through the one pledge path;
//   · typeSaysPayment(type): "Payment", "Pledge payment", "Installment" is money
//     that pays the person's pledge in this file when no link names one;
//   · linkTypePayments: those payments onto the pledge (the earliest one of the
//     same person dated on or before the payment, else their only one);
//   · softCreditPeople: a soft-credit name no person in the file carries is a
//     person of its own (matched against the org like any other, or created),
//     so the credit is a real gift_soft_credits row, never money and never text.
"use strict";
import { kindWords, saysSoftCredit } from "./importRowKind.js";

// SAFE-2 item 5: plurals too ("Pledges", "Commitments"), the way a workbook names its sheet of them.
const PLEDGE_RE = /\b(pledges?|pledged|commitments?|committed|promises?|promised)\b/i;
const PAYMENT_RE = /\b(payments?|pmts?|pymts?|paid|installments?|instalments?)\b/i;   // eKYROS writes "Pledge Pmt"

// TYPES-1: read through the one word rule, so "pledge_payment" is a payment and "Pledge-Commitment" a pledge
// (a \b does not split on "_"), and a soft credit is never a pledge or a payment (shared/importRowKind.js)
export const typeSaysPledge = t => !!t && !saysSoftCredit(t) && PLEDGE_RE.test(kindWords(t)) && !PAYMENT_RE.test(kindWords(t));
export const typeSaysPayment = t => !!t && !saysSoftCredit(t) && PAYMENT_RE.test(kindWords(t));

// gifts with typePayment and no pledgeOf get the person's pledge in this file.
export function linkTypePayments(gifts, pledges) {
  const byPerson = new Map();
  for (const p of pledges) { const a = byPerson.get(p.personKey) || []; a.push(p); byPerson.set(p.personKey, a); }
  for (const a of byPerson.values()) a.sort((x, y) => String(x.date || "").localeCompare(String(y.date || "")) || x.line - y.line);
  let linked = 0;
  for (const g of gifts) {
    if (!g.typePayment || g.pledgeOf) continue;
    const mine = byPerson.get(g.personKey) || [];
    const p = mine.filter(x => !x.date || !g.date || x.date <= g.date).find(x => (x.openCents || 0) > 0) || (mine.length === 1 ? mine[0] : null);
    if (!p) continue;
    g.pledgeOf = p.rowId;
    p.paidCents = (p.paidCents || 0) + g.cents;
    p.openCents = Math.max(0, (p.pledgeCents || 0) - p.paidCents);
    p.why = `${p.why}; ${g.who} paid ${dollars(g.cents)} on row ${g.line}, ${dollars(p.openCents)} still open`;
    linked++;
  }
  return linked;
}
const dollars = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// A soft-credit ref that reads as a person's name (letters, not an ID).
const nk = v => String(v || "").toLowerCase().replace(/[^a-z0-9& ]+/g, " ").replace(/\s+/g, " ").trim();
const readsAsName = r => /[a-z]/i.test(r) && !/^[a-z]{0,3}[-_ ]?\d+$/i.test(String(r).trim()) && !/@/.test(r);

// columnCredits: [{ giftRowId, sheet, line, refs }]; people: the reader's Map.
// makePerson(name, credit) returns a person object for the Map. Returns the people added.
// FIX-66 item 3: a credit with the person's email (a Soft Credit Email column) is that person: someone in the file with
// the email takes it, else the made person carries the email, so Steward matches the one it already has by email
// (never a new $0 contact for a name spelled another way), and the email is never a custom field on the giver.
export function softCreditPeople(columnCredits, people, makePerson, whoAt = null) {
  const known = new Set(), ids = new Set(), emails = new Set(), nameEmail = new Map(), nameKey = new Map();
  for (const p of people.values()) {
    if (p.name) { known.add(nk(p.name)); nameKey.set(nk(p.name), p.key); nameEmail.set(nk(p.name), p.email ? String(p.email).toLowerCase() : null); }
    for (const q of p.people || []) if (q && q.name) known.add(nk(q.name));
    for (const id of [p.externalId, ...(p.ids || []), ...(p.otherIds || [])].filter(Boolean)) { known.add(String(id).toLowerCase()); ids.add(String(id).toLowerCase()); }
    if (p.email) emails.add(String(p.email).toLowerCase());
  }
  const added = [];
  for (const c of columnCredits) for (const [i, ref] of c.refs.entries()) {
    let other = false;
    const k = nk(ref), em = String((c.emails || [])[i] || "").toLowerCase();
    if (em && emails.has(em)) {
      // FIX-152: `whoAt(email, name)` is the person there with that name. settleSoftCredits reads c.keys before the email
      const who = whoAt && k && readsAsName(ref) && !ids.has(String(ref).toLowerCase()) ? whoAt(em, String(ref).trim(), c) : undefined;
      if (who !== null) { if (who) (c.keys = c.keys || {})[i] = who; continue; }
      other = true;
    }
    // a name in the file with no other email is that person (the settle step reads the name)
    const sameName = known.has(k) || known.has(String(ref).toLowerCase());
    if (!k || (sameName && !(em && nameEmail.get(k))) || !readsAsName(ref)) { if (other && nameKey.has(k)) (c.keys = c.keys || {})[i] = nameKey.get(k); continue; }
    known.add(k);
    if (em) emails.add(em);
    const p = makePerson(String(ref).trim(), c, em || null);
    people.set(p.key, p); if (em) (c.keys = c.keys || {})[i] = p.key;
    added.push(p);
  }
  return added;
}
