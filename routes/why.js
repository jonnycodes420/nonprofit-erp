// routes/why.js — WHY-1. Ask Steward why, and who to call tomorrow.
//
// One question in, one answer out, in the shape shared/whyShape.js describes.
// The FACTS are why.js's (deterministic, on the org's own data). The SENTENCE
// is the template's, or the model's when AI is on and the sentence passes the
// number check: every number in it must be one Steward computed, or the
// template is shown instead. The model is reached only through aiClient.js.
//
// Nothing here sends, texts or charges anybody. The step an answer recommends
// is taken by a person, through the routes that already exist (a Thread step,
// a journey, Log a conversation).
//
// THE QUESTION LOG. Every question asked here, typed or tapped, is written to
// HELP-1's question_log: the question text only (never a donor's data, never
// the answer), with whether Steward could answer it. Super-admin reads the
// unanswered ones grouped by topic; that list is the roadmap.
const { recordAiFallback } = require("../server/ai/aiClient");   // AGENT-3: no silent fallbacks
const express = require("express");
const WHY = require("../server/ai/why");
const ER = require("../server/erasure/erased");   // SAFE-7 item 3: an erased person is answered with the erasure only
const { NOT_ERASED } = require("../shared/numbers/pickable");   // SAFE-7 item 4: no name finds an erased person
const AW = require("../server/ai/appealWhy");
const P = require("../server/wealth/prospect");
const RR = require("../server/auth/roleRules");
const GR = require("../server/groups/groups");
const FS = require("../server/figures");
const lapseRule = require("../shared/numbers/lapseRule");   // FIX-51: the one lapse rule
const NUMBERS = require("../shared/numbers");   // NUMBERS-4: one home for every giving number
const { endOnName } = require("../shared/endOnName.js");   // POLISH-12: a name ending in "Inc." takes no second period

const routers = { r0: express.Router() };
// POLISH-1: the conversation answer, for the Agent's read (set by mount).
const exported = {};
// ASK-3: money and small numbers in the words of a list answer.
const fmtUsd = c => "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const firstName = n => String(n || "").trim().split(/\s+/)[0] || "them";
const spellN = n => (["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"][n] || String(n));


function mount(ctx) {
const BD = require("../server/atlas/budgetDoor");   // FIX-63 item 3: the day's AI budget
const { whyAskLimiter, AGENT_MODEL, aiGate, anthropicFor, computeDriftForDonors, computeRetentionRate, orgTime, orgToday, orgTz, query, requireAuth, run, wrap } = ctx;
const app = routers.r0;
let S = null, SMm = null;
const shape = async () => (S = S || await import("../shared/whyShape.js"));
const showMod = async () => (SMm = SMm || await import("../shared/showMe.js"));
let AGm = null;
const guide = async () => (AGm = AGm || await import("../shared/askGuide.js"));

// ASK-2: the org is kept with the question, so the box's suggestions are the
// org's own most-asked questions and never another organisation's.
// HARDEN-1: POST /ask/preview answers exactly as /ask does and writes nothing.
// The prod smoke after each deploy asks one real question through it, so the
// one write the Ask path makes (this log) is skipped inside a preview.
const { AsyncLocalStorage } = require("async_hooks");
const ASK_PREVIEW = new AsyncLocalStorage();
async function logQuestion(orgId, text, topic, answered) {
  if (ASK_PREVIEW.getStore()) return;
  await run(`INSERT INTO question_log (surface, question, topic, answered, org_id) VALUES ('why', ?, ?, ?, ?)`,
    [String(text).slice(0, 1000), topic, !!answered, orgId || null]).catch(() => {});
}

// A typed question that names a campaign or a person: matched against the
// org's own names, longest first, so "Spring Appeal 2026" beats "Spring".
const stripYear = n => String(n || "").replace(/\b(19|20)\d{2}\b/g, "").replace(/\s+/g, " ").trim().toLowerCase();
async function campaignNamedIn(orgId, text) {
  const s = String(text || "").toLowerCase();
  const rows = await query(`SELECT id, name, start_date::text AS start_date FROM campaigns WHERE org_id = ? AND sent_at IS NULL
      AND COALESCE(subject,'') = '' ORDER BY start_date DESC NULLS LAST`, [orgId]);
  const exact = rows.filter(c => s.includes(String(c.name).toLowerCase())).sort((a, b) => b.name.length - a.name.length)[0];
  if (exact) return exact;
  return rows.find(c => stripYear(c.name).length > 2 && s.includes(stripYear(c.name))) || null;
}
async function donorNamedIn(orgId, text) {
  const [d] = await query(`SELECT id, name FROM donors WHERE org_id = ? AND deleted_at IS NULL AND erased_at IS NULL AND LENGTH(name) > 3
      AND POSITION(LOWER(name) IN LOWER(?)) > 0 ORDER BY LENGTH(name) DESC LIMIT 1`, [orgId, String(text || "")]);
  return d || null;
}

// The facts the sentence may use: the question's own facts (which name at
// most the first person on the list) and the reasons' labels and sums. Nothing
// else reaches the model, and nothing else passes the number check.
function sentenceFacts(a) {
  return {
    ...a.facts,
    reasons: (a.reasons || []).map(r => ({ label: r.label, cents: r.cents, count: r.count })),
  };
}

async function writeSentence(orgId, questionText, a, Sx) {
  const template = Sx.templateSentence(a.key, a.facts);
  const gate = await BD.readGate({ user: { orgId } }, { query, aiGate });
  if (!gate.ok) return { sentence: template, source: "template", template, aiOff: gate.reason === "ai_disabled" };
  const facts = sentenceFacts(a);
  try {
    // ASK-3: one sentence needs no thinking. With the model's default thinking
    // on, the 200 tokens went to thinking and the sentence came back cut off
    // mid-word ("…strong room to give and") or empty. A reply that did not
    // finish is never shown.
    const out = await anthropicFor(orgId).messages.create({
      model: AGENT_MODEL, max_tokens: 300, thinking: { type: "disabled" },
      messages: [{ role: "user", content: Sx.sentencePrompt(questionText, facts) }],
    });
    if (out.stop_reason && out.stop_reason !== "end_turn") { recordAiFallback(orgId, "ask.sentence", "unfinished"); return { sentence: template, source: "template", template, aiOff: false, refused: "unfinished" }; }
    const text = (out.content || []).filter(b => b.type === "text").map(b => b.text).join(" ").replace(/\s+/g, " ").trim();
    const G = await guide();
    // ASK-3: complete, plain, about the donor's world, and every number Steward's own.
    // ATLAS-6: and every amount and date in it is one the facts carry (a real $2,500 in the wrong month is refused).
    const grounded = text ? require("../server/atlas/grounded").groundedIn(text, require("../server/atlas/grounded").factsOf(facts)).ok : false;
    if (text && Sx.sentencePasses(text, facts) && G.sentenceIsPlain(text) && grounded) return { sentence: text, source: "ai", template, aiOff: false };
    const refused = !text ? "empty" : !Sx.sentencePasses(text, facts) ? "numbers" : !grounded ? "dates" : "plain";
    recordAiFallback(orgId, "ask.sentence", refused);
    return { sentence: template, source: "template", template, aiOff: false, refused };
  } catch (e) {
    recordAiFallback(orgId, "ask.sentence", e);
    return { sentence: template, source: "template", template, aiOff: e && e.code === "ai_off" && e.reason !== "ai_limit" };
  }
}

// What the client is given for a reason: never the rows themselves (they open
// through the figure source, paged, the same way every number opens).
function publicReason(r, params) {
  return { key: r.key, label: r.label, cents: r.cents, count: r.count, measure: r.measure, definition: r.definition,
    source: { key: "why", params: { ...params, part: r.key } } };
}

// GET /why/questions — the one-tap questions for Home: "Who should I call
// tomorrow?" and the org's most recent campaign that has a year to compare.
app.get("/why/questions", requireAuth, wrap(async (req, res) => {
  const Sx = await shape();
  const c = await WHY.defaultCampaign(req.user.orgId);
  const taps = [{ key: "call", text: Sx.QUESTIONS.find(q => q.key === "call").ask() }];
  if (c) taps.push({ key: "appeal", campaign: c.id, text: Sx.QUESTIONS.find(q => q.key === "appeal").ask(c.name) });
  // PROSPECT-1 — the eighth question is a one-tap for admins and major gifts staff, and nobody else.
  const mg = await P.canSee(req.user.userId, req.user.orgId);
  if (mg) taps.push({ key: "more", text: Sx.QUESTIONS.find(q => q.key === "more").ask() });
  res.json({ taps, all: Sx.QUESTIONS.filter(q => mg || !q.restricted).map(q => ({ key: q.key, needs: q.needs, text: q.ask() })) });
}));

// GET /donors/:id/journey-suggestion — WHY-1 Part 7. The journey the donor's
// rail suggests, chosen from simple facts on their record, first that fits:
//   monthly        an active recurring gift              -> Monthly giver
//   lapsed         past their usual gap (drift.js: drifting or lapsed), or
//                  marked lapsed                          -> Welcome back
//   first year     their first gift in the last 365 days  -> New donor, first year
//   major prospect generosity score 80 or more            -> Major donor
//   recently met   a meeting logged in the last 30 days   -> Major donor
// Only a journey the org has (by its catalogue key, not archived) is offered.
// Read-only; starting it is POST /journeys/:id/apply, a person's choice.
const SUGGEST_ORDER = [["monthly", "monthly_giver"], ["lapsed", "welcome_back"], ["firstYear", "new_donor_first_year"],
  ["major", "major_donor"], ["met", "major_donor"]];
const SUGGEST_WHY = {
  monthly: "They give every month.",
  lapsed: "They are past their usual gap between gifts.",
  firstYear: "Their first gift was this past year.",
  major: "Their giving puts them among your most generous.",
  met: "You met them in the last month.",
};
app.get("/donors/:id/journey-suggestion", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const d = await require("../server/core/personHas").live(orgId, req.params.id);
  if (!d) return res.status(404).json({ error: "Donor not found" });
  const today = orgToday(await orgTz(orgId));
  // FIX-92 item 3: Welcome back and Major donor end in an ask, so somebody who may not be asked today isn't offered them (Ask why's rule)
  const noAsk = d.deceased === true || d.do_not_contact === true || d.do_not_solicit === true || (await require("../shared/numbers/mayAsk").holdsFor(query, orgId, [d.id], today)).has(d.id);
  const [[sub], [first], score, [met]] = await Promise.all([
    require("../server/core/personHas").read("money.plans", orgId, d.id, () => query(`SELECT 1 AS y FROM recurring_subscriptions WHERE org_id = ? AND donor_id = ? AND status IN ('active','past_due','recovering','recovered') LIMIT 1`, [orgId, d.id])),
    query(`SELECT MIN(LEFT(date,10)) AS first FROM gifts WHERE org_id = ? AND donor_id = ? AND ${require("../shared/numbers/money").GIFT("gifts")}`, [orgId, d.id]),
    require("../server/core/personHas").scores(orgId, d.id),
    query(`SELECT 1 AS y FROM interactions WHERE org_id = ? AND donor_id = ? AND type = 'meeting' AND LEFT(date,10) >= ? LIMIT 1`, [orgId, d.id, orgTime.addDays(today, -30)]),
  ]);
  let drift = null;
  try { const { map } = await computeDriftForDonors(orgId, { donorIds: [d.id] }); drift = map.get(d.id) || null; } catch { drift = null; }
  const facts = {
    monthly: !!sub,
    lapsed: d.stage === "lapsed" || !!(drift && (drift.state === "drifting" || drift.state === "lapsed")),
    firstYear: !!(first && first.first && first.first >= orgTime.addDays(today, -365)),
    major: !!(score && Number(score.generosity) >= 80),
    met: !!met,
  };
  const journeys = await require("../server/orgs/orgFacts").rows(orgId, ["cultivation_templates"], `SELECT id, name, preset_key, steps FROM cultivation_templates
     WHERE org_id = ? AND archived_at IS NULL AND preset_key IS NOT NULL ORDER BY created_at`, [orgId]);
  const J = await import("../shared/journeyShape.js");
  for (const [fact, key] of SUGGEST_ORDER) {
    if (!facts[fact] || (noAsk && ["welcome_back", "major_donor"].includes(key))) continue;
    const j = journeys.find(x => x.preset_key === key && x.id !== String(req.query.exclude || ""));
    if (!j) continue;
    const steps = (typeof j.steps === "string" ? JSON.parse(j.steps) : j.steps) || [];
    let prev = null;
    const shaped = steps.map(st => { const r = J.resolveTiming(st, prev); prev = r.offsetDays; return { label: st.label, offsetDays: r.offsetDays, when: J.timingWord(r.timing, r.offsetDays) }; });
    return res.json({ suggestion: { journeyId: j.id, name: j.name, why: SUGGEST_WHY[fact], fact, steps: shaped.slice(0, 3), total: shaped.length } });
  }
  res.json({ suggestion: null });
}));

