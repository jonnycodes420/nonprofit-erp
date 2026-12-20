// server/atlas/fundBalance.js · ATLAS-29 item 1. WHERE THE MONEY SITS IS THE FUND'S CARD, IN ANY WORDS.
//
// Jarvis (19 to 20 Dec): asked for a fund's balance four ways, Atlas gave what the fund received this fiscal year or said
// Steward keeps no balances and records no spending. No reader in code knew the words (fundTotals.js leaves "balance" out on
// purpose: it is what funds raised) and the model had no tool for it, so it denied a figure Finance > Funds prints.
//
// Read in code before any model. Every figure is the fund's card (GET /finance/funds-detail, shared/numbers/fundCard.js), as
// her: the balance (the books, every year: money in less money out), what waits to post into it, and what was spent from it.
// Steward never sees a bank account, so an answer says "on the books" and whose figure it is, never a bank's.
//
//   read  one fund by any part of its name, or every fund together; null when her words ask something narrower ("in June")
"use strict";
const usd = c => require("../money/cents").formatCentsPlain(Math.round(Number(c) || 0));
const n = x => Number(x || 0).toLocaleString("en-US");
const CA = () => require("./campaignAsk");
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/'s\b/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

const BALANCE = /\bbalances?\b/;
const BOOKS = /\b(?:funds?|books?|accounts?)\b/;
const BANK = /\bin (?:the |our )?bank\b|\bon (?:the |our )?books\b/;
const HOLDS = /\bhow much (?:money )?(?:is|are|sits|do we have|is there|is left|is sitting)(?: left| sitting)? in\b|\bhow much (?:money )?(?:does|do) .*\b(?:have|hold)\b/;
const SITS = /\bwhere (?:does|do|is|are) (?:all )?(?:the |our )?(?:money|funds) (?:sit|sits|sitting|held)\b/;
const SPENT = /\b(?:spent|spend|spending)\b/;
const WAITS = /\b(?:waiting|left|yet) to post\b|\bunposted\b|\bnot (?:yet )?(?:been )?posted\b/;
// Another balance, or another question about a fund.
const OTHER = /\b(?:pledges?|stripe|paypal|square|quickbooks|budgets?|goals?|card|why|compared?|versus|vs|change[ds]?|should|raised?|received?|brought|restricted)\b/;
const ALL = /\b(?:all|every|each|across|combined|together|total|overall|funds|fund balances)\b/;
const FILL = new Set(("what whats is are was the of our my a an current total how much many money dollars cash does do have has had in on at for to it its they them fund funds account accounts balance balances " +
  "book books bank hold holds held sit sits sitting left there now today right currently after refund refunds refunded and spending spent spend expenses out finance open page card print prints printed show shows showing as " +
  "combined all together across every each me tell give please can could you we us everything less net say says overall where steward so far from with ever gifts gift waiting post posted yet not been unposted").split(" "));
