// server/atlas/erasedAsk.js · ATLAS-27 item 3, ATLAS-28 item 1. THE ERASED LINE, WORD FOR WORD.
//
// FIX-66 took erased people's gifts out of every total, and this file went on saying the accounting from before it: "in
// Finance's All gifts and not in the Donors tab's total", with the $233 taken off a total that no longer held it. Jarvis
// (18 to 19 Dec) read $4,991,444.36 here while Finance and Donors both printed $4,991,677.36. Nothing is worked out here any
// more: the total, the count of people and the sentence are shared/numbers/allGifts.js (allGifts, erasedLine), the function
// those two pages print. It never names an erased person; the figure opens the gifts, each with no name (giftPerson.js).
//
// A period she names ("in December, and how much of it was erased?") gives that period's total and the erased gifts dated in
// it, said as dated in it, and the printed all-time line after it: 13 people in a year is not the 14 on the line.
//
// ERASE-3 item 5: "How many people have we erased?" is Privacy's line, and "Show me the erasure for ER-2026-0003" is that
// record, both from server/erasure/records.js (Core's one home of them; Atlas keeps no SQL of its own).
"use strict";
const AG = require("../../shared/numbers/allGifts");
const C = require("../../shared/numbers/compute");

const ERASED = /\berased\b|\berasures?\b|\bforgotten (?:people|donors)\b/i;
const QUESTION = /\?|^\s*(?:what|which|why|how|is|are|does|do|explain|tell me|where)\b/i;
const RECORD_NO = /\bER-(\d{4})-(\d{1,6})\b/i;
const HOW_MANY = /\bhow many\b[^?]*\b(?:erased|erasures?)\b|\b(?:number|count) of (?:people )?(?:erased|erasures?)\b/i;
const MONEY_WORDS = /\$|\bhow much\b|\bmoney\b|\bdollars?\b|\bgifts?\b|\braised\b|\btotals?\b/i;
function read(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t || t.length > 300) return null;
  const no = t.match(RECORD_NO);
  if (no) return { kind: "erased_ask", sub: "record", number: `ER-${no[1]}-${no[2].padStart(4, "0")}`, words: t };
  if (!ERASED.test(t) || !QUESTION.test(t)) return null;
  if (HOW_MANY.test(t) && !MONEY_WORDS.test(t) && !/^\s*(?:please\s+)?erase\b/i.test(t)) return { kind: "erased_ask", sub: "count", words: t };
  // "Erase Jane Doe" is a request, never this question.
  if (/^\s*(?:please\s+)?erase\b/i.test(t)) return null;
  const period = require("./monthTotal").periodIn(t);
  return { kind: "erased_ask", words: t, ...(period ? { period } : {}) };
}

const ERASED_SOURCE = { key: "gifts-erased", params: {} }, ALL_SOURCE = { key: "gifts-all", params: {} };
const n = (k, one, many) => `${Number(k).toLocaleString("en-US")} ${k === 1 ? one : many}`;

const PRIVACY = { tab: "settings", section: "privacy" };
async function records(st, { query, orgId }) {
  const R = require("../erasure/records");
  if (st.sub === "record") {
    const rec = await R.one(query, orgId, st.number);
    if (!rec) return { line: `There is no erasure record ${st.number} in this organization. Settings, Privacy lists every one.`, link: PRIVACY, answer: { type: "erasure", found: false, number: st.number } };
    const by = [rec.erasedBy, rec.erasedByRole].filter(Boolean).join(", ");
    return { line: `${rec.number}, ${rec.dayWords}: erased by ${by}. Asked by: ${rec.askedWords}. ${rec.kept} ${rec.removed}${rec.takenOut ? " " + rec.takenOut : ""}${rec.afterTheFact ? ` ${rec.afterTheFactWords}.` : ""} Its certificate is in Settings, Privacy.`,
      link: PRIVACY, answer: { type: "erasure", found: true, number: rec.number, gifts: rec.gifts, cents: rec.cents, parts: [{ label: "Gifts kept as anonymous", cents: rec.cents, count: rec.gifts }] } };
  }
  const l = await R.line(query, orgId);
  const rest = !l.people ? "" : l.unrecorded ? ` Settings, Privacy lists ${l.records} of them by record; ${l.unrecorded} ${l.unrecorded === 1 ? "was" : "were"} erased before records were kept.` : " Settings, Privacy lists each one by its record number.";
  return { line: `${l.sentence}${rest}`, link: PRIVACY, answer: { type: "figure", topic: "erased_people", people: l.people, records: l.records, cents: l.cents,
    parts: l.cents ? [{ label: "Gifts of erased people", cents: l.cents, count: l.gifts, source: ERASED_SOURCE }] : [] } };
}

async function run(st, deps) {
  if (st.sub === "record" || st.sub === "count") return records(st, deps);
  const { query, orgId } = deps;
  const all = await AG.allGifts(query, orgId), e = all.erased, printed = AG.erasedLine(all, "finance");
  const total = `Your lifetime total is ${C.usd(all.cents)} in ${n(all.n, "gift", "gifts")}, the same on Finance, Reports' All time and the Donors tab`;
  const parts = [{ label: "Gifts of erased people", cents: e.cents, count: e.gifts, source: ERASED_SOURCE }, { label: "Raised all time", cents: all.cents, source: ALL_SOURCE }];
  const answer = { type: "figure", topic: "erased", question: st.words, parts, erased: { people: e.people, gifts: e.gifts, cents: e.cents } };
  if (!printed) return { line: `None of it is erased money: no erased person has a gift on file. ${total}.`, answer: { ...answer, parts: parts.slice(1) } };
  let lead = "";
  if (st.period) {
    const { org, today } = await require("../core/orgRow").orgRow(query, orgId);
    const s = await require("./orgTotal").spanOf(st.period, { org, today });
    if (!s.cant) {
      const source = { key: "gifts", params: { from: s.from, to: s.to } };
      const [f, x] = await Promise.all([require("../figures").figureValue(orgId, source, {}), AG.erasedIn(query, orgId, { from: s.from, to: s.to })]);
      const cents = require("../../shared/numbers/amount").centsOf(String(f.value || 0));
      lead = `You raised ${C.usd(cents)} ${s.words}, none of it erased money. ${x.people ? `Of the erased gifts, ${C.usd(x.cents)} from ${n(x.people, "person", "people")} is dated in those days.` : "No erased person's gift is dated in those days."} All time: `;
      answer.parts = [{ label: `Raised ${s.words.replace(/\s*\([^)]*\)$/, "")}`, cents, source }, ...parts];
    }
  }
  return { line: `${lead}${printed.sentence} ${total}, and it doesn't include that ${C.usd(e.cents)}. The erased figure opens ${e.gifts === 1 ? "the gift" : `the ${n(e.gifts, "gift", "gifts")}`}, with no name on ${e.gifts === 1 ? "it" : "any"}.`, answer };
}

module.exports = { read, run };
