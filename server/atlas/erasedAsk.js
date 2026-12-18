// server/atlas/erasedAsk.js · ATLAS-27 item 3. ATLAS EXPLAINS THE ERASED LINE.
//
// Jarvis (17 to 18 Dec): "What is the $233 erased line, which gifts, is it in our totals?" got no answer. Finance's total and
// the Donors tab's differ by the gifts of people who were erased (FIX-63 item 6, shared/numbers/allGifts.js erased): their
// names are gone, their money stays. Atlas says it from that one read: how many gifts, how much, from how many people,
// that it is in Finance's all-gifts total and not in the Donors tab's, and why. It never names an erased person; the
// figure opens the gifts, each with no name (giftPerson.js).
"use strict";
const AG = require("../../shared/numbers/allGifts");
const C = require("../../shared/numbers/compute");

const ERASED = /\berased\b|\berasure\b|\bforgotten (?:people|donors)\b/i;
const QUESTION = /\?|^\s*(?:what|which|why|how|is|are|does|do|explain|tell me|where)\b/i;
function read(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t || t.length > 300 || !ERASED.test(t) || !QUESTION.test(t)) return null;
  // "Erase Jane Doe" is a request, never this question.
  if (/^\s*(?:please\s+)?erase\b/i.test(t)) return null;
  return { kind: "erased_ask", words: t };
}

async function run(st, { query, orgId }) {
  const all = await AG.allGifts(query, orgId);
  const e = all.erased;
  if (!e.cents && !e.gifts) return { line: "No erased person has a gift on file, so Finance's total and the Donors tab's total have no erased line between them. Includes every gift on file; nobody erased gave any of it." };
  const people = `${e.people.toLocaleString("en-US")} erased ${e.people === 1 ? "person" : "people"}`;
  const gifts = `${e.gifts.toLocaleString("en-US")} ${e.gifts === 1 ? "gift" : "gifts"}`;
  const donorsTab = all.cents - e.cents;
  const line = `The erased line is ${C.usd(e.cents)}: ${gifts} from ${people}. It is in Finance's All gifts on file (${C.usd(all.cents)}) and not in the Donors tab's total (${C.usd(donorsTab)}): ${C.usd(all.cents)} − ${C.usd(e.cents)}. `
    .replace(" − ", ` ${C.MINUS} `)
    + `Why: erasing a person removes their name and record, and keeps their gifts as money with no name, so the totals still match the bank to the cent. Finance counts gifts, so it keeps them; the Donors tab counts people, and they are no longer on it. The figure opens the gifts, none with a name. Includes ${people}'s gifts.`;
  return { line, answer: { type: "figure", question: st.words, parts: [
    { label: "Gifts of erased people", cents: e.cents, source: { key: "gifts-erased", params: {} } },
    { label: "Finance: All gifts on file", cents: all.cents, source: { key: "gifts-all", params: {} } },
    { label: "Donors tab: without them", cents: donorsTab }] } };
}

module.exports = { read, run };