// ── PARITY-4 Part 3 · SHOW ME ───────────────────────────────────────────────
// A "show me" or "who" question answered with a LIST. The question becomes a
// filter spec (shared/showMe.js): the model fills a form whose fields are the
// donor list's own filters, or with AI off the templates read it. Either way
// checkSpec refuses anything outside groups.js RULE_KEYS ("Steward can't
// filter by that yet"); the list is buildDonorFilter's, so it is the same rows
// the Donors list, its export and a Group saved from it show. Nothing is
// written but the question log.
async function showMe(req, res, typed, preset = null) {
  const SM = await showMod();
  const orgId = req.user.orgId;
  const today = orgToday(await orgTz(orgId));
  const [events, campaigns] = await Promise.all([
    query(`SELECT id, name, date::text AS date FROM events WHERE org_id = ? ORDER BY date DESC NULLS LAST LIMIT 200`, [orgId]),
    query(`SELECT id, name, start_date::text AS "startDate" FROM campaigns WHERE org_id = ? ORDER BY start_date DESC NULLS LAST LIMIT 200`, [orgId]),
  ]);
  const ctx = { today, events, campaigns, fyStartMonth: (await require("../server/atlas/thisYear").yearCtx(query, orgId)).fyStartMonth };   // ATLAS-23 item 3
  let spec = preset, specSource = "template", aiOff = false;
  // HARDEN-1: a question the donor list's own filters read in full (preset)
  // is answered from them exactly; the model is not asked.
  const gate = preset ? { ok: false, reason: null } : await BD.readGate(req, { query, aiGate });
  if (gate.ok) {
    try {
      const out = await anthropicFor(orgId).messages.create({
        model: AGENT_MODEL, max_tokens: 600, tools: [SM.specTool()], tool_choice: { type: "tool", name: "filter_spec" },
        messages: [{ role: "user", content: SM.specPrompt(typed, ctx) }],
      });
      spec = SM.readToolSpec(out.content);
      if (spec) specSource = "ai";
    } catch (e) {
      // FIX-29: the templates read it instead, and the failure is logged (a
      // rejected schema hid here for two days).
      spec = null; aiOff = !!(e && e.code === "ai_off" && e.reason !== "ai_limit");
      recordAiFallback(orgId, "ask.show_me", e);
    }
  } else aiOff = gate.reason === "ai_disabled";
  if (!spec) spec = SM.templateSpec(typed, ctx);
  const refuse = async what => {
    const q = await tryQuery(req, typed);
    if (q && q.answer) return res.json(q.answer);
    await logQuestion(req.user.orgId, typed, "show me", false);
    return res.json({ answered: false, kind: "list", refused: true, sentence: SM.refusalSentence(what), specSource, aiOff, question: { key: "show", text: typed } });
  };
  const chk = SM.checkSpec(spec, { normalizeRules: GR.normalizeRules, ruleKeys: GR.RULE_KEYS, events, campaigns });
  if (!chk.ok) return refuse(chk.refused);
  const f = await GR.buildDonorFilter(orgId, chk.rules);
  if (f.badRole || f.badStatus) return refuse("a value Steward does not know");
  const [rows, [cnt]] = await Promise.all([
    query(`SELECT id, name, city, total_giving, last_gift_date FROM donors WHERE ${f.whereSql} ORDER BY ${f.orderBy} LIMIT 50`, f.params),
    query(`SELECT COUNT(*)::int AS c FROM donors WHERE ${f.whereSql}`, f.params),
  ]);
  await logQuestion(req.user.orgId, typed, "show me", true);
  // ATLAS-24 item 3: people, not records, and the window's money when the filters name one (server/atlas/showMePeople.js).
  const SP = await require("../server/atlas/showMePeople").people(req, { query, orgId, whereSql: f.whereSql, params: f.params, rows, count: Number(cnt.c) || 0,
    rules: chk.rules, words: SM.filterWords(chk.rules, ctx), today: ctx.today });
  const count = SP.count;
  // FIX-27 Part 2b · "and what should I ask them?" Each person carries the
  // suggested ask from their own gifts (engagement.suggestedAsk, the profile's
  // own) and, for a viewer allowed to see it, their Room to give word. The
  // step is planning the ask; nothing is sent.
  const asking = !!(spec.withAsk || chk.rules.noAsk);
  let asks = new Map(), room = new Map(), maySee = false;
  if (asking && rows.length) {
    const E = require("../server/insights/engagement");
    maySee = await P.canSee(req.user.userId, req.user.orgId);
    if (maySee) RR.took(req, "majorGifts");
    const ids = rows.map(r => r.id);
    const screens = maySee ? await P.latestScreening(orgId, ids) : new Map();
    const [askList, rtg] = await Promise.all([
      Promise.all(ids.map(id => E.suggestedAsk(query, orgId, id, maySee ? { screening: screens.get(id) || null } : {}).catch(() => null))),
      maySee ? P.roomToGive(orgId, ids) : Promise.resolve(new Map()),
    ]);
    ids.forEach((id, i) => asks.set(id, askList[i]));
    room = rtg;
  }
  const RTW = asking && maySee ? await import("../shared/roomToGive.js") : null;
  res.json({
    withAsk: asking,
    askStep: asking ? { label: "Plan the ask", dueIn: 14, sentence: "Planning an ask adds a step to that person's Thread, due in two weeks. Nothing is sent." } : null,
    answered: true, kind: "list", question: { key: "show", text: typed }, specSource, aiOff,
    rules: chk.rules, words: SM.filterWords(chk.rules, ctx),
    sentence: SM.listSentence(count, SP.people.map(p => p.name), SM.filterWords(chk.rules, ctx)) + (SP.doubled ? ` They are filed as ${SP.records.toLocaleString("en-US")} records: some look like one person filed more than once (possible duplicates, merge? in Data Health).` : ""),
    // FIX-44: the same people every other Ask answer carries, so a list
    // answer names its people wherever an answer is read (issue #209).
    // ATLAS-24 item 3: each person once, with the window's money when the filters name one.
    people: SP.people, peopleCount: count, records: SP.records, ...(SP.window ? { window: SP.window } : {}),
    count, countSource: { key: "show-me", params: { rules: JSON.stringify(chk.rules) } },
    countDefinition: `Everyone on file these filters find today, the same rows the Donors list shows for them, each person once (one name and one email, or a pair in Data Health, is one person)${SP.window ? `; each amount is what they gave ${SP.window.words}, refunds taken off` : ""}.`,
    groupSentence: GR.rulesSentence(chk.rules),
    rows: rows.map(r => {
      const a = asks.get(r.id), w = room.get(r.id);
      return { donorId: r.id, name: r.name, city: r.city || "", cents: Math.round(Number(r.total_giving || 0) * 100), lastGift: r.last_gift_date || null,
        ...(asking ? { ask: a && !a.noAsk ? { cents: a.askCents, sentence: a.sentence } : null, ...(a && a.noAsk ? { askHold: a.sentence } : {}) } : {}),
        ...(asking && RTW && w ? { room: { word: w.word, label: RTW.LABELS[w.word] || w.word } } : {}) };
    }),
  });
}

// POST /why/ask — { text } typed, or { key, campaign?, donor? } tapped.
// Writes the question to the log and nothing else.
async function whyAskHandler(req, res) {
  const Sx = await shape();
  const orgId = req.user.orgId;
  const body = req.body || {};
  const typed = String(body.text || "").trim().slice(0, 500);
  // PARITY-4: a list question: "show me…", "donors who…", or a "who"
  // question none of the eight takes.
  if (typed && !body.key) {
    const SM = await showMod();
    if (body.mode === "show" || SM.listFirst(typed) || (!Sx.matchQuestion(typed) && SM.isShowMe(typed))) return showMe(req, res, typed);
  }
  let key = Sx.QUESTION_KEYS.includes(body.key) ? body.key : (typed ? Sx.matchQuestion(typed) : null);
  let campaign = body.campaign ? String(body.campaign) : null, donor = body.donor ? String(body.donor) : null;
  if (key === "appeal" && !campaign) campaign = (typed && (await campaignNamedIn(orgId, typed)) || await WHY.defaultCampaign(orgId) || {}).id || null;
  if (key === "stopped" && !donor && typed) donor = ((await donorNamedIn(orgId, typed)) || {}).id || null;
  if (key === "appeal" && !campaign) key = null;
  if (key === "stopped" && !donor) key = null;
  // PROSPECT-1 — room to give is for admins and major gifts staff. Anyone else
  // who types the question is told plainly, and nothing about anybody is shown.
  if (key === "more" && !(await P.canSee(req.user.userId, req.user.orgId))) {
    await logQuestion(req.user.orgId, typed || "Who could give more?", "more", false);
    return res.status(403).json({ error: "major_gifts_only", answered: false,
      sentence: "Room to give is for admins and staff with the major gifts permission.", question: { text: typed } });
  }

  // The text that is logged: what she typed, or the tapped question's words
  // with the subject left generic (a donor's name is donor data).
  const logged = typed || Sx.QUESTIONS.find(q => q.key === body.key)?.ask() || "(empty)";
  if (!key) {
    const q = typed ? await tryQuery(req, typed) : null;
    if (q && q.answer) return res.json(q.answer);
    await logQuestion(req.user.orgId, logged, "not covered", false);
    return res.json({ answered: false, sentence: Sx.CANT_ANSWER, question: { text: typed } });
  }
  const a = await WHY.answer(orgId, key, { campaign, donor, user: req.user.userId }, { computeDriftForDonors });
  if (!a) {
    await logQuestion(req.user.orgId, logged, key, false);
    return res.json({ answered: false, sentence: Sx.CANT_ANSWER, question: { text: typed } });
  }
  a.key = key;
  if (key === "more") RR.took(req, "majorGifts");
  await logQuestion(req.user.orgId, logged, key, true);
  const params = { q: key, ...(campaign ? { campaign } : {}), ...(donor ? { donor } : {}), ...(key === "call" ? { user: req.user.userId } : {}) };
  const G = await guide();
  const canSeeMore = await P.canSee(req.user.userId, req.user.orgId);
  // ASK-3: one part of the appeal's breakdown ("Who are the 11 who haven't
  // given?"): the same reason, its own people, the template sentence only.
  const partKey = key === "appeal" && body.part ? String(body.part) : null;
  if (partKey) {
    const r = (a.reasons || []).find(x => x.key === partKey);
    if (!r || !a.compare) return res.json({ answered: false, sentence: Sx.CANT_ANSWER, question: { text: typed } });
    const by = new Map();
    for (const x of r.rows) {
      const p = by.get(x.donor_id) || { donorId: x.donor_id, name: x.name, cents: 0, reason: x.detail || "" };
      p.cents += Math.abs(Math.round(Number(x.amount || 0) * 100)); by.set(x.donor_id, p);
    }
    const who = [...by.values()].sort((m, n) => Math.abs(n.cents) - Math.abs(m.cents) || m.name.localeCompare(n.name));
    const text = Sx.partSentence(partKey, { count: r.count, cents: r.cents, campaignName: a.campaign.name, compareName: a.compare.name });
    const answer = {
      answered: true, part: partKey, question: { key, text: typed || G.partQuestion(partKey, r.count) }, campaign: a.campaign, compare: a.compare, donor: null,
      sentence: text, sentenceSource: "template", template: text, aiOff: false,
      reasons: [publicReason(r, params)], who: who.slice(0, 50),
      step: who.length ? { kind: "plan", label: `Plan calls to the top ${Math.min(5, who.length) === 5 ? "five" : Math.min(5, who.length)}`,
        items: who.slice(0, 5).map(p => ({ donorId: p.donorId, name: p.name, label: "Call" })), dueIn: 1, due: orgTime.addDays(orgToday(await orgTz(orgId)), 1) } : null,
      cantSee: a.cantSee || null,
    };
    return res.json({ ...answer, followUps: G.followUpsFor(answer, { canSeeMore }) });
  }
  const qText = typed || Sx.QUESTIONS.find(q => q.key === key).ask(a.campaign?.name || a.donor?.name);
  // ASK-4 HARDENING: the model writes the sentence for the question these
  // facts answer, never for her words, so it cannot stretch the facts to fit
  // a question they do not answer ("came to the gala AND volunteered").
  const answered = Sx.QUESTIONS.find(q => q.key === key).ask(a.campaign?.name || a.donor?.name);
  // ATLAS-15 item 6: retention is the Reports figure with its definition, never a rate of the Why engine's own, and
  // under 10 people in either year it is too small to call a trend (server/atlas/homeAsk.js, retentionAsk.js).
  const rs = key === "retention" ? await require("../server/atlas/homeAsk").retentionSentence(req, query) : null;
  if (rs && rs.small) for (const r of a.reasons || []) r.phrase = require("../server/atlas/homeAsk").dropRate(r.phrase);
  const s = rs ? { sentence: rs.line, source: "template", template: rs.line, aiOff: false } : await writeSentence(orgId, answered, a, Sx);
  const today = orgToday(await orgTz(orgId));
  const step = a.step ? { ...a.step, due: orgTime.addDays(today, a.step.dueIn || 1),
    ...(a.step.fallback ? { fallback: { ...a.step.fallback, due: orgTime.addDays(today, a.step.fallback.dueIn || 1) } } : {}) } : null;
  const out = {
    answered: true, question: { key, text: qText }, campaign: a.campaign || null, compare: a.compare || null, donor: a.donor || null,
    sentence: s.sentence, sentenceSource: s.source, template: s.template, aiOff: !!s.aiOff,
    reasons: (a.reasons || []).map(r => publicReason(r, params)),
    who: a.who || [], step, cantSee: a.cantSee || null,
    alsoSteps: (a.alsoSteps || []).map(x => ({ ...x, due: orgTime.addDays(today, x.dueIn || 7),
      ...(x.fallback ? { fallback: { ...x.fallback, due: orgTime.addDays(today, x.fallback.dueIn || 7) } } : {}) })),
  };
  res.json({ ...out, followUps: G.followUpsFor(out, { canSeeMore }) });
}
app.post("/why/ask", whyAskLimiter, requireAuth, wrap(whyAskHandler));

