// server/atlas/agent/loop.js · AGENT-6. THE ONE LOOP: ASK, LOOK, REASON, CHECK, ANSWER.
//
// The model asks for tools, code runs them as her and hands the rows back, until it calls `reply`. Then ground.js checks
// every number, amount, date and name in the reply against this turn's results. One violation: the model is told which
// words failed, once. A second: the rows go out under a template sentence. Nothing ungrounded leaves this file.
//
// Answers { reply, templated, retried, trace } or { back: reason } when the usual path should answer (the message is not
// a question, the model refused, ran out of room or time). Nothing here writes a row.
"use strict";
const { ground } = require("./ground");
const { SYSTEM, ALL_TOOLS } = require("./prompt");
const { runTool, saying } = require("./tools");

const MAX_LOOKUPS = 10;
const MAX_TURNS = 14;
// One model call takes 2 to 5 seconds. One that hangs is dropped at this and asked again: at 45 seconds a single stuck call
// made "Which gifts over $2,000 came in this year?" take 50.
const CALL_MS = () => Number(process.env.ATLAS_AGENT_CALL_MS) || 15000;
const DEADLINE_MS = () => Number(process.env.ATLAS_AGENT_MS) || 75000;

// Everything the reply would put on screen in the model's own words.
const wordsOf = r => [r.sentence, r.question && r.question.ask, ...((r.question && r.question.choices) || []).flatMap(c => [c.label, c.ask]), r.next_step && r.next_step.about]
  .map(x => String(x || "").trim()).filter(Boolean).map(x => (/[.!?]$/.test(x) ? x : `${x}.`)).join("\n");

// What is wrong with a reply, each in a line the model can act on. Ids and refs are checked like any other value.
function faults(reply, ctx, results) {
  const g = ground(wordsOf(reply), results);
  const why = g.why.concat(require("./truth").unread(reply, ctx));   // ATLAS-28
  const ids = [...(reply.person_ids || []), ...((reply.next_step && reply.next_step.person_ids) || [])];
  for (const id of new Set(ids)) if (!ctx.people.has(id)) why.push(`"${String(id).slice(0, 60)}" is not the id of a person a tool returned this turn`);
  for (const ref of new Set(reply.figure_refs || [])) if (!ctx.figures.by.has(ref)) why.push(`"${String(ref).slice(0, 20)}" is not a figure a tool returned this turn`);
  if (!String(reply.sentence || "").trim() && !String((reply.question && reply.question.ask) || "").trim()) why.push("there is no sentence and no question");
  return why;
}

// The rows under a sentence code wrote, when the model's could not be trusted twice.
function template(ctx, reply) {
  const ids = ((reply && reply.person_ids) || []).filter(id => ctx.people.has(id));
  const refs = ((reply && reply.figure_refs) || []).filter(r => ctx.figures.by.has(r));
  const list = ctx.lists.length ? ctx.lists[ctx.lists.length - 1] : null;
  const people = ids.length ? ids : list ? list.shown : [];
  const figures = refs.length ? refs : people.length ? [] : [...ctx.figures.by.keys()].slice(0, 4);
  if (!people.length && !figures.length) {
    return list ? { sentence: "Nobody on file matches all of that.", person_ids: [], figure_refs: [], next_step: null, question: null } : null;
  }
  return { sentence: people.length ? "Here are the people Steward found for that." : "Here is what Steward has on that.",
    person_ids: people, figure_refs: figures, next_step: null, question: null };
}

async function runLoop({ client, model, messages, about, ctx, seed = [], say = () => {} }) {
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0 };
  const trace = [];
  const results = seed.slice();
  const until = Date.now() + DEADLINE_MS();
  const talk = messages.slice();
  let lookups = 0, retried = false, nudged = false, lastReply = null;
  const done = x => ({ ...x, usage, trace, retried, results });
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const left = until - Date.now();
    if (left < 2000) return done({ back: "out of time" });
    const msg = await client.messages.create({
      model, max_tokens: 6000, thinking: { type: "adaptive" }, output_config: { effort: process.env.ATLAS_AGENT_EFFORT || "low" },
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }, { type: "text", text: about }],
      tools: ALL_TOOLS, tool_choice: { type: "auto" }, messages: talk,
    }, { timeout: Math.min(left, CALL_MS()), maxRetries: Math.max(0, Math.min(2, Math.floor(left / CALL_MS()) - 1)) });
    const u = msg.usage || {};
    usage.calls++; usage.input += u.input_tokens || 0; usage.output += u.output_tokens || 0;
    usage.cacheRead += u.cache_read_input_tokens || 0; usage.cacheWrite += u.cache_creation_input_tokens || 0;
    if (msg.stop_reason === "refusal" || msg.stop_reason === "max_tokens") return done({ back: msg.stop_reason });
    const uses = (msg.content || []).filter(b => b.type === "tool_use");
    talk.push({ role: "assistant", content: msg.content });
    if (!uses.length) {
      if (nudged) return done({ back: "no reply" });
      nudged = true;
      talk.push({ role: "user", content: "Finish by calling reply with that answer." });
      continue;
    }
    if (uses.some(b => b.name === "hand_back")) return done({ back: "hand_back" });
    const out = new Map();
    const looks = uses.filter(b => b.name !== "reply");
    await Promise.all(looks.map(async b => {
      if (++lookups > MAX_LOOKUPS) { out.set(b.id, { result: { error: "That was the last look-up. Reply with what you have." } }); return; }
      say(saying(b.name, b.input));
      trace.push({ tool: b.name, input: b.input });
      out.set(b.id, await runTool(b.name, b.input, ctx));
    }));
    for (const b of looks) {
      const r = out.get(b.id);
      results.push(r.result);
      for (const p of r.people || []) if (!ctx.people.has(p.donorId) || p.phone) ctx.people.set(p.donorId, { ...ctx.people.get(p.donorId), ...p });
      if (r.list) ctx.lists.push({ ...r.list, shown: (r.people || []).map(p => p.donorId) });
    }
    const replies = uses.filter(b => b.name === "reply");
    const blocks = looks.map(b => ({ type: "tool_result", tool_use_id: b.id, content: JSON.stringify(out.get(b.id).result), ...(out.get(b.id).result.error ? { is_error: true } : {}) }));
    if (replies.length) {
      const r = replies[0].input || {};
      // A reply sent beside look-ups was written before their rows were read.
      const why = looks.length ? ["you replied before reading these results"] : faults(r, ctx, results);
      if (!why.length) return done({ reply: r, templated: false });
      lastReply = r;
      if (!looks.length) {
        if (retried) { const t = template(ctx, lastReply); return done(t ? { reply: t, templated: true, why } : { back: "ungrounded" }); }
        retried = true;
        trace.push({ ungrounded: why });
      }
      for (const b of replies) blocks.push({ type: "tool_result", tool_use_id: b.id, is_error: true,
        content: `Not shown. ${why.join("; ")}. State only what the tool results of this turn hold, word for word, or look it up, then call reply again.` });
    }
    talk.push({ role: "user", content: blocks });
  }
  const t = template(ctx, lastReply);
  return done(t ? { reply: t, templated: true } : { back: "too many turns" });
}

module.exports = { runLoop, faults, template, wordsOf, MAX_LOOKUPS };
