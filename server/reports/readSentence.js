// server/reports/readSentence.js · REPORTS-9. A SENTENCE SHE WROTE, AS A REPORT'S FILTERS.
//
//   GET  /report-builder/read?text=   ordinary code alone (shared/reportWords.js): fixed patterns over the catalogue and
//        this org's own cities, tags, funds and ways of paying. No model is asked and nothing is written, so it is the
//        same with AI off. What it could not read comes back in her words, with `more` when AI may be asked about it.
//   POST /report-builder/read {text}  the same read, then the parts it left go to the model through the AI switch
//        (aiClient.js). A POST because the switch counts the call against the org's day; it changes nothing a screen shows.
//
// What the model is given: her sentence, the names of the fields she may use, and Steward's own words for a stage or a
// status. Never a person, a gift, a number, or the org's cities, tags and funds. What it answers is checked piece by
// piece in shared/reportAsk.js and compiled like any other definition. Off, over budget, slow or broken, her answer is
// what the code read and what it could not, never an error.
"use strict";
const { aiGate, anthropicFor, recordAiFallback } = require("../ai/aiClient");
const LANE = require("../shared/reportLane");

// Reading words into fields is routing, so it is the model Atlas routes with (routes/atlas.js ATLAS_ROUTE_MODEL).
const MODEL = () => process.env.ATLAS_ROUTE_MODEL || "claude-haiku-4-5-20251001";
const READ_MS = () => Number(process.env.REPORT_READ_MS) || 10000;

let RB, RP, RW, RA;
const load = async () => { [RB, RP, RW, RA] = RB ? [RB, RP, RW, RA] : await Promise.all([import("../../shared/reportBuilder.js"), import("../../shared/reportPanel.js"), import("../../shared/reportWords.js"), import("../../shared/reportAsk.js")]); };

// kit: builderChoices.js's reads { app, ctx, ready, fieldsFor, listsOf, fundsOf, givenChoices, mayWealth }.
function mount({ app, ctx, ready, fieldsFor, listsOf, fundsOf, givenChoices, mayWealth }) {
  const { query, rbCompiler, requireAuth, wrap, whyAskLimiter } = ctx;

  // What ordinary code reads, and what it was read against.
  async function byCode(req, text) {
    await Promise.all([ready(), load()]);
    const orgId = req.user.orgId, entity = RW.aboutWhat(text), kit = await rbCompiler(orgId, []);
    const fields = fieldsFor(entity, kit.customDefs, await mayWealth(req));
    const wanted = fields.filter(f => !f.custom && RP.controlOf(entity, f) === "list" && f.type !== "types");
    const lists = await listsOf(query, orgId, kit, entity, wanted);
    for (const k of Object.keys(lists)) lists[k] = lists[k].map(x => ({ value: x.value, label: x.value }));
    if (entity === "people") {
      const [funds, methods] = await Promise.all([fundsOf(query, orgId), givenChoices(query, orgId, kit, "method")]);
      lists.gave_to_fund = funds.map(f => ({ value: f.id, label: f.name }));
      lists.gave_by_method = methods.map(m => ({ value: m.value, label: m.value }));
    }
    const out = RW.readPhrase(text, { lists: { [entity]: lists }, fields: { [entity]: fields }, today: kit.tokens.today, starters: RB.STARTERS });
    // Whatever was read must run: a definition that would not is said to be unread, never sent on.
    const runs = kit.compile(out.definition).ok;
    return { orgId, entity, kit, fields, lists, out: runs ? out : { definition: RP.newReport(entity), read: 0, none: true, unread: [text] } };
  }
  const answer = (out, more = {}) => ({ definition: out.definition, read: out.read, unread: out.unread, none: out.none, note: RW.unreadWords(out), ...more });
  const said = v => String(v || "").slice(0, 300);

  app.get("/report-builder/read", LANE.middleware, requireAuth, wrap(async (req, res) => {
    const { orgId, out } = await byCode(req, said(req.query.text));
    res.json(answer(out, { more: out.unread.length > 0 && (await aiGate(orgId)).ok }));
  }));

  app.post("/report-builder/read", whyAskLimiter, LANE.middleware, requireAuth, wrap(async (req, res) => {
    res.setHeader("X-Steward-Changed", "none");
    const text = said(req.body && req.body.text), { orgId, entity, kit, fields, lists, out } = await byCode(req, text);
    if (!out.unread.length || !(await aiGate(orgId)).ok) return res.json(answer(out));
    try {
      const today = kit.tokens.today, prompt = RA.reportReadPrompt(text, out.unread, { entity, fields, lists, today }), tool = RA.REPORT_READ_TOOL;
      const msg = await anthropicFor(orgId).messages.create({
        model: MODEL(), max_tokens: 1500, thinking: { type: "disabled" }, system: prompt.system, messages: prompt.messages,
        tools: [{ ...tool, strict: true }], tool_choice: { type: "tool", name: tool.name },
      }, { timeout: READ_MS(), maxRetries: 0 });
      const use = (msg.content || []).find(b => b.type === "tool_use" && b.name === tool.name);
      // Cut short is not an answer: a rule missing from it would be a longer list that still claims to be hers.
      if (msg.stop_reason === "max_tokens" || !use || !use.input) throw new Error("report read did not finish");
      const own = RA.listsNamed(entity, fields, use.input.pieces).filter(f => f.custom);   // her own fields' choices, only when one was named
      const all = own.length ? { ...lists, ...(await listsOf(query, orgId, kit, entity, own)) } : lists;
      return res.json(answer(RA.addPieces(text, out, use.input.pieces, { entity, fields, lists: all, today, compiles: d => kit.compile(d).ok })));
    } catch (e) {
      await recordAiFallback(orgId, "report_read", e);
      return res.json(answer(out));
    }
  }));
}

module.exports = { mount };
