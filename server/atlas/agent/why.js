// server/atlas/agent/why.js · AGENT-6. WHY GIVING IS UP OR DOWN, SAID BY CODE.
//
// The number check can't see a cause: "down because of the economy" holds no number, so it would pass. A why-answer is
// therefore not the model's to word. Its sentence is the groups of shared/numbers/givingMoves.js, which foot to the
// difference to the cent, each with its people and its amount, and each group's figure is drawn under it. The model picks
// who to show and the next step.
"use strict";
const { runTool } = require("./tools");

// The plain question and nothing else: "Why is giving down this year?", "How come donations are up?". One about a person,
// a fund or another year is not this question, and is never answered with the whole organization's groups.
const PLAIN = /^\s*(?:(?:so|and|ok|okay|but)[,\s]+)?(?:why|how come|explain why|tell me why)\s+(?:(?:is|are|has|have|did|was)\s+)?(?:our\s+|my\s+|the\s+)?(?:overall\s+|total\s+)?(?:giving|donations?|fundraising|gifts|revenue)\s+(?:(?:is|are|has|have|been|gone|going|go|so|so much)\s+)*(?:down|up|dropp(?:ed|ing)|drop|lower|higher|behind|ahead|fall(?:en|ing)?|fell|declin(?:ed|ing)|decreas(?:ed|ing)|increas(?:ed|ing)|grow(?:n|ing)?|off)(?:\s+(?:so far|so much|this (?:fiscal )?year|compared (?:to|with) last year|from last year|over last year|on last year|than last year|right now|now|lately))*\s*[?.!]*\s*$/i;
const asksWhy = text => PLAIN.test(String(text || "").replace(/[’]/g, "'"));
const { whyPerson, asksAnyWhy } = require("./whyPerson");
const ONE_PERSON = new Set(["person", "find_people", "gifts"]);

function sentenceOf(w) {
  const by = w.diff.cents === 0 ? "the same amount" : `${w.diff.shown.replace("-", "")} ${w.diff.cents < 0 ? "behind" : "ahead"}`;
  const groups = w.groups.map(g => `${g.label}, ${g.people.toLocaleString("en-US")} ${g.people === 1 ? "person" : "people"}, ${g.cents > 0 ? "+" : ""}${g.shown}`);
  return `Giving from ${w.window} is ${w.now.shown}, against ${w.then.shown} from ${w.compared}: ${by}.${groups.length ? ` What makes up the difference: ${groups.join("; ")}.` : ""} ${w.cannotSee}`;
}

// The reply to show: the model's, or, for a why-answer, the same people and next step under code's own sentence and figures.
// One about a person or a gift is whyPerson.js's. Null when the loop stepped aside and the question is neither.
async function whyReply(reply, { text, ctx, trace, onPage }) {
  const plain = asksWhy(text), tools = (trace || []).filter(t => t.tool).map(t => t.tool);
  const person = plain ? null : await whyPerson(text, { ctx, reply, trace, onPage });
  if (person) return person;
  if (!plain && !reply) return null;
  if (plain && !ctx.why) {
    const r = await runTool("reasons", { topic: "giving_change" }, ctx);
    for (const p of r.people || []) if (!ctx.people.has(p.donorId)) ctx.people.set(p.donorId, p);
  }
  if (!ctx.why || (!plain && tools.some(t => ONE_PERSON.has(t)))) return reply;
  const w = ctx.why, theirs = new Set(w.groups.flatMap(g => g.ids));
  const keep = ids => (ids || []).filter(id => !plain || theirs.has(id));
  const shown = keep(reply && reply.person_ids), step = reply && reply.next_step;
  return { ...(reply || {}), sentence: sentenceOf(w), question: null,
    person_ids: shown.length ? shown : w.groups.length ? w.groups[0].ids : [],
    figure_refs: [w.now, w.then, w.diff, ...w.groups].map(f => f.ref), next_step: step ? { ...step, about: "", person_ids: keep(step.person_ids) } : null };
}
module.exports = { asksAnyWhy, asksWhy, sentenceOf, whyReply };
