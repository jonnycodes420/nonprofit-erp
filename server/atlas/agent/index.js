// server/atlas/agent/index.js · AGENT-6. ATLAS ANSWERS BY LOOKING.
//
// The door POST /atlas tries first for a question (routes/atlas.js). It answers with a finished request, or null, and
// null always means "the path before AGENT-6 answers, unchanged": the setting is off, AI is off, the day's budget is
// spent, the message is something to do and not a question, or the loop stepped aside or failed (counted as a fallback).
//
// The organization is the one she is signed in to. No tool takes one, and every look-up is asked as her.
"use strict";
const { isLate } = require("../couldntLook");
const { recordAiFallback } = require("../../ai/aiClient");
const { agentSetting, spend } = require("../../org/atlasAgent");
const { budget } = require("../../org/aiBudget");
const { isBriefing } = require("../budgetDoor");
const { MODEL } = require("./settings");
const { runLoop } = require("./loop");
const { answerOf, sentenceOf, proposalOf } = require("./reply");
const L = require("./look");
const { asksAnyWhy, whyReply } = require("./why");

// Her words tell Atlas to do something, or that something happened: the usual path, with no model call spent here.
// A wrong guess costs one hand_back, never a wrong answer.
const DO_FIRST = /^(?:please\s+|can you\s+|could you\s+|hey\s+|atlas,?\s+)*(?:log|record|add|register|mark|remind|undo|enroll|enrol|thank|merge|link|remove|cancel|delete|schedule|send|text|tag|untag|rename|import|export|invite|note that|start (?:a|an|the|him|her|them)|put (?:him|her|them|[A-Z])|change|update|set|turn (?:on|off)|move|assign|book|refund|draft (?:a|an|the|him|her|them)|write (?:a|an|the|him|her|them|to)|email (?:him|her|them|[A-Z])|i (?:just )?(?:met|called|spoke|talked|had|saw|sent|got|received|visited))\b/;
const isTask = t => DO_FIRST.test(String(t).charAt(0).toLowerCase() + String(t).slice(1));

// The questions before this one in the conversation since this sign-in, as the model reads them. Rows are not carried: it
// is told what was asked and who was shown, and looks again.
async function priorTurns(query, orgId, ids, parse, viewer) {
  const out = []; let lastList = null;
  if (!ids.length) return { turns: out, lastList };
  const WH = require("../whose"), mine = await WH.linesSql({ user: viewer });
  const [memos, acts] = await Promise.all([
    query("SELECT id, text, read, donor_ids FROM voice_memos WHERE org_id=? AND id = ANY(?::text[])", [orgId, ids]),
    query(`SELECT id, request_id, line, kind FROM atlas_actions WHERE org_id=? AND request_id = ANY(?::text[])${mine.sql} ORDER BY created_at, id`, [orgId, ids, ...mine.args])]);
  for (const id of ids) {
    const m = memos.find(x => x.id === id); if (!m) continue;
    const read = parse(m.read) || {}, answers = read.answers || {};
    const lines = acts.filter(a => a.request_id === id && a.kind !== "proposal");
    const withPeople = lines.filter(a => answers[a.id] && Array.isArray(answers[a.id].people) && answers[a.id].people.length).pop();
    const a = withPeople ? answers[withPeople.id] : null;
    if (a && Array.isArray(a.ids) && a.ids.length) lastList = { actionId: withPeople.id };
    const ctxLine = a ? `\n(Shown: ${a.people.slice(0, 10).map(p => `${p.name} [${p.donorId}]`).join(", ")}.${a.asked && a.asked.filters ? ` Looked up with ${JSON.stringify(a.asked.filters)}${a.asked.purpose ? `, purpose ${a.asked.purpose}` : ""}.` : a.reason ? ` Matched on: ${a.reason}.` : ""} ${a.count} matched in all.)` : "";
    out.push({ role: "user", content: String(m.text).slice(0, 600) }, { role: "assistant", content: `${lines.map(x => x.line).join(" ").slice(0, 900) || "Done."}${ctxLine}` });
  }
  return { turns: out, lastList };
}