// ── ASK-2 · ASK ANYTHING ABOUT YOUR OWN FILE ───────────────────────────────
// POST /ask { text, previous?, scope? } or { plan } (a pinned answer, re-run).
// The question becomes a typed plan (shared/askCatalog.js): a follow-up on the
// last plan, the templates, or (AI on) the model's form. Steward validates it
// and runs it (askEngine.js). A why or who question goes to Ask why and Show
// me unchanged. Anything outside the catalog is refused in one sentence and
// logged. Nothing is written but the question log.
let ACm = null;
const askCat = async () => (ACm = ACm || await import("../shared/askCatalog.js"));
const AE = require("../server/ai/askEngine");
const AQ = require("../server/ai/askQuery");
// DEPLOY-1: the Ask modules are loaded before the process says it is ready.
require("../server/jobs/bootGate").need("ask", Promise.all([askCat(), shape(), showMod(), guide()]));

// ── ASK-4 · ANY QUESTION ABOUT THE ORG'S OWN RECORDS ───────────────────────
// When the catalog of ASK-2 and the eight why questions cannot take a
// question, and AI is on, the model fills askQuery.js's query form (any record
// the org keeps, any field of it). Steward validates it, runs it read-only and
// org-scoped, and writes the sentence itself: every number in it is a figure
// with the source "query", which opens the same rows. Nothing is written but
// the question log.
// ERASE-2: the record a sentence names. An erased person's gift is said as what it is, never as a name.
const nameSaid = r => (r.erased ? require("../shared/numbers/giftPerson").ANON_GIFT_SAID : r.name);
const qsrc = (plan, cell) => ({ key: "query", params: { plan: JSON.stringify(plan), cell } });
function queryAnswerShape(plan, r) {
  const E = AQ.ENTITIES[plan.entity];
  const m = plan.measure;
  const fd = m.field ? E.fields[m.field] : null;
  const isMoney = fd ? fd.type === "money" : false;
  // FLOWS-15 item 3: the headline's unit is its field's (money, a date, or a count), never guessed later.
  const kindOf = require("../shared/numbers/answerUnit").unitOfField(fd);
  const words = AQ.queryWords(plan);
  const conds = words.split(" · ").slice(1).join(" · ");
  const defn = `${words}. Counted from the org's own records, read today.`;
  const fig = (value, cell, label) => ({ value: value == null ? 0 : value, kind: kindOf, label, definition: defn, source: qsrc(plan, cell) });
  const countFig = (n, cell, label) => ({ value: n, kind: "count", label, definition: defn, source: qsrc({ ...plan, measure: { fn: m.fn === "count_people" ? "count_people" : "count", field: null } }, cell) });
  const figures = {};
  const parts = [];
  const noun = m.fn === "count_people" ? (r.value === 1 ? "person" : "people") : (r.value === 1 ? E.label : E.plural);
  const tail = conds ? ` (${conds})` : "";
  if (plan.groupBy && r.groups && r.groups.length) {
    // The sentence names the LARGEST group (or the smallest, when asked), never
    // simply the first row of a calendar-ordered breakdown.
    const pick = r.groups.reduce((b, g, i) => ((plan.sort && plan.sort.dir === "asc" ? Number(g.value) < Number(r.groups[b].value) : Number(g.value) > Number(r.groups[b].value)) ? i : b), 0);
    figures.value = fig(r.value, "value", words);
    figures.group0 = fig(r.groups[pick].value, "g" + pick, `${r.groups[pick].key}`);
    const gl = plan.groupBy.bucket || E.fields[plan.groupBy.field].label;
    parts.push(m.fn === "sum" ? "" : "", { fig: "value" }, m.fn === "sum" ? ` in all${tail}; ` : ` ${noun}${tail}; `,
      `${r.groups[pick].key} ${plan.sort && plan.sort.dir === "asc" ? "is lowest at" : "leads with"} `, { fig: "group0" }, `, of ${r.groups.length} ${r.groups.length === 1 ? gl : gl === "fund" ? "funds" : gl + "s"}.`);
  } else if (["min", "max"].includes(m.fn)) {
    const top = (r.list || [])[0];
    figures.value = fig(r.value, "value", words);
    parts.push(`The ${kindOf === "date" ? (m.fn === "max" ? "latest" : "earliest") : m.fn === "max" ? "largest" : "smallest"} ${fd.label} is `, { fig: "value" },
      top ? `, ${nameSaid(top)}${top.date && kindOf !== "date" ? ` on ${AQ.dayWords(String(top.date).slice(0, 10))}` : ""}${tail}.` : `${tail}.`);
  } else if (m.fn === "sum") {
    figures.value = fig(r.value, "value", words);
    figures.n = countFig(r.rows, "value", `${E.plural} counted`);
    parts.push({ fig: "value" }, fd.type === "money" ? " in " : ` ${fd.label} across `, { fig: "n" }, ` ${r.rows === 1 ? E.label : E.plural}${tail}.`);
  } else if (m.fn === "avg") {
    figures.value = { ...fig(r.value == null ? 0 : Math.round(r.value * 100) / 100, "value", words), kind: isMoney ? "money" : "count" };
    figures.n = countFig(r.rows, "value", `${E.plural} counted`);
    parts.push(`The average ${fd.label} is `, { fig: "value" }, " across ", { fig: "n" }, ` ${r.rows === 1 ? E.label : E.plural}${tail}.`);
  } else {
    figures.value = { ...fig(r.value, "value", words), kind: "count" };
    parts.push({ fig: "value" }, ` ${noun}${tail ? (r.value === 1 ? " matches" : " match") + tail : " on file"}`,
      r.list && r.list[0] && plan.list ? `; ${nameSaid(r.list[0])} first.` : ".");
  }
  const table = plan.groupBy && r.groups ? {
    dimension: plan.groupBy.bucket ? plan.groupBy.bucket : E.fields[plan.groupBy.field].label, compareLabel: null,
    valueLabel: m.fn === "sum" ? `Total ${fd.label}` : m.fn === "count_people" ? "People" : m.fn === "avg" ? `Average ${fd.label}` : E.plural.charAt(0).toUpperCase() + E.plural.slice(1),
    rows: r.groups.map((g, i) => ({ label: g.key, value: { ...fig(g.value, "g" + i, g.key), kind: m.fn === "avg" || m.fn === "sum" ? kindOf : "count" }, compare: null, i })),
  } : null;
  const personRows = (r.list || []).filter(x => x.donor_id);
  const people = personRows.length ? personRows.map(x => ({ donorId: x.donor_id, name: x.name, cents: Math.round(Number(x.amount || 0) * 100) })) : null;
  const recordTable = !people && r.list && r.list.length ? { dimension: E.label, compareLabel: null, valueLabel: E.row.amount !== "NULL::numeric" ? "Amount" : "Date",
    rows: r.list.map((x, i) => ({ label: `${x.name}${x.detail ? ` · ${x.detail}` : ""}`, value: { value: x.amount != null ? Number(x.amount) : 0, kind: x.amount != null && E.amountKind !== "count" ? "money" : "count",
      label: x.name, definition: "This one record.", source: qsrc(plan, "value") }, compare: null, i })) } : null;
  const steps = [];
  if (people && people.length) steps.push({ kind: "plan", label: `Plan calls to the top ${Math.min(5, people.length) === 5 ? "five" : Math.min(5, people.length)}`,
    items: people.slice(0, 5).map(p => ({ donorId: p.donorId, name: p.name, label: "Call" })), dueIn: 1 });
  // The plain sentence (logs, the follow-up box, screen readers) carries the
  // same numbers the figures draw.
  const plainNum = k => { const g = figures[k]; if (!g) return ""; if (g.kind === "date") return AQ.dayWords(String(g.value || "").slice(0, 10)); const v = Number(g.value) || 0;
    return g.kind === "money" ? "$" + v.toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 }) : v.toLocaleString("en-US", { maximumFractionDigits: 2 }); };
  return { answered: true, kind: "answer", plan: null, qplan: plan, planWords: words, sentence: parts.map(x => (typeof x === "string" ? x : plainNum(x.fig))).join(""),
    sentenceParts: parts.filter(x => x !== ""), figures, parts: null, table: table || recordTable, chart: table && plan.groupBy.bucket ? "bars" : null,
    // FLOWS-15 item 3 (W-1116-Atlas-01X): how many PEOPLE, never the headline's money or date
    // (shared/numbers/answerUnit.js). A lifetime-giving sum of $6,523 is about 1 person, not 6,523.
    people, peopleCount: people ? require("../shared/numbers/answerUnit").peopleCountOf({ fn: m.fn, entity: plan.entity, value: r.value, rows: r.rows, listed: people.length }) : null,
    peopleSource: people ? qsrc(plan.entity === "people" ? plan : { ...plan, measure: { fn: "count_people", field: null } }, "value") : null,
    counted: `${words}. Steward read this from your own records and wrote nothing.`, steps };
}


function scoped(plan, scope, C) {
  if (!plan || !scope) return plan;
  const m = C.METRICS[plan.metric];
  if (!m || m.base !== "gifts") return plan;
  const f = { ...(plan.filters || {}) };
  if (scope.campaign && !f.campaign && !f.event) f.campaign = String(scope.campaign);
  if (scope.donor && !f.donor) f.donor = String(scope.donor);
  // A question asked on a campaign's page or a person's record means all of
  // it unless it names a period; on the calendar, the dates on screen.
  if (!plan.period && (scope.campaign || scope.donor)) plan = { ...plan, period: { kind: "all_time" } };
  if (!plan.period && scope.from && scope.to) plan = { ...plan, period: { kind: "custom", from: String(scope.from), to: String(scope.to) } };
  return Object.keys(f).length ? { ...plan, filters: f } : plan;
}

// FIX-49 · WHAT ONE PERSON GAVE, IN THE PERIOD THEY SAID. "How much has
// Margaret given this year?" was answered as all time, from gift rows only,
// so a person whose history came from an old system read "$0 in all". The
// period is read from the question; "this year" is the org's own year
// (askCatalog resolvePeriod), the profile's This year.
function personPeriod(C, typed, ctx) {
  return (typed ? C.periodIn(typed, ctx) : null) || { kind: "all_time" };
}
// One person's amount is the profile's own figure: Lifetime (imported history
// included) for all time, the profile's "Given" source for a period.
async function personFigure(orgId, plan, ctx, C, a) {
  const f = plan.filters || {};
  if (plan.metric !== "raised" || !f.donor || Object.keys(f).length !== 1 || !a.value) return;
  const r = C.resolvePeriod(plan.period, ctx);
  const src = plan.period && plan.period.kind === "all_time"
    ? { key: "donor-lifetime", params: { donor: f.donor } }
    : { key: "donor-gifts-between", params: { donor: f.donor, from: r.from, to: r.to } };
  const v = await FS.figureValue(orgId, src, {});
  a.value = { ...a.value, value: (v.cents || 0) / 100, cents: v.cents || 0, source: src,
    definition: src.key === "donor-lifetime"
      ? "Their Lifetime, the same figure as on their profile, with any history from your old system included."
      : "Every gift they gave in the period, refunds taken off, the same figure as on their profile." };
}

