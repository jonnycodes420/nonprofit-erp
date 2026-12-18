// server/atlas/agent/compute.js · ATLAS-27 item 1. THE AGENT'S CALCULATOR.
//
// The model never adds, subtracts or works out a share in its head (AGENT-6, ground.js). When the answer is arithmetic on
// figures it fetched, or on amounts she typed, it calls `compute`, and shared/numbers/compute.js works it in whole cents.
// Each input is a figure's ref from this turn ("f2") or an amount written in her own question: never a number the model
// made up, so the result is grounded only by what was read. The result is a figure of its own, its working as its basis,
// and the figures it used are drawn under the answer too (reply.js), each opening its rows.
"use strict";
const C = require("../../../shared/numbers/compute");

const LABEL = { add: "Together", subtract: "The result", difference: "The difference", remaining: "Left to go", percent: "The share" };

function input(v, ctx) {
  const s = String(v == null ? "" : v).trim();
  const f = ctx.figures.by.get(s);
  if (f) return f.kind === "money" ? { cents: f.cents, ref: s, label: f.label } : { error: `${s} is not an amount of money.` };
  const typed = C.amountsIn(s)[0] || (/^\d[\d,]*(\.\d{1,2})?$/.test(s) ? C.amountsIn(`$${s}`)[0] : null);
  if (!typed) return { error: `"${s.slice(0, 40)}" is neither a figure ref like f1 nor an amount like $20,000.` };
  const said = C.amountsIn(ctx.asked || "").some(a => a.cents === typed.cents);
  return said ? { cents: typed.cents, label: "From your question" } : { error: `${C.usd(typed.cents)} is not in the question and no tool returned it as a figure. Use a figure ref.` };
}

async function compute(i, ctx) {
  const a = input(i.a, ctx), b = input(i.b, ctx);
  if (a.error || b.error) return { result: { error: a.error || b.error } };
  const r = C.compute({ op: i.op, a: a.cents, b: b.cents });
  if (!r.ok) return { result: { error: r.why } };
  const { figureOf } = require("./look");
  const uses = [a.ref, b.ref].filter(Boolean);
  const fig = figureOf(ctx, { label: LABEL[i.op], kind: i.op === "percent" ? "percent" : "money", value: i.op === "percent" ? r.percent : r.cents / 100, cents: i.op === "percent" ? null : r.cents,
    source: null, period: "Worked out by Steward", definition: `${r.working}${r.over ? `, past it by ${C.usd(r.over)}` : ""}, in whole cents.` });
  ctx.figures.by.get(fig.ref).uses = uses;
  return { result: { figures: [fig], working: r.working, ...(r.over ? { past_by: C.usd(r.over) } : {}), say: "Say the value and the working exactly as written here." } };
}

module.exports = { compute };
