// server/atlas/budgetAsk.js · ATLAS-27 item 5. A BUDGET QUESTION WITH NO BUDGET IS SAID ONCE, PLAINLY.
//
// Jarvis (17 to 18 Dec): "How are we doing against budget?" said there was no budget, then said it again in a second
// refusal line, and gave nothing else. Now: when Finance › Budgets holds a line for this year (GET /finance/budgets, the
// page's own read, asked as her), Atlas says budgeted against actual from it. When it holds none, one sentence says so and
// where a budget is set, and the answer gives what Steward does have: this fiscal year's spending by fund, from the ledger.
"use strict";
const C = require("../../shared/numbers/compute");
const { storedCents } = require("../money/cents");

const BUDGET = /\bbudget(?:s|ed)?\b/i;
const QUESTION = /\?|^\s*(?:how|what|are|is|did|do|where|show|tell me|compare|give me)\b/i;
function read(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t || t.length > 300 || !BUDGET.test(t) || !QUESTION.test(t)) return null;
  if (/\b(?:ai|atlas|model|token|time)\s+budget\b|\bbudget (?:for|of) (?:ai|atlas)\b/i.test(t)) return null;   // the day's AI budget (aiBudget.js) is its own thing
  if (/^\s*(?:set|add|make|create|update|change|enter)\b/i.test(t)) return null;
  return { kind: "budget_ask", words: t };
}

async function run(st, { get, query, orgId }) {
  const yr = await require("./thisYear").yearSpan(query, orgId);
  const r = await get("/finance/budgets?basis=fiscal").catch(() => null);
  const rows = r && r.status < 300 && Array.isArray(r.body) ? r.body : [];
  const set = rows.filter(x => (storedCents(x.budget) || 0) > 0);
  if (set.length) {
    const sum = (xs, k) => { let n = 0; for (const x of xs) n += storedCents(x[k]) || 0; return n; };
    const parts = ["expense", "revenue"].map(kind => { const xs = set.filter(x => x.accountType === kind); return xs.length ? { kind, budget: sum(xs, "budget"), actual: sum(xs, "actual") } : null; }).filter(Boolean);
    const line = parts.map(p => `${p.kind === "expense" ? "Spending" : "Income"}: ${C.usd(p.actual)} against a budget of ${C.usd(p.budget)} (${p.actual <= p.budget ? `${C.usd(p.budget - p.actual)} under` : `${C.usd(p.actual - p.budget)} over`}).`).join(" ");
    return { line: `From Finance › Budgets, ${yr.label}: ${line} Includes only the accounts with a budget line; Finance › Budgets shows each one.`, link: { tab: "finance", section: "budgets" },
      answer: { type: "figure", question: st.words, parts: parts.flatMap(p => [{ label: `${p.kind === "expense" ? "Spent" : "Income"} ${yr.label}`, cents: p.actual }, { label: `${p.kind === "expense" ? "Spending" : "Income"} budget`, cents: p.budget }]) } };
  }
  // Spending by fund this fiscal year: each fund's expense rows in the year (fundCard.js fundLedger, the figure the fund
  // card reads), named from Finance's own fund list, largest first, and added up by the calculator.
  const [ledger, fr] = await Promise.all([require("../../shared/numbers/fundCard").fundLedger(query, orgId, { month: { from: yr.from, to: yr.today } }), get("/finance/funds").catch(() => null)]);
  const names = new Map((fr && fr.status < 300 && Array.isArray(fr.body) ? fr.body : []).map(f => [f.id, f.name]));
  const spend = [...ledger].filter(([, l]) => l.outPeriodCents > 0).map(([id, l]) => ({ fund: names.get(id) || "A fund", cents: l.outPeriodCents })).sort((a, b) => b.cents - a.cents || a.fund.localeCompare(b.fund));
  let total = 0;
  for (const x of spend) total = C.compute({ op: "add", a: total, b: x.cents }).cents;
  const lead = "There's no budget in Steward yet, so there is nothing to compare against. A budget is set in Finance › Budgets, one line per account and fund.";
  const line = spend.length
    ? `${lead} What Steward does have is spending ${yr.label}: ${C.usd(total)}, by fund below. Includes every expense posted to a fund ${yr.label}, nothing in the trash.`
    : `${lead} No spending is recorded in the ledger ${yr.label} either.`;
  return { line, link: { tab: "finance", section: "budgets" },
    answer: spend.length ? { type: "figure", question: st.words, parts: spend.map(x => ({ label: `Spent from ${x.fund}`, cents: x.cents })) } : null };
}

module.exports = { read, run };