async function askAnswer(orgId, plan, ctx, C) {
  const a = await AE.runPlan(orgId, plan, ctx, { computeRetentionRate, computeDriftForDonors });
  await personFigure(orgId, plan, ctx, C, a);
  if (plan.also) {
    const b = await AE.runPlan(orgId, { kind: "metric", metric: plan.also, period: { kind: "today" } }, ctx, { computeRetentionRate, computeDriftForDonors });
    a.also = b; a.alsoFig = b.value;
  }
  const s = C.answerSentence(a, plan, ctx);
  // ATLAS-26 item 2: the count is the screen's (records); the list is people, and says so when the two differ.
  const once = a.people && !plan.top ? require("../server/atlas/onePerson").note({ records: a.peopleRecords, people: a.peopleCount }) : "";
  if (once) { s.plain += once; s.parts = [...s.parts, once]; }
  const steps = [];
  const f = plan.filters || {};
  if (plan.kind === "who" && a.people && a.people.length)
    steps.push({ kind: "plan", label: `Plan calls to the top ${Math.min(5, a.people.length) === 1 ? "one" : Math.min(5, a.people.length) === 5 ? "five" : Math.min(5, a.people.length)}`,
      items: a.people.slice(0, 5).map(p => ({ donorId: p.donorId, name: p.name, label: "Call" })), dueIn: 1 });
  else if (C.METRICS[plan.metric].base === "gifts" && plan.metric !== "first_year_retention" && !f.donor) steps.push({ kind: "ask", label: "Who are they?", text: "Who are they?" });
  else if (["lapsed_count", "recurring_donors", "volunteer_count"].includes(plan.metric)) steps.push({ kind: "ask", label: "Who are they?", text: "Who are they?" });
  if (f.campaign || plan.metric === "campaign_progress") steps.push({ kind: "open", label: "Open the campaign", href: `/app/fundraising?fr=campaigns&campaign=${encodeURIComponent(f.campaign || "")}` });
  if (plan.metric === "retention_rate") steps.push({ kind: "ask", label: "Why is retention down?", text: "Why is retention down this year?" });
  const table = a.groups ? { dimension: C.DIMENSIONS[plan.groupBy], compareLabel: a.comparePeriod ? a.comparePeriod.label : null,
    rows: a.groups.map((g, i) => ({ label: g.key, value: g.value, compare: g.compare || null, i })) } : null;
  return { answered: true, kind: "answer", plan, planWords: a.words, sentence: s.plain, sentenceParts: s.parts,
    figures: { value: a.value, compare: a.compare || null, change: a.changeFig || null, also: a.alsoFig || null,
      part0: (a.parts || [])[0] || null, part1: (a.parts || [])[1] || null, group0: a.groups && a.groups[0] ? a.groups[0].value : null },
    parts: a.parts || null, table, chart: table && ["month", "quarter", "year"].includes(plan.groupBy) ? "bars" : null,
    people: a.people || null, peopleGroups: a.peopleGroups || [], peopleCount: a.peopleCount ?? null, peopleSource: a.peopleSource || null,
    counted: a.counted, steps };
}

// ASK-4: the query layer, for a question nothing above could take. Returns the
// answer to send, or null (AI off, the model could not read it, or the catalog
// cannot express it; the caller then refuses as before).
function queryFollowUps(plan) {
  const E = AQ.ENTITIES[plan.entity];
  const out = [];
  if (E.person && !plan.list && plan.measure.fn !== "min" && plan.measure.fn !== "max")
    out.push({ text: plan.entity === "gifts" ? "Who gave them?" : "Who are they?",
      go: { via: "ask", qplan: { ...plan, list: true, groupBy: null, measure: plan.entity === "people" ? { fn: "count", field: null } : { fn: "count_people", field: null } } } });
  const dateField = plan.entity === "people" ? null : Object.keys(E.fields).find(k => E.fields[k].type === "date");
  if (!plan.groupBy && dateField && !plan.list) out.push({ text: "By month", go: { via: "ask", qplan: { ...plan, groupBy: { field: dateField, bucket: "month" } } } });
  if (!plan.groupBy && dateField && !plan.list) out.push({ text: "By year", go: { via: "ask", qplan: { ...plan, groupBy: { field: dateField, bucket: "year" } } } });
  return out.slice(0, 3);
}
async function runQueryPlan(req, plan, typed, source) {
  // WEALTH-1: a question that reads the Wealth Score is answered only for someone who may see it.
  if (AQ.usesWealth(plan) && !(await require("../server/wealth/access").maySee(req.user.userId, req.user.orgId))) {
    return { answered: false, refused: true, kind: "answer", sentence: require("../server/wealth/access").REFUSAL.sentence, question: { text: typed }, followUps: [] };
  }
  if (AQ.usesWealth(plan)) RR.took(req, "wealth");
  // FIX-253: and one that reads everybody's asks, only for somebody the Major Gifts page opens for.
  if (AQ.readsAsks(plan)) {
    if (!RR.hasMajorGifts(req.user)) return { answered: false, refused: true, kind: "answer", sentence: RR.MAJOR_GIFTS_LINE, question: { text: typed }, followUps: [] };
    RR.took(req, "majorGifts");
  }
  const today = orgToday(await orgTz(req.user.orgId));
  // ATLAS-24 item 2: a count in a screen family is the screen's (server/atlas/askBridge.js), in the box as in Atlas.
  const br = await require("../server/atlas/askBridge").answer(req, plan, typed, { query, today }).catch(e => { console.error("[ask] bridge:", e.message); return null; });
  if (br) { if (source !== "replay") await logQuestion(req.user.orgId, typed || "(query)", `query: ${plan.entity} (screen)`, !br.refused); return br; }
  const r = await AQ.runQuery(req.user.orgId, plan, today);
  if (source !== "replay") await logQuestion(req.user.orgId, typed || "(query)", `query: ${plan.entity}`, true);
  const a = queryAnswerShape(plan, r);
  // MONEY-3: why these people, in plain words ("gave last December, nothing
  // since Jan 1"), for the header over a list (Atlas's list reads it).
  const reasonWords = require("../server/shared/reasonWords").reasonWords(plan, today, AQ.queryWords);
  // TRUTH-5 (W-1109-Atlas-01): each person's amount is the period's, Lifetime labeled (shared/numbers/periodAmounts.js).
  const all = a.people ? await require("../server/atlas/onePerson").askPeople(AQ, { query, orgId: req.user.orgId }, plan, a, today) : null;   // ATLAS-26 item 2
  if (a.people && plan.entity === "people") Object.assign(a, await require("../server/atlas/periodAnswer").periodAnswer(query, req.user.orgId, plan, a, today));
  if (all) a.people = all.finish(a.people);
  return { ...a, reasonWords, question: { text: typed }, planSource: source, followUps: queryFollowUps(plan) };
}
async function tryQuery(req, typed, previousQuery = null) {
  if (!typed) return null;
  const orgId = req.user.orgId;
  const gate = await BD.readGate(req, { query, aiGate });
  if (!gate.ok) return null;
  try {
    const today = orgToday(await orgTz(orgId));
    const catalog = AQ.catalogText(await AQ.catalogValues(orgId));
    const prev = previousQuery && typeof previousQuery === "object" ? AQ.validateQuery(previousQuery) : null;
    const out = await anthropicFor(orgId).messages.create({
      model: AGENT_MODEL, max_tokens: 1500, tools: [AQ.queryTool()], tool_choice: { type: "tool", name: "query_plan" },
      messages: [{ role: "user", content: AQ.queryPrompt(typed, { today, catalog, previous: prev && prev.ok ? prev.plan : null }) }],
    });
    const raw = AQ.readQueryTool(out.content);
    if (!raw || raw.answerable === false) return { refused: raw && raw.unsupported ? (await guide()).clipAtWord(raw.unsupported, 120) : null };
    const chk = AQ.validateQuery(raw);
    if (!chk.ok) return { refused: chk.refused };
    return { answer: await runQueryPlan(req, chk.plan, typed, "query") };
  } catch (e) {
    recordAiFallback(orgId, "ask.query_layer", e);
    req.askLookFailed = true;   // FIX-61
    if (e && e.reason === "ai_limit") req.askBudget = BD.limitOf(e);   // FIX-150: the limit's sentence and when to ask again
    return null;
  }
}

async function askRefuse(req, res, typed, what, C, extra = {}, sentence = null) {
  // ATLAS-22 item 6: what Atlas answers in code, Ask answers too, the same words (server/atlas/homeAsk.js codeAnswer).
  if (typed && !extra.top100 && !(req.body && (req.body.person || req.body.plan || req.body.qplan))) {
    const ca = await require("../server/atlas/homeAsk").codeAnswer(req, typed, { query }).catch(e => { console.error("[ask] atlas bridge:", e.message); return null; });
    if (ca) { await logQuestion(req.user.orgId, typed, "atlas", true); return res.json(ca); }
  }
  await logQuestion(req.user.orgId, typed || "(plan)", "ask: refused", false);
  // FIX-61 item 4: the model could not be reached, so whether Steward can answer this is not known: say that, and the page.
  if (req.askLookFailed && !sentence && !extra.top100) {
    const cl = BD.askMissed(req, typed);   // FIX-63: with the budget's sentence when that is why
    return res.json({ answered: false, refused: true, couldntLook: true, kind: "answer", sentence: cl.line, page: cl.page, question: { text: typed }, followUps: [], ...extra });
  }
  // ASK-3: never a neighbouring list; the three closest questions it can answer.
  const G = await guide();
  const [campaigns, canSeeMore] = await Promise.all([WHY.comparableCampaigns(req.user.orgId), P.canSee(req.user.userId, req.user.orgId)]);
  const followUps = G.closestQuestions(typed, G.guidedLists({ campaigns, canSeeMore }));
  return res.json({ answered: false, refused: true, kind: "answer", sentence: sentence || C.refusalSentence(what), question: { text: typed }, followUps, ...extra });
}

// ── ASK-3 · ONE PERSON ──────────────────────────────────────────────────────
// The person answer (why.js `person`), in Ask why's own shape, so every reason
// opens her rows through the figure source `why`.
const INTENT_WORDS = { ask: "what to ask for", next: "the next step", changed: "this year against last", stopped: "why they stopped" };
async function personAnswer(req, res, { donor, intent, campaign, typed }) {
  const Sx = await shape();
  const G = await guide();
  const orgId = req.user.orgId;
  // SAFE-7 item 3: an erased person is answered with the erasure and no facts, whichever door asked.
  { const at = await ER.erasedAt(orgId, donor); if (at) return res.json({ answered: true, ...ER.erasedAnswer(at), question: { key: "person", text: typed || "" }, reasons: [] }); }
  if (intent === "stopped") { req.body = { key: "stopped", donor, ...(typed ? { text: typed } : {}) }; return whyAskHandler(req, res); }
  if (intent === "done") return personActivity(req, res, { donor, typed });
  if (intent === "talked") return personTalked(req, res, { donor, typed });
  const a = await WHY.answer(orgId, "person", { donor, intent, campaign, user: req.user.userId }, { computeDriftForDonors });
  if (!a) return res.status(404).json({ error: "Donor not found" });
  a.key = "person";
  if (a.took) RR.took(req, ...a.took);
  const generic = { ask: "What should I ask this person for?", next: "What's the next step with this person?", changed: "Why did this person's giving change?" }[a.intent];
  await logQuestion(orgId, typed || generic, "person", true);
  const qText = typed || generic.replace("this person", a.donor.name);
  const s = await writeSentence(orgId, generic.replace("this person", a.donor.name), a, Sx);
  const today = orgToday(await orgTz(orgId));
  const params = { q: "person", donor: a.donor.id, intent: a.intent, user: req.user.userId, ...(campaign ? { campaign } : {}) };
  const st = a.facts.stand;
  const out = {
    answered: true, question: { key: "person", text: qText }, donor: a.donor, campaign: null, compare: null,
    person: { id: a.donor.id, name: a.donor.name, intent: a.intent, lapsed: a.reasons.some(r => r.key === "drift"), ...(campaign ? { campaign } : {}) },
    readAs: [a.donor.name, INTENT_WORDS[a.intent], st && (st.thenCents || st.nowCents) ? st.campaignName : null].filter(Boolean).join(" · "),
    sentence: s.sentence, sentenceSource: s.source, template: s.template, aiOff: !!s.aiOff,
    reasons: a.reasons.map(r => publicReason(r, params)), who: a.who, cantSee: a.cantSee,
    step: a.step ? { ...a.step, due: orgTime.addDays(today, a.step.dueIn || 1) } : null,
    alsoSteps: (a.alsoSteps || []).map(x => ({ ...x, due: orgTime.addDays(today, x.dueIn || 7),
      ...(x.fallback ? { fallback: { ...x.fallback, due: orgTime.addDays(today, x.fallback.dueIn || 7) } } : {}) })),
  };
  res.json({ ...out, followUps: G.followUpsFor(out, { canSeeMore: await P.canSee(req.user.userId, req.user.orgId) }) });
}

