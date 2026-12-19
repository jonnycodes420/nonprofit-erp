// server/atlas/agent/truth.js · ATLAS-28 item 2. THE AGENT'S DOOR TO THE GROUND TRUTH.
//
// A question of one part never reaches the model (groundTruth.js reads it first). A briefing, or a question with several
// parts, does, and for those same figures this is the tool: it runs the step the code readers run and hands the model the
// app's line to quote. Code then makes sure it was quoted: a reply about erased money that never read the erased line is sent
// back (faults), and the printed sentence goes on the end of the answer when the model left it out (quoted).
"use strict";
const GT = require("../groundTruth");
const L = require("./look");
const C = require("../../../shared/numbers/compute");

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const err = error => ({ result: { error } });

async function stepFor(i, ctx) {
  const span = () => (DAY.test(i.from) && DAY.test(i.to) ? { kind: "span", from: i.from, to: i.to } : null);
  const words = ctx.asked || "";
  if (i.topic === "lifetime") return { kind: "lifetime_total", truth: "lifetime", words };
  if (i.topic === "erased") return { kind: "erased_ask", truth: "erased", words };
  if (i.topic === "thanks") return { kind: "thanks_sent", owed: true, truth: "thanks", words };
  if (i.topic === "thank_first") return { kind: "thank_first", truth: "thank_first", words };
  if (i.topic === "month") return span() ? { kind: "period_total", period: span(), truth: "month", words } : "month needs from and to, like 2026-12-01 and 2026-12-31.";
  if (i.topic === "over") {
    const [a] = C.amountsIn(`$${String(i.amount || "").replace(/[$\s]/g, "")}`);
    return span() && a ? { kind: "gave_over", thresholds: [{ cents: a.cents, strict: !i.at_least }], period: span(), truth: "over", words } : "over needs an amount, from and to.";
  }
  if (i.topic === "goal") {
    const name = String(i.name || "").trim();
    return (await GT.readAll(name ? `How much is left on the ${name} goal?` : "How much is left on the goal?", { query: ctx.query, orgId: ctx.orgId })) || (name ? `No one goal is called "${name}".` : "There is no goal running.");
  }
  return "There is no such topic.";
}

async function groundTruth(i, ctx) {
  if (L.closed(ctx) && i.topic !== "over") return err(L.PORTFOLIO);
  const st = await stepFor(i, ctx);
  if (typeof st === "string") return err(st);
  const deps = { get: ctx.get, query: ctx.query, orgId: ctx.orgId };
  let out;
  if (GT.answers(st)) out = await GT.run(st, deps);
  else await require("../rowsSteps").run(st, { ...deps, log: async a => { out = { ...a }; return "truth"; }, save: async (_id, answer) => { out.answer = answer; }, parse: x => x, role: ctx.req.user.role }).catch(() => { out = GT.refusal(st.truth); });
  if (!out || !out.line || out.failed || /^I couldn't read that/.test(out.line)) return { result: { could_not_read: (out && out.failed && out.line) || GT.refusal(st.truth).line, say: "Say that plainly, with no number for it." } };
  const a = out.answer || {}, hidden = ctx.privacy && ctx.privacy.on ? ctx.privacy.clientIds : new Set();   // CLIENT-SAFE-1
  if (i.topic === "thank_first" && (a.people || []).some(p => hidden.has(p.donorId))) return err("Someone waiting is kept private as a client. Acknowledgments lists them.");
  const printed = GT.printed(out.line);
  (ctx.truth || (ctx.truth = new Map())).set(i.topic, printed);
  const figures = (a.type === "figure" ? a.parts : []).filter(p => p.cents != null).map(p => L.figureOf(ctx, { label: p.label, kind: "money", value: p.cents / 100, cents: p.cents, source: p.source || null, definition: a.definition || p.definition || "" }));
  const shown = (a.people || []).filter(p => p.donorId && !hidden.has(p.donorId));
  return { result: { printed, more: out.line.replace(printed, "").trim(), figures, ...(shown.length ? { people: shown.map(p => ({ id: p.donorId, name: p.name, amount: p.cents != null ? C.usd(p.cents) : null })) } : {}) },
    people: shown.map(p => ({ donorId: p.donorId, name: p.name, records: p.records || 1, recordIds: p.recordIds || [p.donorId], reason: p.reason || "" })) };
}

// What a reply must have read first: the model may not speak of erased money from what another total left out of it.
function unread(reply, ctx) {
  if (!GT.ERASED_WORD.test(String(reply.sentence || "")) || (ctx.truth && ctx.truth.has("erased"))) return [];
  return ["you spoke about erased money without reading it: call ground_truth with topic erased and quote its printed sentence"];
}

// The answer's line with each printed sentence it read and did not say. The erased one is said word for word; another is
// added only when one of its amounts is missing.
async function quoted(line, ctx) {
  if (GT.ERASED_WORD.test(ctx.asked || "") && !L.closed(ctx) && !(ctx.truth && ctx.truth.has("erased"))) await groundTruth({ topic: "erased" }, ctx);
  let out = line;
  for (const [topic, printed] of ctx.truth || []) {
    if (out.includes(printed)) continue;
    const amounts = printed.match(/\$[\d,]+(?:\.\d+)?/g) || [];
    if (topic === "erased" || !amounts.length || amounts.some(a => !out.includes(a.replace(/[.,]$/, "")))) out = `${out} ${printed}`.trim();
  }
  return out;
}

module.exports = { groundTruth, unread, quoted };