const FY_SAID = /\b(?:in |for |during )?(?:this|the current|our) (?:fiscal |financial )?year(?: to date)?\b|\bfiscal year to date\b/;
const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const SPAN = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* (\d{4}) (?:to|through|thru|until) (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* (\d{4})\b/;

const FC = require("../../shared/numbers/fundCard");
const { orgRow } = require("../core/orgRow");

async function read(text, { query, orgId }) {
  let t = norm(text);
  if (!t || t.length > 160 || OTHER.test(t)) return null;
  const spent = SPENT.test(t) && !BALANCE.test(t) && /\bhow much\b/.test(t) && !/\brefund/.test(t);
  const waits = WAITS.test(t);
  const asks = BALANCE.test(t) || SITS.test(t) || waits || ((BANK.test(t) || HOLDS.test(t) || spent) && BOOKS.test(t));
  if (!asks) return null;
  // The only days a fund's figure is kept for here are every year, and (what was spent) this fiscal year.
  let thisYear = false;
  if (spent) {
    const fy = require("../../shared/numbers/fiscalYear").fiscalYearToDate((await orgRow(query, orgId)).org).from;
    const m = t.match(SPAN);
    if (m && `${m[2]}-${String(MON.indexOf(m[1]) + 1).padStart(2, "0")}` !== fy.slice(0, 7)) return null;
    thisYear = FY_SAID.test(t) || !!m;
    t = t.replace(SPAN, " ").replace(FY_SAID, " ");
  }
  const funds = await FC.fundNames(query, orgId);
  const which = spent ? "spent" : waits ? "waiting" : "balance";
  // A fund's whole name in her words, the longest first; then whatever her words leave once the asking is taken out.
  const whole = funds.map(f => ({ ...f, at: norm(f.name) })).filter(f => f.at && ` ${t} `.includes(` ${f.at} `)).sort((a, b) => b.at.length - a.at.length)[0];
  const rest = (whole ? ` ${t} `.replace(` ${whole.at} `, " ") : t).split(" ").filter(w => w && !FILL.has(w)).join(" ");
  const twins = f => { const same = funds.filter(x => norm(x.name) === norm(f.name)); return same.length > 1 ? { ids: same.map(x => x.id) } : {}; };   // two funds of one name: neither is picked for her
  const step = x => ({ kind: "fund_balance", which, ...(thisYear ? { thisYear } : {}), words: String(text || "").trim(), ...x });
  if (whole) return rest ? null : step({ id: whole.id, name: whole.name, ...twins(whole) });
  if (rest) {
    const hits = CA().matchNamed(rest, funds);
    if (hits.length === 1) return step({ id: hits[0].id, name: hits[0].name, ...twins(hits[0]) });
    if (hits.length > 1 && new Set(hits.map(h => norm(h.name))).size === 1) return step({ id: hits[0].id, name: hits[0].name, ...twins(hits[0]) });
    return hits.length ? step({ choose: hits.slice(0, 4).map(h => h.name) }) : null;
  }
  // No fund named: every fund together. "What is our balance?" alone names nothing Steward keeps.
  if (waits) return null;   // the whole list is waitingPost.js's
  return BOOKS.test(t) || SITS.test(t) || ALL.test(t) ? step({ all: true }) : null;
}

const waitingLine = (w, into) => (w && (w.count || w.cents) ? ` ${n(w.count)} ${w.count === 1 ? "gift" : "gifts"} (${usd(w.cents)}) ${w.count === 1 ? "is" : "are"} waiting to post and ${w.count === 1 ? "isn't" : "aren't"} in ${into} yet.` : "");

async function run(st, { get, query, orgId }) {
  if (st.choose) return { line: `Which fund do you mean: ${st.choose.join(", ")}?`, answer: { type: "choices", topic: "fund", options: st.choose.map(c => ({ label: c, ask: `What is the balance of the ${c} fund?` })) } };
  const r = await get("/finance/funds-detail"), b = r.status < 300 && r.body && r.body.total ? r.body : null;
  if (!b) return null;   // groundTruth.js refuses in one plain line
  const link = { tab: "finance", subtab: "funds", ...(st.id ? { fundId: st.id } : {}) };
  const figure = (label, cents, definition, extra = []) => ({ type: "figure", topic: "fund_balance", definition, parts: [{ label, cents }, ...extra] });
  if (st.ids) {
    const all = (b.funds || []).filter(x => st.ids.includes(x.id)), of = x => (st.which === "spent" ? `${usd(x.outCents)} of money out` : st.which === "waiting" ? `${n(x.waiting.count)} waiting to post (${usd(x.waiting.cents)})` : usd(x.balanceCents));
    return { line: `${n(all.length)} funds are called ${st.name}, so here is each one's ${st.which === "spent" ? "money out" : st.which === "waiting" ? "waiting gifts" : "balance"} on the books, every year: ${all.map(of).join("; ")}. ${b.definitions.balance}`,
      link: { tab: "finance", subtab: "funds" }, answer: figure(`${st.name}, the first`, st.which === "spent" ? all[0].outCents : st.which === "waiting" ? all[0].waiting.cents : all[0].balanceCents, b.definitions.balance, all.slice(1).map(x => ({ label: `${st.name}, another`, cents: st.which === "spent" ? x.outCents : st.which === "waiting" ? x.waiting.cents : x.balanceCents }))) };
  }
  const f = st.id ? (b.funds || []).find(x => x.id === st.id) : null;
  if (st.id && !f) return null;
  if (st.which === "spent") {
    const { org, today } = await orgRow(query, orgId), fy = require("../../shared/numbers/fiscalYear").fiscalYearToDate(org);
    const cents = st.thisYear ? await FC.moneyOut(query, orgId, { from: fy.from, to: today, fundId: st.id || null }) : f ? f.outCents : b.total.outCents;
    const when = st.thisYear ? `this fiscal year, ${require("../../shared/numbers/orgTime").formatCivil(fy.from)} to today` : "in every year", who = f ? (f.displayName || f.name) : "Your funds together";
    return { line: `${who} ${f ? "has" : "have"} ${usd(cents)} of money out on the books, ${when}. That is every expense recorded on ${f ? "the fund" : "a fund"} in Finance.`, link, answer: figure("Money out", cents, "Every expense recorded on the fund in Finance.") };
  }
  if (st.which === "waiting") {
    const w = f ? f.waiting : null;
    if (!w) return null;
    return { line: w.count || w.cents ? `${n(w.count)} ${w.count === 1 ? "gift is" : "gifts are"} waiting to post to ${(f.displayName || f.name)} (${usd(w.cents)}). ${b.definitions.waiting}` : `Nothing is waiting to post to ${(f.displayName || f.name)}.`, link, answer: { type: "figure", topic: "fund_balance", definition: b.definitions.waiting, parts: [{ label: `Waiting to post to ${(f.displayName || f.name)}`, cents: w.cents, count: w.count, source: w.source }] } };
  }
  const scope = (i, o) => `on the books, every year: posted gifts and other income (${usd(i)}) less money out (${usd(o)})`;
  const whose = "It is the figure Finance > Funds shows, not your bank's.";
  if (f) return { line: `The balance of ${(f.displayName || f.name)} is ${usd(f.balanceCents)} ${scope(f.inCents, f.inCents - f.balanceCents)}. ${whose}${waitingLine(f.waiting, "it")}`, link,
    answer: figure(`${(f.displayName || f.name)}, balance on the books`, f.balanceCents, b.definitions.balance) };
  const T = b.total, some = (b.funds || []).filter(x => x.balanceCents).sort((x, y) => y.balanceCents - x.balanceCents);
  if (!(b.funds || []).length) return { line: "There are no funds yet, so there is no fund balance. Finance > Funds is where you add one.", link };
  const each = some.slice(0, 5).map(x => `${x.displayName || x.name} ${usd(x.balanceCents)}`).join("; ");
  return { line: `All ${n(b.funds.length)} funds together hold ${usd(T.balanceCents)} ${scope(T.inCents, T.outCents)}.${each ? ` By fund: ${each}${some.length > 5 ? `; and ${n(some.length - 5)} more` : ""}.` : ""} ${whose}${waitingLine(T.waiting, "them")}`, link,
    answer: figure("All funds, balance on the books", T.balanceCents, b.definitions.balance, some.slice(0, 5).map(x => ({ label: x.displayName || x.name, cents: x.balanceCents }))) };
}

module.exports = { read, run };