// WIRE-1 · "What has Rafael done with us this year?" One line per kind of
// involvement, each a figure that opens its rows: gifts and hours through the
// profile's own sources, everything else through donor-activity. The period is
// this year, last year, or (when the question names neither) their whole
// history. The sentence is a template built from the same numbers, so there is
// nothing for a model to get wrong and nothing to check.
const ACTIVITY_LINES = [
  // [key, label, source key, measure, singular, plural]
  ["gifts", "Gave", "donor-gifts-between", "sum", "gift", "gifts"],
  ["hours", "Volunteered", "volunteer-hours", "hours", "shift", "shifts"],
  ["events", "Events", "donor-activity", "count", "event", "events"],
  ["memberships", "Membership", "donor-activity", "count", "membership", "memberships"],
  ["fundraising", "Raised on their peer-to-peer page", "donor-activity", "sum", "page", "pages"],
  ["auction", "Bid at an auction", "donor-activity", "count", "item", "items"],
  ["pledges", "Pledged", "donor-activity", "sum", "pledge", "pledges"],
  ["conversations", "Conversations and meetings", "donor-activity", "count", "conversation", "conversations"],
  ["journeys", "Journeys", "donor-activity", "count", "journey", "journeys"],
];
async function personActivity(req, res, { donor, typed }) {
  const G = await guide();
  const orgId = req.user.orgId;
  const [d] = await query(`SELECT id, name FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL`, [donor, orgId]);
  if (!d) return res.status(404).json({ error: "Donor not found" });
  const today = orgToday(await orgTz(orgId));
  const y = today.slice(0, 4);
  const t = String(typed || "");
  const period = /\blast year\b/i.test(t) ? { from: `${+y - 1}-01-01`, to: `${+y - 1}-12-31`, words: "last year" }
    : /\b(ever|all time|always|history)\b/i.test(t) || !/\bthis year\b|\byear\b/i.test(t) && typed ? { from: "1900-01-01", to: today, words: "in all their history with you" }
    : { from: `${y}-01-01`, to: today, words: "this year" };
  const lines = [];
  for (const [key, label, src, measure, one, many] of ACTIVITY_LINES) {
    const params = { donor: d.id, from: period.from, to: period.to, ...(src === "donor-activity" ? { part: key } : {}) };
    const f = await FS.figure(orgId, { key: src, params }, {}, { rows: false });
    if (!f || !f.totalRows) continue;
    const def = await FS.figureSentence({ key: src, params });
    const amount = measure === "sum" ? f.cents : measure === "hours" ? Number(f.value) || 0 : null;
    lines.push({ key, label, count: f.totalRows, cents: measure === "sum" ? f.cents : 0, hours: measure === "hours" ? amount : null,
      measure: measure === "sum" ? "sum" : "count", unit: f.totalRows === 1 ? one : many, definition: def, source: { key: src, params } });
  }
  const f = firstName(d.name);
  const bits = lines.slice(0, 4).map(l => l.key === "gifts" ? `gave ${fmtUsd(l.cents)} in ${spellN(l.count)} ${l.unit}`
    : l.key === "hours" ? `volunteered ${l.hours} ${l.hours === 1 ? "hour" : "hours"} over ${spellN(l.count)} ${l.unit}`
    : l.key === "events" ? `was at or registered for ${spellN(l.count)} ${l.unit}`
    : l.key === "memberships" ? "held a membership"
    : l.key === "fundraising" ? `raised ${fmtUsd(l.cents)} on a peer-to-peer page`
    : l.key === "auction" ? `bid on ${spellN(l.count)} auction ${l.unit}`
    : l.key === "pledges" ? `pledged ${fmtUsd(l.cents)}`
    : l.key === "conversations" ? `had ${spellN(l.count)} ${l.unit} with you`
    : `was on ${spellN(l.count)} ${l.unit}`);
  const sentence = lines.length
    ? `${period.words === "this year" ? "This year" : period.words === "last year" ? "Last year" : "Over all their history with you"}, ${d.name} ${bits.length > 1 ? bits.slice(0, -1).join(", ") + " and " + bits[bits.length - 1] : bits[0]}${lines.length > 4 ? ", and more below" : ""}.`
    : `${d.name} has nothing on their record ${period.words} yet: no gifts, hours, events, memberships or conversations.`;
  await logQuestion(orgId, typed || "What has this person done with us?", "person: done", true);
  const out = {
    answered: true, question: { key: "person", text: typed || `What has ${d.name} done with us ${period.words}?` }, donor: { id: d.id, name: d.name },
    campaign: null, compare: null, person: { id: d.id, name: d.name, intent: "done" },
    readAs: `${d.name} · everything they have done with you, ${period.words}`,
    sentence, sentenceSource: "template", template: sentence, aiOff: false,
    reasons: lines, who: [{ donorId: d.id, name: d.name, cents: null, reason: `Open ${f}'s record for the whole timeline.` }],
    cantSee: "This reads what is on their record in Steward. Time they gave that nobody logged is not here.",
    step: null, alsoSteps: [],
  };
  res.json({ ...out, followUps: G.followUpsFor(out, { canSeeMore: await P.canSee(req.user.userId, req.user.orgId) }) });
}

// IMPORT-2 · "What did we talk about with Christine in 2024?" The
// conversations on her record in that period, newest first: the count is the
// donor-activity figure (it opens its rows), and the sentence quotes the
// latest few from the same rows. A template, so the words are the record's own
// and nothing in it can be made up.
//
// POLISH-1 · ONE RULE FOR CONVERSATIONS. Ask summarizes the calls, notes and
// meetings logged on a person's record, and every quote opens the line it came
// from. The Home box, the Why and What rail and the Agent all answer a
// conversation question with THIS, so no surface quotes a call on one visit
// and refuses on the next.
async function talkedAnswer(orgId, donor, typed, userId) {
  const G = await guide();
  const [d] = await query(`SELECT id, name FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL`, [donor, orgId]);
  if (!d) return null;
  const today = orgToday(await orgTz(orgId));
  const y = today.slice(0, 4);
  const t = String(typed || "");
  const yr = t.match(/\b(19|20)\d{2}\b/);
  const period = yr ? { from: `${yr[0]}-01-01`, to: `${yr[0]}-12-31`, words: `in ${yr[0]}` }
    : /\blast year\b/i.test(t) ? { from: `${+y - 1}-01-01`, to: `${+y - 1}-12-31`, words: "last year" }
    : /\bthis year\b/i.test(t) ? { from: `${y}-01-01`, to: today, words: "this year" }
    : { from: "1900-01-01", to: today, words: "in all their history with you" };
  const source = { key: "donor-activity", params: { donor: d.id, from: period.from, to: period.to, part: "conversations" } };
  const f = await FS.figure(orgId, source, {}, { rows: false });
  const n = f ? f.totalRows : 0;
  const rows = n ? await query(
    `SELECT i.id, i.type, LEFT(i.date::text, 10) AS date, i.note, i.logged_by_name AS who, i.metadata->>'kind' AS kind
       FROM interactions i WHERE i.org_id = ? AND i.donor_id = ? AND i.type = ANY(?)
        AND LEFT(i.date::text, 10) >= ? AND LEFT(i.date::text, 10) <= ? AND COALESCE(i.note, '') <> ''
      ORDER BY i.date DESC NULLS LAST, i.id DESC LIMIT 3`,
    [orgId, d.id, ["call", "meeting", "email", "ask", "note", "stewardship", "letter", "text", "event"], period.from, period.to]) : [];
  const word = r => r.kind === "visit" ? "a visit" : ({ call: "a call", meeting: "a meeting", email: "an email", ask: "an ask", note: "a note",
    stewardship: "a thank-you", letter: "a letter", text: "a text", event: "a conversation at an event" })[r.type] || "a conversation";
  const said = r => String(r.note).replace(/([^.!?:;])\s*\n+\s*/g, "$1. ").replace(/\s+/g, " ").trim();
  // A long line is cut where a word ends, never in the middle of one.
  const clipped = r => G.clipAtWord(said(r), 160);
  const quote = r => `${word(r)} on ${AQ.dayWords(r.date)}${r.who ? ` (${r.who})` : ""}: "${clipped(r)}"`;
  // A quote that already ends in its own full stop is not given a second one.
  const stop = r => (/[.!?]$/.test(clipped(r)) ? "" : ".");
  const sentence = !n
    ? `There is nothing on ${d.name}'s record ${period.words}: no conversations, notes or meetings. If they are in your old system, bring your notes in and ask again.`
    : `${period.words[0].toUpperCase() + period.words.slice(1)}, you had ${spellN(n)} ${n === 1 ? "conversation" : "conversations"} with ${endOnName(d.name)}`
      + (rows.length ? ` The latest was ${quote(rows[0])}${stop(rows[0])}` : "")
      + (rows.length > 1 ? ` Before that, ${rows.slice(1).map(quote).join("; and ")}${stop(rows[rows.length - 1])}` : "");
  // Each quote opens the line it came from: the record, at that line.
  const quotes = rows.map(r => ({ id: r.id, donorId: d.id, kind: word(r), date: AQ.dayWords(r.date), who: r.who || null, text: clipped(r),
    open: { tab: "donors", selectDonorId: d.id, anchor: `item-${r.id}` } }));
  const def = await FS.figureSentence(source);
  const out = {
    answered: true, question: { key: "person", text: typed || `What did we talk about with ${d.name}?` }, donor: { id: d.id, name: d.name },
    campaign: null, compare: null, person: { id: d.id, name: d.name, intent: "talked" },
    readAs: `${d.name} · what you talked about, ${period.words}`,
    sentence, sentenceSource: "template", template: sentence, aiOff: false, quotes,
    rule: "Ask summarizes the calls, notes and meetings logged on a record. Every quote opens the line it came from.",
    reasons: n ? [{ key: "conversations", label: "Conversations and meetings", count: n, cents: 0, hours: null, measure: "count",
      unit: n === 1 ? "conversation" : "conversations", definition: def, source }] : [],
    who: [{ donorId: d.id, name: d.name, cents: null, reason: `Open ${firstName(d.name)}'s record for every line in full.` }],
    cantSee: "This reads the conversations and notes on their record in Steward, including any brought in from your old system. What was said and never written down is not here.",
    step: null, alsoSteps: [],
  };
  return { ...out, followUps: G.followUpsFor(out, { canSeeMore: userId ? await P.canSee(userId) : false }) };
}
exported.talkedAnswer = talkedAnswer;
async function personTalked(req, res, { donor, typed }) {
  const out = await talkedAnswer(req.user.orgId, donor, typed, req.user.userId);
  if (!out) return res.status(404).json({ error: "Donor not found" });
  await logQuestion(req.user.orgId, typed || "What did we talk about with this person?", "person: talked", true);
  res.json(out);
}

// "What should I ask them for?" / "the top five": the people the last answer
// named, in its order, each with the suggested ask from their own gifts.
async function peopleAsks(req, res, { typed, list, n }) {
  const orgId = req.user.orgId;
  const G = await guide();
  const E = require("../server/insights/engagement");
  const ids = list.slice(0, Math.min(n, 20)).map(p => String(p.id));
  const rows = await query(`SELECT id, name FROM donors WHERE org_id = ? AND id = ANY(?) AND deleted_at IS NULL`, [orgId, ids]);
  const byId = new Map(rows.map(r => [r.id, r]));
  const people = ids.map(id => byId.get(id)).filter(Boolean);
  if (!people.length) return askRefuse(req, res, typed, "that question", await askCat());
  const asks = await Promise.all(people.map(p => E.suggestedAsk(query, orgId, p.id).catch(() => null)));
  const who = people.map((p, i) => ({ donorId: p.id, name: p.name, cents: asks[i] ? asks[i].askCents : null,
    reason: asks[i] && asks[i].noAsk ? asks[i].sentence : asks[i] ? `Suggested ask ${fmtUsd(asks[i].askCents)}, from their own gifts.` : "No suggested ask; there are no gifts on their record." }));
  await logQuestion(orgId, typed, "person: the list", true);
  const firstAsk = who.find(w => w.cents);
  const today = orgToday(await orgTz(orgId));
  const out = {
    answered: true, question: { key: "people", text: typed }, campaign: null, compare: null, donor: null,
    readAs: `${who.length === 1 ? "One person" : `The first ${who.length}`} from the last answer · suggested asks`,
    sentence: firstAsk ? `Here ${who.length === 1 ? "is the suggested ask" : `are suggested asks for ${spellN(who.length)} people`} from the last answer, each from their own gifts; ${firstAsk.name} is first at ${fmtUsd(firstAsk.cents)}.`
      : who.some((w, i) => asks[i] && asks[i].noAsk) ? `Nobody here should be asked${asks.some(a => a && a.noAsk && !a.mark) ? " yet" : ""}: each line says why.` : "None of these people has a gift on file to suggest an ask from.",
    sentenceSource: "template", reasons: [], who, cantSee: "A suggested ask is worked out from their own gifts only; it is a starting point for your judgment.",
    step: { kind: "plan", label: `Plan calls to ${who.length === 1 ? "them" : `all ${spellN(who.length)}`}`, items: who.map(w => ({ donorId: w.donorId, name: w.name, label: w.cents ? `Ask for ${fmtUsd(w.cents)}` : "Call" })), dueIn: 1, due: orgTime.addDays(today, 1) },
    alsoSteps: [],
  };
  res.json({ ...out, followUps: G.followUpsFor({ ...out, part: "list" }, { canSeeMore: await P.canSee(req.user.userId, req.user.orgId) }) });
}

