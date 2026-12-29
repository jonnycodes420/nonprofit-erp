// server/atlas/askBridge.js · ATLAS-24 item 2. HOME'S ASK BOX COUNTS WHAT THE SCREENS COUNT.
//
// Jarvis (13 to 14 Dec, the walk org): "Ask overdue reads 158 against Tasks Overdue 99 ... its stated definition
// ('tasks status is not done, due date before Dec 14, 2026') cannot reach 158." Reproduced on staging (e97d16e, the
// walker): POST /ask "How many overdue tasks are there?" planned tasks · not done · due before today and counted 158
// rows, every task of every owner, voided ones and a deleted person's among them, while GET /tasks/counts said 99.
// ATLAS-16 put the plan bridge (planBridge.js) between Ask and the Atlas panel only; Home's box and Reports' Ask read
// the plan's own count.
//
// Now every plan POST /ask answers goes through the same bridge first (routes/why.js runQueryPlan): a count in a screen
// family is that screen's step, run by Atlas's own code (rowsSteps.js) as the person asking, and its line is the box's
// sentence, Counted line and all; a count in a family no screen holds is refused in the bridge's one sentence. The
// plan rides along, so the Atlas panel, which reads Ask's answer, bridges it the same way. Lists stay with the query.
"use strict";
const PB = require("./planBridge");

async function answer(req, plan, typed, { query, today }) {
  if (!plan || typeof plan !== "object" || plan.list) return null;
  const st = PB.stepOf({ qplan: plan }, { today, words: typed || "" });
  if (!st) return null;
  if (st.refuse) return { answered: false, refused: true, kind: "answer", sentence: PB.REFUSAL, question: { text: typed }, qplan: plan, followUps: [] };
  const HA = require("./homeAsk"), RS = require("./rowsSteps");
  const get = HA.selfGet(req), lines = [];
  let people = [];
  for (const s of [].concat(st)) {
    let ans = null;
    await RS.run(s, { log: async a => { if (a && a.line) lines.push(String(a.line)); return "ask-bridge"; }, save: async (id, x) => { ans = x; },
      get, query, orgId: req.user.orgId, parse: x => (typeof x === "string" ? JSON.parse(x) : x), role: req.user.role, viewer: req.user });
    if (ans && Array.isArray(ans.people)) people = people.concat(ans.people);
  }
  if (!lines.length || /^I couldn't read/.test(lines[0])) return null;
  const out = HA.askShape(lines.join(" "), people, { question: { text: typed }, qplan: plan, bridged: st.kind || "screen", reasons: [],
    who: people.filter(p => p && p.donorId).map(p => ({ donorId: p.donorId, name: p.name, reason: p.reason || "" })), step: null, followUps: [] });
  // The headline is a count, and its definition is the Counted line (populations.countDefinition reads it; Atlas
  // adds it only when the sentence doesn't already say it).
  out.figures = { value: { kind: "count", label: "", definition: out.counted } };
  return out;
}

module.exports = { answer };