// { memoId } when the agent answered, { notice } when the day's AI budget is spent (req.atlasBudget, read by ../budgetDoor.js), { failed } when the model could not be reached (FIX-61: couldntLook.js),
// { unsure } when it was reached and gave nothing usable, else null.
// `h`: what routes/atlas.js lends: { query, run, newId, actor, parse, today, gate, get, client, figureDeps, conversation(), log(action), saveAnswer, storeProposal,
//       proposalLine, draft(person, about), say(line), finish(memoId, timings), screen, onPage, follows }
async function answer(req, text, h) {
  const orgId = req.user.orgId;
  const [setting, gate, day] = await Promise.all([agentSetting(h.query, orgId), h.gate, budget(h.query, orgId)]);
  if (!gate.ok) return null;
  // FIX-63: spent for everything; nearly spent, the rest is kept for briefings.
  if (day.spent || (day.low && setting.on && !isTask(text) && !isBriefing(text))) {
    req.atlasBudget = day;
    return isTask(text) ? null : { notice: day.sentence, unsure: true };
  }
  if (isTask(text) || !setting.on) return null;
  const t0 = Date.now();
  const privacy = await require("../../shared/clientSafe").privacyFor(orgId);
  const who = h.actor(req);
  const ctx = { req, query: h.query, orgId, today: h.today, get: h.get, me: { id: who.id, name: who.name, role: req.user.role }, figureDeps: h.figureDeps, privacy, screen: h.screen,
    figures: { n: 0, by: new Map() }, people: new Map(), lists: [], lastList: null, asked: text };
  let out, usage = null;
  try {
    const { turns, lastList } = await priorTurns(h.query, orgId, await h.conversation(), h.parse, req.user);
    ctx.lastList = lastList;
    const home = (await L.org({}, ctx)).result;
    const here = h.onPage ? ` They have the record of ${h.onPage.name} (id ${h.onPage.id}) open; "this donor", "her", "him" and "them" with no list before it mean that person.` : "";
    out = await runLoop({ client: h.client(orgId), model: MODEL(), messages: [...turns, { role: "user", content: text }], ctx, say: h.say,
      about: `Right now, from org(): ${JSON.stringify(home)}.${here}`, seed: [home, { asked: text }, ...(h.onPage ? [{ id: h.onPage.id, name: h.onPage.name }] : [])] });
    usage = out.usage;
  } catch (e) {
    await recordAiFallback(orgId, "atlas.agent", e).catch(() => {});
    const limit = require("../budgetDoor").limitOf(e);   // FIX-150: says when it is back, and code answers what it can
    if (limit) req.atlasBudget = limit;
    if (!asksAnyWhy(text)) return limit ? { notice: limit.sentence, unsure: true } : { failed: true, late: isLate(e) };
    out = { back: "failed", trace: [] }; usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0 };   // a why needs no model: code words it (why.js)
  }
  await spend(h.query, orgId, usage).catch(e => console.error("[atlas agent] tokens:", e.message));
  const record = { model: MODEL(), calls: usage.calls, tools: out.trace.filter(x => x.tool).map(x => x.tool), input: usage.input, output: usage.output, cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite, retried: out.retried, templated: !!out.templated };
  const said = await whyReply(out.back ? null : out.reply || null, { text, ctx, trace: out.trace, onPage: h.onPage });
  if (out.back && !said && req.atlasBudget) return { notice: req.atlasBudget.sentence, unsure: true, usage: record };
  if (out.back && !said) {
    if (!["hand_back", "failed"].includes(out.back)) await recordAiFallback(orgId, "atlas.agent", out.back).catch(() => {});
    if (["failed", "out of time"].includes(out.back)) return { failed: true, late: out.back === "out of time", usage: record };
    return { usage: record, unsure: out.back !== "hand_back" };   // the usual path answers; its first line keeps what this cost
  }
  const r = { ...said, person_ids: said.person_ids || [], figure_refs: said.figure_refs || [] };
  // "Which gifts came in?" answered from the gifts alone: who gave them is drawn, whether or not the model listed them.
  if (!r.person_ids.length && ctx.givers && record.tools.every(t => t === "gifts") && !(r.question && String(r.question.ask || "").trim()) && !/\bhow (?:many|much)\b/i.test(text)) r.person_ids = ctx.givers.filter(id => ctx.people.has(id));
  const ans = answerOf(r, ctx, { question: text, scoped: require("../../auth/portfolio").isScoped(req.user) });
  if (ans) await require("../includes").onFigures(h.query, orgId, ans.figures);   // ATLAS-27 item 3: every gift total says what it includes
  const asking = r.question && String(r.question.ask || "").trim();
  const { items, left } = await proposalOf(r, ctx, { today: h.today, newId: h.newId, draft: h.draft });
  if (ans && left) ans.leftOut = [ans.leftOut, left].filter(Boolean).join(" ");
  const line = await require("./truth").quoted([sentenceOf(r, ctx, text), ans ? null : left, asking].filter(Boolean).join(" "), ctx);   // ATLAS-28: the app's printed sentence is in it
  const memoId = h.newId("vm");
  await h.run(`INSERT INTO voice_memos (id,org_id,text,source,status,ai,donor_ids,read,cards,run_ids,created_by,created_by_name) VALUES (?,?,?,?,'planned','on',?,?,'[]','[]',?,?)`,
    [memoId, orgId, text, req.body && req.body.source === "speech" ? "atlas_speech" : "atlas", JSON.stringify(r.person_ids.slice(0, 50)),
     JSON.stringify({ took: {}, atlas: { steps: [], questions: [], spoke: null, onPage: h.onPage ? h.onPage.id : null, follows: h.follows || null, agent: true } }), who.id, who.name]);
  const one = r.person_ids.length === 1 ? r.person_ids[0] : null;
  const actionId = await h.log({ requestId: memoId, kind: "answer", state: "done", line, ...(one ? { donorId: one, place: "person", placeId: one, link: { tab: "donor", donorId: one } } : {}) });
  await h.run("UPDATE atlas_actions SET agent_usage=? WHERE id=? AND org_id=?", [JSON.stringify(record), actionId, orgId]);
  if (ans) await h.saveAnswer(orgId, memoId, actionId, ans);
  if (items.length) {
    await h.storeProposal(orgId, memoId, items);
    await h.log({ requestId: memoId, kind: "proposal", state: "waiting", waits: true, line: h.proposalLine(items), link: { tab: "tasks" } });
  }
  await h.finish(orgId, memoId, { totalMs: Date.now() - t0, agentCalls: usage.calls });
  return { memoId, trace: out.trace, ctx };
}

// "Who can I write to?" is a question, though the lines Atlas never crosses (inContext/hardLines.js) heard "email everyone".
// So is "Why was Rufus's gift refunded?", which heard "refund". It may be looked up first: the agent only reads, and when
// it steps aside the refusal still answers.
const mayLook = (ic, text) => !!(ic && ic.steps && ic.steps.length === 1 && ic.steps[0].refused) && (/\b(?:who|whom|which)\b[^?]*\?/i.test(text) || /^\W*(?:why|how come)\b/i.test(text));

// What a look-up that stepped aside cost, on the first line the usual path wrote.
async function keepUsage(query, orgId, requestId, usage) {
  await query(`UPDATE atlas_actions SET agent_usage=? WHERE org_id=? AND id = (SELECT id FROM atlas_actions WHERE org_id=? AND request_id=? ORDER BY created_at, id LIMIT 1) RETURNING id`,
    [JSON.stringify(usage), orgId, orgId, requestId]);
}

module.exports = { mayLook, keepUsage, answer, isTask, priorTurns };