// Who a typed question is about. The thread first (anyone named in the last
// answer), then the org. One clear match, several (she picks), or none.
async function orgWordsFor(orgId) {
  const rows = await query(`SELECT name FROM campaigns WHERE org_id = ? UNION SELECT name FROM events WHERE org_id = ?
     UNION SELECT name FROM fin_funds WHERE org_id = ?`, [orgId, orgId, orgId]);
  const w = new Set();
  for (const r of rows) for (const t of String(r.name || "").toLowerCase().split(/[^a-z']+/)) if (t.length > 2) w.add(t);
  return w;
}
async function candidatesFor(orgId, ids) {
  if (!ids.length) return [];
  const rows = await query(`SELECT d.id, d.name, d.city FROM donors d WHERE d.org_id = ? AND d.id = ANY(?) AND d.deleted_at IS NULL LIMIT 8`, [orgId, ids]);
  // NUMBERS-4: the last gift is the one rule (shared/numbers/lastGift.js).
  const last = await NUMBERS.lastGift.lastGifts(query, orgId, rows.map(r => r.id));
  const order = new Map(ids.map((id, i) => [id, i]));
  rows.sort((a, b) => order.get(a.id) - order.get(b.id));
  return rows.map(r => ({ donorId: r.id, name: r.name, city: r.city || "", lastGift: last.get(r.id) || null }));
}
async function resolvePerson(orgId, text, context, G) {
  const people0 = Array.isArray(context && context.people) ? context.people.filter(p => p && p.id && p.name).slice(0, 60) : [];
  // SAFE-7 item 4: a person erased since the thread named them is nobody a follow-up can mean.
  const gone = await ER.erasedAmong(people0.map(p => p.id).concat(context && context.lastPerson && context.lastPerson.id ? [context.lastPerson.id] : []), orgId);
  const people = people0.filter(p => !gone.has(p.id));
  if (context && context.lastPerson && gone.has(context.lastPerson.id)) context = { ...context, lastPerson: null };
  const lc = String(text || "").toLowerCase();
  // A full name, in the thread and then on file.
  const inThread = people.filter(p => p.name.length > 3 && lc.includes(p.name.toLowerCase()));
  if (inThread.length) return { kind: "one", donor: inThread.sort((a, b) => b.name.length - a.name.length)[0] };
  const full = await query(`SELECT id, name FROM donors WHERE org_id = ? AND deleted_at IS NULL AND ${NOT_ERASED("")} AND LENGTH(name) > 3
      AND POSITION(LOWER(name) IN LOWER(?)) > 0 ORDER BY LENGTH(name) DESC LIMIT 6`, [orgId, String(text || "")]);
  if (full.length) {
    const best = full.filter(d => d.name.length === full[0].name.length && d.name.toLowerCase() === full[0].name.toLowerCase());
    return best.length === 1 ? { kind: "one", donor: best[0] } : { kind: "many", ids: best.map(d => d.id), word: full[0].name };
  }
  // ATLAS-17 item 4: an organization by its short name ("Fenwick Holdings" is "Fenwick Holdings, Inc."), read the
  // way Atlas reads it (server/atlas/orgNames.js), so Ask and Atlas find the same record for the same words.
  for (const seq of (String(text || "").match(/\b[A-Z][A-Za-z'&.-]*(?:,?\s+(?:[A-Z][A-Za-z'&.-]*|&|and|of))+/g) || [])) {
    const head = seq.split(/\s+/)[0].replace(/[^A-Za-z0-9]/g, "");
    if (head.length < 3) continue;
    const cands = await query(`SELECT id, name FROM donors WHERE org_id = ? AND deleted_at IS NULL AND ${NOT_ERASED("")} AND name ILIKE ? ORDER BY name, id LIMIT 50`, [orgId, `%${head}%`]);
    const hits = require("../server/atlas/orgNames").matches(seq.replace(/\s+(?:and|of)$/i, ""), cands);
    if (hits.length === 1) return { kind: "one", donor: hits[0] };
    if (hits.length > 1) return { kind: "many", ids: hits.map(h => h.id), word: seq };
  }
  const orgWords = await orgWordsFor(orgId);
  // A full name typed (two capitalised words together) that matches nobody, in
  // the thread or on file: say so, never offer the other people with that first name.
  const pair = (String(text || "").match(/\b([A-Z][a-z'-]{2,}) ([A-Z][a-z'-]{2,})\b/g) || [])
    .filter(x => x.split(" ").every(w => G.capitalisedNames("x " + w, orgWords).length === 1));
  if (pair.length) return { kind: "none", word: pair[0] };
  for (const tok of G.nameTokens(text, orgWords)) {
    const t = tok.toLowerCase();
    const part = n => String(n).toLowerCase().split(/\s+/);
    const hits = people.filter(p => { const w = part(p.name); return w[0] === t || w[w.length - 1] === t; });
    if (hits.length === 1) return { kind: "one", donor: hits[0] };
    if (hits.length > 1) return { kind: "many", ids: hits.map(h => h.id), word: tok };
    const rows = await query(`SELECT d.id, d.name, COUNT(*) OVER () AS n FROM donors d WHERE d.org_id = ? AND d.deleted_at IS NULL AND ${NOT_ERASED("d")}
        AND (LOWER(split_part(d.name, ' ', 1)) = ? OR LOWER(regexp_replace(d.name, '^.* ', '')) = ?)
        ORDER BY ${NUMBERS.lastGift.LAST_DATE("d")} DESC NULLS LAST, d.name LIMIT 6`, [orgId, t, t]);   // NUMBERS-4: the one last gift
    if (rows.length === 1) return { kind: "one", donor: rows[0] };
    if (rows.length > 1) return { kind: "many", ids: rows.map(r => r.id), word: tok, total: Number(rows[0].n) };
  }
  const unknown = G.capitalisedNames(text, orgWords);
  if (unknown.length) return { kind: "none", word: unknown.join(" ") };
  // No name: "her" / "him" means the person the thread is on.
  if (G.PRONOUN_ONE.test(text)) {
    if (context && context.lastPerson && context.lastPerson.id) return { kind: "one", donor: context.lastPerson };
    if (people.length === 1) return { kind: "one", donor: people[0] };
    if (people.length > 1) return { kind: "many", ids: people.slice(0, 6).map(p => p.id), word: "that" };
  }
  return null;
}

// ASK-3: questions Steward has no computation for yet, refused by name and
// logged, never answered with a neighbouring question. They go to the next build.
const NOT_YET = [
  [/\b(behind|short of|under|below|off) (its |the |our )?(goal|target)\b|\bmiss(ed|ing)? (its |the |our )?goal\b/i, "why a campaign is behind its goal"],
  [/\bwhy did\b.*\b(event|gala|dinner|run|auction|supper|lunch|breakfast)\b.*\braise\b|\bwhy did\b.*\b(event|gala)\b/i, "why an event raised what it did"],
  [/\b(monthly|recurring)\b.*\b(drop|down|fell|fall|declin|lower|less)\w*|\bwhy\b.*\b(monthly|recurring) giving\b/i, "why monthly giving changed"],
];

// ── LIVE-1 · ASK ABOUT WHAT AN IMPORT TOLD US ─────────────────────────────
// Two questions, read from the readouts (readout.js) and never recomputed:
// what a named month's (or the latest) import or read told us, and who came
// back (lapsed donors who gave again) in a month. Each line's count is a
// Figure whose source opens exactly that line's people.
const RO_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const RO_TELL = /\b(what|anything)\b.*\b(import|file|read|upload)\b.*\b(tell|told|show|say|said|find|found)\b|\bwhat changed\b/i;
const RO_CAME_BACK = /\bwho\b.*\b(came back|come back|returned|gave again)\b/i;
// FIX-45 1.6: the readouts only know about imports and reads, one month at a
// time. "Show me lapsed donors who came back this year" was answered from them
// ("No readout in October found a lapsed donor who came back.") while the
// gifts said 192. So a comeback question over any period but a month, or one
// the readouts found nobody for, is not theirs: it goes on to the gift-based
// answer (askCatalog recaptured_count), which counts every door.
const RO_NOT_A_MONTH = /\b(this|last|past|previous|next)\s+(year|quarter|week|fiscal year|fy)\b|\b(ytd|year to date|so far this year|all time|ever|since|in (19|20)\d\d|(19|20)\d\d)\b|\b(last|past)\s+\d+\s+(days|weeks|months|years)\b/i;
async function readoutAnswer(orgId, typed) {
  const tell = RO_TELL.test(typed), back = RO_CAME_BACK.test(typed) && !RO_NOT_A_MONTH.test(typed);
  if (!tell && !back) return null;
  const today = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK
  const mi = RO_MONTHS.findIndex(m => new RegExp(`\\b${m}\\b`, "i").test(typed));
  const thisMonth = /\bthis month\b/i.test(typed) || (back && mi < 0);
  let yr = Number(today.slice(0, 4)), mo = mi >= 0 ? mi + 1 : Number(today.slice(5, 7));
  if (mi >= 0 && mo > Number(today.slice(5, 7))) yr -= 1;
  const from = `${yr}-${String(mo).padStart(2, "0")}-01`, to = orgTime.addDays(`${mo === 12 ? yr + 1 : yr}-${String(mo === 12 ? 1 : mo + 1).padStart(2, "0")}-01`, -1);
  const rows = (mi >= 0 || thisMonth)
    ? await query(`SELECT * FROM readouts WHERE org_id=? AND removed_at IS NULL AND for_date >= ? AND for_date <= ? ORDER BY created_at DESC`, [orgId, from, to])
    : await query(`SELECT * FROM readouts WHERE org_id=? AND removed_at IS NULL ORDER BY created_at DESC LIMIT 1`, [orgId]);
  const RO = require("../server/insights/readout");
  const monthWord = RO_MONTHS[mo - 1].charAt(0).toUpperCase() + RO_MONTHS[mo - 1].slice(1);
  const lineFig = (r, l) => ({ value: l.count, kind: "count", label: l.sentence, definition: l.why,
                               source: { key: "readout-line", params: { readout: r.id, kind: l.kind } } });
  const steps = [{ kind: "open", label: "Open What changed", href: "/app/agent?view=changed" }];
  if (back) {
    const lines = [];
    for (const r of rows) for (const l of (typeof r.lines === "string" ? JSON.parse(r.lines) : r.lines || []))
      if (l.kind === "lapsed_returned" && l.count > 0) lines.push({ r, l });
    // Nothing on a readout is not "nobody came back": a gift typed in, a
    // Stripe gift or a check never writes a readout. The gifts answer it.
    if (!lines.length) return null;
    const seen = new Map();
    for (const { l } of lines) for (const x of l.rows || []) if (!seen.has(x.donorId)) seen.set(x.donorId, x);
    const names = Object.fromEntries((await query(`SELECT id, name FROM donors WHERE org_id=? AND id = ANY(?)`, [orgId, [...seen.keys()]])).map(d => [d.id, d.name]));
    const people = [...seen.values()].filter(x => names[x.donorId]).map(x => ({ donorId: x.donorId, name: names[x.donorId], cents: x.cents || 0 }));
    const n = people.length;
    return { answered: true, kind: "answer",
      sentence: `${n} lapsed ${n === 1 ? "donor" : "donors"} came back in ${monthWord}, from ${lines.length === 1 ? lines[0].r.title.replace(/^Your /, "your ") : `${lines.length} readouts`}.`,
      sentenceParts: [{ fig: "value" }, ` lapsed ${n === 1 ? "donor" : "donors"} came back in ${monthWord}.`],
      figures: { value: { ...lineFig(lines[0].r, lines[0].l), value: n } },
      table: { dimension: "Readout", valueLabel: "People", compareLabel: null,
               rows: lines.map(({ r, l }, i) => ({ label: r.title, value: lineFig(r, l), compare: null, i })) },
      people, peopleCount: n, peopleSource: lines.length === 1 ? lineFig(lines[0].r, lines[0].l).source : null,
      steps: [{ kind: "plan", label: "Plan thank-you calls", items: people.slice(0, 5).map(p => ({ donorId: p.donorId, name: p.name, label: "Thank" })), dueIn: 1 }, ...steps],
      counted: "Each person is on a readout's \"came back\" line: a gift after more than 12 months with no gift. Steward wrote nothing." };
  }
  if (!rows.length) return { answered: true, kind: "answer",
    sentence: mi >= 0 ? `Steward has no readout from ${monthWord}. A readout is written when an import or a read finishes.` : "Steward has no readout yet. One is written when an import or a read finishes.",
    sentenceParts: [mi >= 0 ? `Steward has no readout from ${monthWord}.` : "Steward has no readout yet."], figures: {}, table: null, people: null, steps,
    counted: "Read from the readouts. Steward wrote nothing." };
  const r = rows[0];
  const shaped = await RO.shapeReadout(orgId, r);
  return { answered: true, kind: "answer", sentence: shaped.headline + ".", sentenceParts: [shaped.headline + "."], figures: {},
    table: { dimension: r.title, valueLabel: "People", compareLabel: null,
             rows: shaped.lines.filter(l => l.kind !== "data_problems").map((l, i) => ({ label: l.sentence, value: lineFig(r, l), compare: null, i })) },
    people: null, steps, counted: `Read from the readout written on ${r.for_date}. Every count opens its rows. Steward wrote nothing.` };
}

app.post("/ask", whyAskLimiter, requireAuth, wrap((req, res) => askHandler(req, res)));
app.post("/ask/preview", whyAskLimiter, requireAuth, wrap((req, res) => ASK_PREVIEW.run(true, () => askHandler(req, res))));
// IMPORT-5 · WHO CAME AND DIDN'T GIVE. The event she names, or the latest
// event with anyone marked as attending. Reads only; the count opens its rows.
const CAME_RE = /\b(came|attended|showed up|turned up|went|were there)\b.*\b(didn'?t|did not|never|without|not)\b.*\b(give|gave|giving|donate|donated|pledge)/i;
const CAME_GAVE_RE = /\b(came|attended)\b.*\b(and )?(gave|donated)\b/i;
async function cameAnswer(orgId, typed) {
  const noGift = CAME_RE.test(typed);
  if (!noGift && !CAME_GAVE_RE.test(typed)) return null;
  const today = await AQ.orgToday(orgId);
  const all = (await require("../shared/numbers/events").eventFigures(query, orgId, { asOf: today })).filter(e => e.cameGave.length + e.cameNoGift.length);
  if (!all.length) return null;
  const low = typed.toLowerCase();
  const named = all.filter(e => low.includes(String(e.name).toLowerCase()));
  const ev = (named.length ? named : all).sort((a, b) => String(b.date || "9999").localeCompare(String(a.date || "9999")))[0];
  // EVENTS-3: the count is parties (a household once), as the event page's is;
  // the sentence uses that one number, and the people are said beside it.
  const list = noGift ? ev.cameNoGift : ev.cameGave;
  const n = list.length;
  const c = ev.counts[noGift ? "cameNoGift" : "cameGave"];
  const on = ev.date ? ` on ${AQ.dayWords ? AQ.dayWords(ev.date) : ev.date}` : "";
  const fig = { value: n, kind: "count", label: noGift ? "Came, didn't give" : "Came, gave", definition: ev.definitions[noGift ? "cameNoGift" : "cameGave"],
                source: { key: "event-guests", params: { event: ev.id, list: noGift ? "cameNoGift" : "cameGave" } } };
  const people = list.map(p => ({ donorId: p.donorId, name: p.name, cents: 0 }));
  const tail = noGift ? ` came to the ${ev.name}${on} and didn't give.` : ` came to the ${ev.name}${on} and gave.`;
  const beside = c.people !== c.parties ? ` That is ${c.people.toLocaleString("en-US")} people: a household who came together counts once.` : "";
  return { answered: true, kind: "answer",
    sentence: `${n.toLocaleString("en-US")}${tail}${beside}`,
    sentenceParts: [{ fig: "value" }, tail + beside],
    figures: { value: fig }, table: null, people, peopleCount: n, peopleSource: fig.source,
    steps: noGift ? [{ kind: "plan", label: "Thank them for coming", items: people.filter(p => p.donorId).slice(0, 5).map(p => ({ donorId: p.donorId, name: p.name, label: "Thank" })), dueIn: 2 },
                     { kind: "open", label: `Open the ${ev.name}`, href: `/app/events?event=${encodeURIComponent(ev.id)}` }] : [],
    counted: `${ev.definitions[noGift ? "cameNoGift" : "cameGave"]} Steward can't see who came unless someone marked them as attending. Steward wrote nothing.` };
}

async function askHandler(req, res) {
  const C = await askCat();
  const Sx = await shape();
  const SM = await showMod();
  const orgId = req.user.orgId;
  const body = req.body || {};
  const typed = String(body.text || "").trim().slice(0, 500);
  const prev = body.previous && typeof body.previous === "object" && !Array.isArray(body.previous) ? body.previous : null;
  const scope = body.scope && typeof body.scope === "object" ? body.scope : null;
  const ctx = await AE.askContext(orgId);
  let raw = null, source = "template", restatement = null, person = null;
  const G = await guide();
  const canSeeMore = await P.canSee(req.user.userId, req.user.orgId);
  // ATLAS-15 item 4: Home's first chip, "What should I do today?", answered as Atlas answers it (server/atlas/homeAsk.js).
  if (typed && !body.person && !body.plan && !body.qplan) {
    const t = await require("../server/atlas/homeAsk").todayAnswer(req, typed);
    if (t) { await logQuestion(orgId, typed, "today", true); return res.json({ ...t, followUps: [] }); }
    // ATLAS-23 item 4: a name alone is Atlas's "Tell me about" answer, the same words (homeAsk.nameAnswer).
    const na = await require("../server/atlas/homeAsk").nameAnswer(req, typed, { query }).catch(e => { console.error("[ask] atlas name:", e.message); return null; });
    if (na) { await logQuestion(orgId, typed, "atlas", true); return res.json(na); }
    // ATLAS-22: the words Ask's catalog reads wrong are Atlas's code answer, word for word (homeAsk.codeAnswer).
    const ca = await require("../server/atlas/homeAsk").codeAnswer(req, typed, { query, first: true }).catch(e => { console.error("[ask] atlas first:", e.message); return null; });
    if (ca) { await logQuestion(orgId, typed, "atlas", true); return res.json(ca); }
  }

  // ASK-3: a question about one person, from the Why and What rail.
  if (body.person && typeof body.person === "object") {
    const [d] = await query(`SELECT id, name, erased_at FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL`, [String(body.person.donor || ""), orgId]);
    if (!d) return res.status(404).json({ error: "Donor not found" });
    // SAFE-7 item 3: whatever is asked about an erased person, the answer is the erasure and no facts.
    if (d.erased_at) return res.json({ answered: true, ...ER.erasedAnswer(await ER.erasedAt(orgId, d.id)), question: { key: "person", text: typed || "" }, reasons: [] });
    const intent = String(body.person.intent || "");
    const campaign = body.person.campaign ? String(body.person.campaign) : null;
    if (["ask", "next", "changed", "stopped", "done", "talked"].includes(intent)) return personAnswer(req, res, { donor: d.id, intent, campaign, typed });
    if (intent !== "given") return askRefuse(req, res, typed || "(person)", "that question about one person", C);
    raw = { kind: "metric", metric: "raised", period: personPeriod(C, typed, ctx), groupBy: "campaign", filters: { donor: d.id } };
    source = "guided"; person = { id: d.id, name: d.name, intent };
  }
  // ASK-3: a typed question about one person, read against the thread.
  const context = body.context && typeof body.context === "object" ? body.context : null;
  if (!raw && typed && !body.plan) {
    const nope = NOT_YET.find(([re]) => re.test(typed));
    if (nope) return askRefuse(req, res, typed, nope[1], C);
    // ATLAS-13 item 6 (W-1127-Atlas-02): Home's question box and Reports' Ask read here, not Atlas's panel, which is why prod still
    // said "Steward can't answer "top 100" yet": the Top 100 off is said, with where to turn it on, the same line as the panel's.
    if (await require("../server/majorGifts/top100Atlas").offFor(typed, { query, orgId }))   // FIX-75 item 6: any ranked list of donors too
      return askRefuse(req, res, typed, "the Top 100", C, { top100: "off" }, require("../server/majorGifts/top100Switch").OFF_LINE);
    // LIVE-1 — "what did the September import tell us?", "who came back this
    // month?": answered from the readouts and the rows behind them.
    // IMPORT-5 — "who came and didn't give?": numbers.eventGuests, the answer
    // the event page and Home's Grow moves read
    const came = await cameAnswer(orgId, typed);
    if (came) { await logQuestion(orgId, typed, "event guests", came.answered); return res.json(came); }
    const ro = await readoutAnswer(orgId, typed);
    if (ro) { await logQuestion(orgId, typed, "readout", ro.answered); return res.json(ro); }
    // POLISH-15 (W-1127-Atlas-02): "when is the next journey step due?", from the rows the Calendar draws.
    const jd = await require("../server/ai/journeyDueAsk").journeyDueAnswer({ query, orgId, typed, scope, today: orgToday(await orgTz(orgId)),
      vis: require("../server/auth/portfolio").visibleSql(req, "d") });
    if (jd) { await logQuestion(orgId, typed, "journey due", true); return res.json(jd); }
    // WEALTH-1: "show me my 5s who haven't given this year", read by template (AI on or off).
    { const [fyOrg] = await query(`SELECT timezone, vocabulary_json FROM orgs WHERE id = ?`, [orgId]);
      const wp = require("../server/wealth/atlasWealth").planFor(typed, { fyStart: orgTime.orgFiscalYearStart(fyOrg || {}) });
      const wc = wp && AQ.validateQuery(wp);
      if (wc && wc.ok) return res.json(await runQueryPlan(req, wc.plan, typed, "wealth")); }
    let intent = G.personIntent(typed);
    const follow = G.isNameFollowUp(typed);
    // "the top five", "what should I ask them for": the last answer's people.
    const topOnly = G.topN(typed) && /\bthe top\b/i.test(typed) && !/\b(donors?|givers?|year|month|quarter|fund|campaign|gifts?)\b/i.test(typed);
    const list = context && Array.isArray(context.list) ? context.list : context && Array.isArray(context.people) ? context.people : [];
    if (list.length > 1 && !G.PRONOUN_ONE.test(typed)
        && (topOnly || (G.PRONOUN_MANY.test(typed) && intent === "ask"))) {
      return peopleAsks(req, res, { typed, list, n: G.topN(typed) || 5 });
    }
    if (intent || follow || G.PRONOUN_ONE.test(typed)) {
      const who = await resolvePerson(orgId, typed, context, G);
      if (who && !intent) intent = (context && context.lastPerson && context.lastPerson.intent) || "ask";
      const campaign = context && context.campaign ? String(context.campaign) : null;
      if (who && who.kind === "one") {
        if (intent === "given") { raw = { kind: "metric", metric: "raised", period: personPeriod(C, typed, ctx), groupBy: "campaign", filters: { donor: who.donor.id } }; source = "guided"; person = { id: who.donor.id, name: who.donor.name, intent }; }
        else return personAnswer(req, res, { donor: who.donor.id, intent, campaign, typed });
      } else if (who && who.kind === "many") {
        await logQuestion(orgId, typed, "person: which one", false);
        const cands = await candidatesFor(orgId, who.ids);
        return res.json({ answered: false, kind: "choose", question: { text: typed },
          sentence: who.word === "that" ? "Which person do you mean?"
            : (who.total || cands.length) > cands.length ? `Steward has ${who.total} people named ${who.word}; here are the ${spellN(cands.length)} who gave most recently. Which one do you mean?`
            : `Steward has ${spellN(cands.length)} people named ${who.word}. Which one do you mean?`,
          candidates: cands.map(c => ({ ...c, go: { via: "person", donor: c.donorId, intent, ...(campaign ? { campaign } : {}) } })) });
      } else if (who && who.kind === "none") {
        return askRefuse(req, res, typed, null, C, {}, `Steward has no one named ${who.word} on file.`);
      }
    }
  }
  if (body.qplan && typeof body.qplan === "object") {
    const chk = AQ.validateQuery(body.qplan);
    if (!chk.ok) return askRefuse(req, res, typed || "(query)", chk.refused, C);
    return res.json(await runQueryPlan(req, chk.plan, typed, "replay"));
  }
  if (body.plan && typeof body.plan === "object") { raw = body.plan; source = "saved"; }
  if (!raw && prev && typed) { raw = C.followUp(prev, typed, ctx); if (raw) source = "follow-up"; }
  let t = null;
  if (!raw && typed) {
    t = C.templatePlan(typed, ctx);
    if (t.plan) raw = t.plan;
    else if (t.named) {
      const q = await tryQuery(req, typed, body.previousQuery);
      if (q && q.answer) return res.json(q.answer);
      return askRefuse(req, res, typed, (q && q.refused) || t.unsupported, C);
    }
  }
  // ASK-4 · WHAT WAS ASKED, NOT THE NEAREST QUESTION. With AI on, a question
  // that is not asking WHY and not asking for a RECOMMENDATION goes to the query
  // layer first, which answers exactly the conditions it names. The why answers
  // keep "why…" and "who should I call / ask / thank", "who could give more",
  // "who is about to lapse"; the catalog model below keeps what the query layer
  // cannot express (retention, medians, pledges). Before this, "how many people
  // made their first gift in 2026" was answered as "which first-time donors
  // need a second ask", and "recurring AND volunteers" as monthly donors.
  // HARDEN-1 · A "WHO" QUESTION IS ANSWERED WITH PEOPLE. "Who gave over $500
  // but hasn't been thanked?" went to the query layer, whose model planned it
  // over GIFTS ("26 gifts match", 23 people on file). When the donor list's
  // own filters read every word of a who/which question, that filter is the
  // exact answer and the list of people is what she asked for.
  if (!raw && typed && /^\s*(who|which)\b/i.test(typed) && !Sx.matchQuestion(typed) && SM.isShowMe(typed)) {
    const ts = SM.templateSpec(typed, { today: ctx.today, events: ctx.events, campaigns: ctx.campaigns, fyStartMonth: ctx.fyStartMonth });   // ATLAS-23 item 3
    if (Object.keys(ts.rules).length && !ts.unsupported) return showMe(req, res, typed, ts);
  }
  const RECOMMEND = /^\s*why\b|\b(should|could|ought to|need to|needs?|about to|at risk|likely to|going to)\b|\bwho (do|can) i (call|ask|thank)\b/i;
  if (!raw && typed && !RECOMMEND.test(typed)) {
    const q = await tryQuery(req, typed, body.previousQuery);
    if (q && q.answer) return res.json(q.answer);
    if (req.askLookFailed) return askRefuse(req, res, typed, null, C);   // FIX-61: never the nearest question instead ("Nobody on file matches" to "over $10,000 in one gift")
  }
  // A why or who question: Ask why and Show me, unchanged.
  if (!raw && typed && (Sx.matchQuestion(typed) || SM.listFirst(typed) || SM.isShowMe(typed))) {
    req.body = { text: typed, ...(scope && scope.campaign ? { campaign: scope.campaign } : {}), ...(scope && scope.donor ? { donor: scope.donor } : {}) };
    return whyAskHandler(req, res);
  }
  // AI on: the model fills the plan's form. It never writes a number.
  if (!raw && typed) {
    const gate = await BD.readGate(req, { query, aiGate });
    if (gate.ok) {
      try {
        const out = await anthropicFor(orgId).messages.create({
          model: AGENT_MODEL, max_tokens: 700, tools: [C.planTool({ ruleKeys: GR.RULE_KEYS })], tool_choice: { type: "tool", name: "ask_plan" },
          messages: [{ role: "user", content: C.planPrompt(typed, ctx, prev) }],
        });
        const m = C.readPlanTool(out.content);
        if (m) {
          // ASK-3: the model's "read as" line is shown only if it is plain and
          // every number in it is one the person typed or the plan holds.
          const r = String(m.restatement || "").trim(), allowed = Sx.allowedNumbers({ q: typed, plan: JSON.stringify(m) });
          restatement = r && G.sentenceIsPlain(r) && Sx.numbersIn(r).every(n => allowed.has(Math.round(n * 100) / 100)) ? r : null;
          delete m.restatement; raw = m; source = "ai";
        }
      } catch (e) { req.askLookFailed = true; recordAiFallback(orgId, "ask.plan", e); /* the template's reading stands, and is counted */ }
    }
  }
  if (!raw) {
    const q = await tryQuery(req, typed, body.previousQuery);
    if (q && q.answer) return res.json(q.answer);
    return askRefuse(req, res, typed, (q && q.refused) || (t && t.unsupported) || "that question", C);
  }
  const chk = C.validatePlan(scoped(raw, scope, C), ctx);
  if (!chk.ok) {
    if (typed && source !== "saved") {
      const q = await tryQuery(req, typed, body.previousQuery);
      if (q && q.answer) return res.json(q.answer);
    }
    return askRefuse(req, res, typed, chk.refused, C, { planSource: source });
  }
  const plan = { ...chk.plan, ...(raw.also && C.METRICS[raw.also] ? { also: raw.also } : {}) };
  const answer = await askAnswer(orgId, plan, ctx, C);
  // A follow-up is logged as one, so "who are they?" is never offered as a question on its own.
  if (source !== "saved") await logQuestion(req.user.orgId, typed || "(plan)", `ask: ${plan.metric}${source === "follow-up" ? " (follow-up)" : ""}`, true);
  const out = { ...answer, question: { text: typed }, planSource: source, restatement, ...(person ? { person } : {}) };
  res.json({ ...out, followUps: G.followUpsFor(out, { canSeeMore }) });
}

// ── PINNED TO HOME ─────────────────────────────────────────────────────────
// The plan is kept, never the answer: Home re-runs it every time it opens, so
// a pinned number is always today's. Mine only.
app.get("/ask/pins", requireAuth, wrap(async (req, res) => {
  const rows = await query(`SELECT id, question, plan, created_at FROM ask_pins WHERE org_id = ? AND user_id = ? ORDER BY created_at LIMIT 12`,
    [req.user.orgId, req.user.userId]);
  const KEPT = require("../server/core/keptFund"), away = rows.length ? await KEPT.awayMap(query, req.user.orgId) : new Map();   // FIX-170: a question about a fund or a campaign that was merged away
  res.json({ pins: rows.map(r => ({ id: r.id, question: r.question, plan: KEPT.remap(away, typeof r.plan === "string" ? JSON.parse(r.plan) : r.plan).doc })) });
}));
app.post("/ask/pins", requireAuth, wrap(async (req, res) => {
  const C = await askCat();
  const ctx = await AE.askContext(req.user.orgId);
  const chk = C.validatePlan((req.body || {}).plan, ctx);
  if (!chk.ok) return res.status(400).json({ error: "plan_refused", sentence: C.refusalSentence(chk.refused) });
  const [{ n }] = await query(`SELECT COUNT(*)::int AS n FROM ask_pins WHERE org_id = ? AND user_id = ?`, [req.user.orgId, req.user.userId]);
  if (n >= 12) return res.status(400).json({ error: "too_many", sentence: "Home holds twelve pinned answers. Unpin one first." });
  const id = "pin_" + require("crypto").randomBytes(6).toString("hex");
  const plan = { ...chk.plan, ...(req.body.plan.also && C.METRICS[req.body.plan.also] ? { also: req.body.plan.also } : {}) };
  await run(`INSERT INTO ask_pins (id, org_id, user_id, question, plan, created_by, created_by_name) VALUES (?,?,?,?,?,?,?)`,
    [id, req.user.orgId, req.user.userId, String((req.body || {}).question || "").slice(0, 300), JSON.stringify(plan), req.user.userId, req.user.name || req.user.email || "staff"]);
  res.status(201).json({ id, sentence: "Pinned to Home. It is worked out again every time Home opens." });
}));
app.delete("/ask/pins/:id", requireAuth, wrap(async (req, res) => {
  const out = await run(`DELETE FROM ask_pins WHERE id = ? AND org_id = ? AND user_id = ?`, [req.params.id, req.user.orgId, req.user.userId]);
  // REDTEAM-1: somebody else's pin (or none) is a 404, the one answer, not a 200 that removed nothing.
  if (out && out.changes === 0) return res.status(404).json({ error: "Not found" });
  res.json({ ok: true, removed: out && out.changes !== undefined ? out.changes : null });
}));

// ── SAVED TO A DASHBOARD (REPORTS-3) ───────────────────────────────────────
// The answer's headline figure becomes a tile on one of her own dashboards:
// the figure source "ask" with this plan, worked out again every time the
// dashboard (or the board pack) is drawn. Only the dashboard's owner edits it.
app.post("/ask/save-to-dashboard", requireAuth, wrap(async (req, res) => {
  const C = await askCat();
  const b = req.body || {};
  const ctx = await AE.askContext(req.user.orgId);
  const chk = C.validatePlan(b.plan, ctx);
  if (!chk.ok) return res.status(400).json({ error: "plan_refused", sentence: C.refusalSentence(chk.refused) });
  const m = C.METRICS[chk.plan.metric];
  if (m.base !== "gifts" && m.base !== "donors") return res.status(400).json({ error: "not_a_tile", sentence: `${m.label} already has its own figure in Reports; add that one to the dashboard.` });
  const [d] = await query("SELECT id, tiles FROM saved_dashboards WHERE id = ? AND org_id = ? AND owner_id = ?", [String(b.dashboardId || ""), req.user.orgId, req.user.userId]);
  if (!d) return res.status(404).json({ error: "Not found", sentence: "Only the person who made a dashboard can add to it." });
  const tiles = typeof d.tiles === "string" ? JSON.parse(d.tiles || "[]") : (d.tiles || []);
  if (tiles.length >= 24) return res.status(400).json({ error: "too_many", sentence: "That dashboard is full. Take a tile off first." });
  const cell = chk.plan.top ? "top" : m.base === "donors" ? "cur" : "cur";
  tiles.push({ kind: "figure", source: "ask", label: String(b.label || "").slice(0, 120) || C.planWords(chk.plan, ctx).slice(0, 120), params: { plan: JSON.stringify(chk.plan), cell } });
  await run("UPDATE saved_dashboards SET tiles = ?, updated_at = NOW() WHERE id = ? AND org_id = ?", [JSON.stringify(tiles), d.id, req.user.orgId]);
  res.json({ ok: true, tiles: tiles.length });
}));

// ── ASK-3 · WHY AND WHAT ───────────────────────────────────────────────────
// GET /ask/guided?donor= — the questions behind the two buttons, written from
// the org's own names, and whether the free box shows (AI on). Read-only.
app.get("/ask/guided", requireAuth, wrap(async (req, res) => {
  const G = await guide();
  const orgId = req.user.orgId;
  let donor = null;
  if (req.query.donor) {
    // NUMBERS-4: the last gift is the one rule (shared/numbers/lastGift.js).
    const [d] = await query(`SELECT id, name, LEFT(${NUMBERS.lastGift.LAST_DATE("donors")}, 10) AS last
       FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL`, [String(req.query.donor), orgId]);
    if (!d) return res.status(404).json({ error: "Donor not found" });
    // "Why did they stop?" is offered only to someone who has: no gift in a year.
    const today = orgToday(await orgTz(orgId));
    donor = { id: d.id, name: d.name, gave: !!d.last, lapsed: lapseRule.isLapsed(d.last, today) };   // FIX-51: the one rule
  }
  const [campaigns, canSeeMore, gate] = await Promise.all([
    donor ? [] : WHY.comparableCampaigns(orgId), P.canSee(req.user.userId, req.user.orgId), aiGate(orgId)]);
  res.json({ ...G.guidedLists({ campaigns, canSeeMore, donor }), ai: !!gate.ok,
    readingOff: gate.ok ? null : require("../shared/atlasReading.js").READING_OFF });   // ATLAS-9 item 5: the Atlas dialog's line, from one place
}));

// The questions under the box: the org's own most-asked, answered ones.
app.get("/ask/suggestions", requireAuth, wrap(async (req, res) => {
  const C = await askCat();
  const rows = await query(
    `SELECT question, COUNT(*)::int AS n FROM question_log
      WHERE surface = 'why' AND answered IS TRUE AND org_id = ? AND question NOT IN ('(empty)', '(plan)', '(saved answer)')
        AND COALESCE(topic, '') NOT LIKE '%(follow-up)'
        AND LENGTH(question) BETWEEN 8 AND 120
      GROUP BY question ORDER BY n DESC, MAX(created_at) DESC LIMIT 6`, [req.user.orgId]).catch(() => []);
  const asked = rows.map(r => r.question);
  const out = [...asked, ...C.STARTERS.filter(q => !asked.includes(q))].slice(0, 6);
  res.json({ suggestions: out, fromLog: asked.length });
}));
}

module.exports = { routers, mount, talkedAnswer: (...a) => exported.talkedAnswer(...a) };
