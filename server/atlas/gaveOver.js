// server/atlas/gaveOver.js · ATLAS-28 item 2. "HOW MANY DONORS GAVE MORE THAN $1,000 IN 2026?", COUNTED BY THE DONORS LIST.
//
// A threshold over a period went to the model, which picked the filters each time it was asked. Read in code now: the Donors
// list's own period filter (GET /donors/ids gaveOver, gaveFrom, gaveTo, asked as her), so who she may see is the list's
// rule, and each person once (sameName.js), as every Atlas list counts them. The answer says whether the amount itself
// counts (shared/numbers/threshold.js) and its dates. Two thresholds in one question ("more than $1,000, and how many gave
// $1,000 or more?") are two counts in one answer.
//
// A question is read only when every word of it is understood: the count, the thresholds and one period. Anything else in
// it (a fund, a town, "in one gift") is somebody else's question. No period is donorRank.js's lifetime count, and only when
// she says lifetime.
"use strict";
const TH = require("../../shared/numbers/threshold");
const C = require("../../shared/numbers/compute");
const SAME = require("./sameName");

const HEAD = /^\s*(?:(?:and|so|ok|okay),? )?how many (?:of )?(?:our |the |my )?(?:donors?|people|supporters|givers|households|folks)?\b/i;
const ONE_GIFT = /\b(?:single|one|any|each|individual) (?:gift|donation)s?\b|\bat once\b/i;
const YEAR = "(?:in|during|for) (?:the )?(?:calendar year |calendar )?\\d{4}|(?:in |during )?(?:this|last) (?:calendar year|fiscal year|year|month|quarter)|since [a-z]+ \\d{1,2}(?:,? \\d{4})?";
const MONTH = "(?:in|during|for) (?:january|february|march|april|may|june|july|august|september|october|november|december)(?:,? \\d{4})?";
const PERIOD = new RegExp(`\\b(?:${MONTH}|${YEAR})\\b(?: so far)?`, "ig");
const KNOWN = new Set("how many of our the my donors donor people supporters givers households folks who that have has had gave give given donated contributed us total in and or also so far a an strictly year".split(" "));

