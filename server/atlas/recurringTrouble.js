// server/atlas/recurringTrouble.js · ATLAS-18 item 6. "IS ANYTHING WRONG WITH OUR RECURRING GIVING?" IS ANSWERED.
//
// Jarvis (5 to 6 Dec, the walk org): the question was refused ("I can't count that the way your screens do yet")
// while a plan was past due and its card on Recurring giving said so. Reproduced on staging (8785f1e, the walker).
//
// Read in code before any model, AI on or off: recurring (or monthly gifts, sustainers) with a word of trouble
// (wrong, problem, failing, past due, behind, needs attention). Answered from the Recurring giving page's own roster,
// read as her (GET /recurring/roster): a plan whose status there is past_due is the plan card's Past due, card or
// offline (offlinePlans.js planState: a payment more than seven days late), and one inside the grace is Waiting.
// Lists the plans that need attention, largest first, or says none do.
"use strict";
const usd = c => require("../money/cents").formatCentsPlain(Math.round(c || 0));
const tidy = s => String(s || "").toLowerCase().replace(/[’']/g, "'").replace(/[?.!]+\s*$/, "").replace(/\s+/g, " ").trim();

const RECURRING = /\b(?:recurring|monthly (?:gifts?|giving|givers?|donors?|plans?|donations?)|sustainers?|subscriptions?|standing orders?)\b/;
const TROUBLE = /\b(?:wrong|problems?|issues?|trouble|attention|failing|failed|fail|past due|overdue|behind|late|broken|concerns?|worr\w*|at risk|declin\w*|missed|missing|stuck|ok(?:ay)?|healthy|fine)\b/;

function read(text) {
  const t = tidy(text);
  if (!t || t.length > 160 || !RECURRING.test(t) || !TROUBLE.test(t)) return null;
  // A change to one plan ("cancel Ada's monthly gift") is an action, never this read.
  if (/\b(?:cancel|pause|stop|raise|lower|change|update|move|resume)\b/.test(t)) return null;
  return { kind: "recurring_trouble", words: String(text || "").trim() };
}

const per = i => ({ week: "a week", month: "a month", quarter: "a quarter", year: "a year" }[i] || `a ${i || "month"}`);

async function run(st, { get }) {
  const r = await get("/recurring/roster");
  const all = r.status < 300 && r.body && Array.isArray(r.body.subs) ? r.body.subs : null;
  if (!all) return { line: "I couldn't read Recurring giving just now, so I won't guess. Its Past due filter lists any plan that needs attention." };
  const { storedCentsOr0 } = require("../money/cents");
  const cents = s => storedCentsOr0(s.amount);
  // FIX-151: a card plan still running for somebody in the Trash, or erased, is in no count here, and is something wrong: it is said first.
  const subs = all.filter(s => !s.inTrash && !s.trashLive), off = all.filter(s => s.trashLive && s.displayStatus !== "paused");
  const gone = off.filter(s => s.erased).length, left = off.length - gone;
  const still = (n, one, many, step) => n ? `${n} recurring ${n === 1 ? "plan is" : "plans are"} still running for ${n === 1 ? one : many}, and the card can be charged. Recurring giving lists ${n === 1 ? "it" : "them"}, to ${step}. ` : "";
  const trash = still(left, "somebody in the Trash", "people in the Trash", "restore the person or cancel the plan") + still(gone, "somebody who was erased", "people who were erased", "cancel the plan");
  const due = subs.filter(s => s.displayStatus === "past_due").sort((a, b) => cents(b) - cents(a));
  const waiting = subs.filter(s => s.displayStatus === "waiting");
  const running = subs.filter(s => !["canceled", "cancelled"].includes(s.displayStatus)).length;
  const wait = waiting.length ? ` ${waiting.length} offline ${waiting.length === 1 ? "plan is" : "plans are"} waiting for a payment inside the seven days a person has to record it (${waiting.map(s => s.donorName).slice(0, 3).join(", ")}).` : "";
  if (!due.length) return { line: `${trash || "Nothing needs attention: "}${trash ? "None" : "none"} of your ${running.toLocaleString("en-US")} recurring ${running === 1 ? "plan is" : "plans are"} past due, the status each plan's card shows on Recurring giving.${wait}`, link: { tab: "fundraising", section: "recurring" } };
  const one = s => `${s.donorName}, ${usd(cents(s))} ${per(s.interval)} (${s.source === "offline" ? "offline: a payment not recorded" : "card: the charge failed"})`;
  return {
    line: `${trash}${due.length} recurring ${due.length === 1 ? "plan is" : "plans are"} past due, as each plan's card on Recurring giving says: ${due.slice(0, 5).map(one).join("; ")}${due.length > 5 ? `; and ${due.length - 5} more` : ""}.${wait} The Past due filter on Recurring giving lists them.`,
    link: { tab: "fundraising", section: "recurring" },
    answer: { type: "list", unit: "people", count: due.length, more: Math.max(0, due.length - 10), ids: due.map(s => s.donorId),
      people: due.slice(0, 10).map(s => ({ donorId: s.donorId, name: s.donorName, reason: s.stateSentence || `Past due: ${usd(cents(s))} ${per(s.interval)}` })),
      filter: "recurring plans past due", countSentence: `${due.length} recurring ${due.length === 1 ? "plan" : "plans"} past due on Recurring giving.`, definition: "Recurring plans whose status on Recurring giving is Past due: a card whose charge failed, or an offline plan more than seven days behind." },
  };
}

module.exports = { read, run };