function read(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t || t.length > 240 || !HEAD.test(t) || ONE_GIFT.test(t)) return null;
  const th = TH.readAll(t), amounts = C.amountsIn(t);
  if (!th.length || th.length > 3 || th.length !== amounts.length) return null;
  let rest = t;
  for (const x of th.slice().reverse()) rest = `${rest.slice(0, x.from)} ${rest.slice(x.to)}`;
  const said = rest.match(PERIOD) || [];
  rest = rest.replace(PERIOD, " ");
  const lifetime = /\b(?:in (?:their|a) lifetime|lifetime|all[- ]time|ever)\b/i.test(rest);
  if (lifetime && !said.length && th.length === 1) return { kind: "donor_rank", mode: "threshold", cents: th[0].cents, inclusive: !th[0].strict, count: true, words: t };
  if (said.length !== 1 || (rest.toLowerCase().match(/[a-z0-9$']+/g) || []).some(w => !KNOWN.has(w))) return null;
  const when = said[0].toLowerCase().replace(/ so far$/, "").replace(/^(?:in |during )?(this|last) year$/, "$1 fiscal year").replace(/^(?:in|during) (?=this|last)/, "");
  const period = require("./orgTotal").periodOfWords(when);
  return period ? { kind: "gave_over", thresholds: th.map(({ cents, strict }) => ({ cents, strict })), period, words: t } : null;
}

const FOLD = 5000;    // past this many records, the count is the list's records and says so
const SHOWN = 10;
const num = k => Number(k).toLocaleString("en-US");
const people = k => `${num(k)} ${k === 1 ? "person" : "people"}`;

// Who passes one threshold: { records, people: [{ donorId, records, recordIds }] or null when there are too many to fold }.
async function passing(th, span, { get, query, orgId }) {
  const q = { gaveOver: ((th.strict ? th.cents : th.cents - 1) / 100).toFixed(2), gaveFrom: span.from, gaveTo: span.to };
  const ids = []; let offset = 0, records = null, folds = true;
  while (offset != null && folds) {
    const r = await get(`/donors/ids?${new URLSearchParams({ ...q, offset: String(offset) })}`);
    if (!r || r.status >= 300 || !r.body || !Array.isArray(r.body.ids)) throw new Error("the Donors list couldn't be read");
    if (offset === 0) { records = r.body.total; folds = records != null && records <= FOLD; }
    ids.push(...r.body.ids); offset = r.body.next;
  }
  if (records == null) {   // more than the list hands over ids for: its own count
    const r = await get(`/donors?${new URLSearchParams({ ...q, limit: "1" })}`);
    if (!r || r.status >= 300 || !r.body || r.body.total == null) throw new Error("the Donors list couldn't be read");
    records = Number(r.body.total);
  }
  return { records, ids, people: folds ? (await SAME.collapse(ids.map(donorId => ({ donorId })), null, { query, orgId })).rows : null };
}

async function run(st, deps) {
  const { query, orgId } = deps;
  const ROW = require("../core/orgRow"), { org, today } = await ROW.orgRow(query, orgId);
  const span = await require("./orgTotal").spanOf(st.period, { org, today });
  if (span.cant) return { line: span.cant };
  const got = await Promise.all(st.thresholds.map(async th => ({ th, ...(await passing(th, span, deps)) })));
  const howMany = g => (g.people ? g.people.length : g.records);
  const bits = got.map((g, i) => `${i ? (howMany(g) === 1 ? "1 person" : people(howMany(g))) : people(howMany(g))} gave ${g.th.strict ? "more than" : "at least"} ${C.usd(g.th.cents)}`);
  const twice = got.filter(g => g.people && g.records > g.people.length);
  const folded = twice.length ? ` The Donors list shows ${twice.map(g => num(g.records)).join(" and ")} records for ${twice.length > 1 ? "those" : "that"}: some look like one person filed more than once, so each is counted once.`
    : got.some(g => !g.people) ? " Counted as the Donors list's records, so someone filed twice counts twice." : "";
  const top = got.find(g => g.people && g.people.length) || null;
  let rows = [], ids = [];
  if (top) {
    const PA = require("../../shared/numbers/periodAmounts"), cents = await PA.periodCents(query, orgId, top.ids, { from: span.from, to: span.to }, today);
    const ranked = top.people.map(p => ({ ...p, cents: PA.together(cents, p.recordIds) })).sort((a, b) => b.cents - a.cents || (a.donorId < b.donorId ? -1 : 1));
    ids = ranked.map(p => p.donorId);
    const names = await ROW.namesOf(query, orgId, ids.slice(0, SHOWN));
    rows = ranked.slice(0, SHOWN).map(p => ({ donorId: p.donorId, name: names.get(p.donorId), cents: p.cents, records: p.records, reason: [`Gave ${C.usd(p.cents)} in those days`, SAME.filedAs(p)].filter(Boolean).join(" · ") }));
  }
  const first = got[0], said = st.thresholds.map(TH.said).join(" ");
  return {
    line: `${bits.join(", and ")}, added up ${span.words}. ${said}${folded}`,
    link: { tab: "people" },
    answer: { type: "list", unit: "people", topic: "gave_over", count: howMany(first), more: Math.max(0, howMany(top || first) - rows.length), people: rows, ids, offset: 0,
      counts: got.map(g => ({ cents: g.th.cents, strict: g.th.strict, people: howMany(g), records: g.records })), period: { from: span.from, to: span.to, words: span.words },
      filter: `gave ${(top || first).th.strict ? "more than" : "at least"} ${C.usd((top || first).th.cents)} ${span.words}`, countSentence: `${bits.join(", and ")}.`,
      definition: `The Donors list's own filter: each person's gifts ${span.words}, added up, refunds taken off, erased people left out. ${said}` },
  };
}

module.exports = { read, run };
