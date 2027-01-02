// routes/atlas.js · AGENT-5. ATLAS DOES THE WHOLE JOB, AND LEAVES A NOTE WHERE IT ACTED.
//
// One door for everything she says to Steward (Home's box, the mic, Tell
// Steward): POST /atlas. It
//   READS     her words into steps (shared/atlas.js): the model through the AI
//             switch, or the plain shapes in code with AI off;
//   RESOLVES  every name to a row, in code: people with donorMatch.js plus
//             first names, nicknames, families and near-misses; events,
//             journeys and groups with matchName; amounts and dates in words;
//   ASKS      everything it needs at once ("Which Undine?", "Which journey?"),
//             one click each, and nothing is written before the answers;
//   RUNS      every step for the people she picked. Low-stakes steps run at
//             once, each its own Agent run (so each has its own Undo); money,
//             the receipt and a held-back detail wait as one tap each, on
//             Tell Steward's own cards (/voice/memos/:id/cards/:cardId/yes).
// Each thing it did or readied is one row in atlas_actions: who, what, where,
// Undo. The page notes, the bell, and Recent changes read that table.
//
// THE UNDINE BUG (21 Oct): Home sent her words to the Agent page, which asked
// "which Undine?" and then planned ONLY from the words with the pick, through
// one model call whose plan had no tool for attendance and waited for a
// separate Confirm on a page she had been moved to. Here the request is kept
// with its steps, a pick answers its question, and the run picks up every step.
"use strict";
const express = require("express");
const { anthropicFor, recordAiFallback } = require("../server/ai/aiClient");
const DM = require("../server/donors/donorMatch");
const { newId } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const AN = require("../server/atlas/answers");   // ATLAS-3: lists, people, an unrecorded gift, a link
const PG = require("../server/atlas/progress");   // ATLAS-3: the status line, one step at a time
const DS = require("../server/atlas/draftStream");   // SPEED-3: a draft's words as they are written
const HA = require("../server/atlas/householdAsk");   // FIX-211: a household is asked about, a household answers
const GT = require("../server/atlas/givingTotal");   // TRUTH-3: amounts and counts in code, each person resolved
const GR = require("../server/atlas/grounded");   // ATLAS-6: periods, org facts, compound questions, and no ungrounded figure
const WT = require("../server/atlas/waiting");   // ATLAS-5: every waiting item can be let go
const GA = require("../server/atlas/groupAsk");   // ATLAS-7: a group ask, the journey she described, one confirm
const ADm = () => import("../shared/atlasDates.js");   // ATLAS-5: dates in code, in the org's day

const routers = { r0: express.Router() };
// ATLAS-3: the profile's Call script rides on Atlas's router (server.js is at its size ceiling).
routers.r0.use(require("./atlasMore").routers.r0);
const ASR = require("../server/atlas/agent/settingsRoutes");   // AGENT-6: Settings > Atlas
routers.r0.use(ASR.routers.r0);
routers.r0.use(require("../server/atlas/conversation").routers.r0);   // ATLAS-11 item 4: the conversation, kept server-side
// Set by mount(); the after-change step settles waiting lines through it.
let settleForDonors = async () => 0;
const TEXT_MIN = 3, TEXT_MAX = 4000;
// The read is one short structured call; the faster model keeps a request
// like Undine's under ten seconds. ATLAS_MODEL overrides it.
const ATLAS_MODEL = () => process.env.ATLAS_MODEL || "claude-sonnet-4-6";
// ATLAS-5 (W-1107-Atlas-23): reading her words into steps is routing, so it goes
// to the smaller, faster model. The draft keeps ATLAS_MODEL. ATLAS_ROUTE_MODEL overrides.
const ATLAS_ROUTE_MODEL = () => process.env.ATLAS_ROUTE_MODEL || "claude-haiku-4-5-20251001";
// The shapes code reads for certain, answered from shared/numbers with no read by
// the model: a person's summary, finding someone, and a question for Ask.
const CODE_SHAPES = new Set(["about", "find", "question"]);
// ATLAS-4 · ATLAS ANSWERS IN GOOD TIME. Feel 1 (Muse): one answer took about
// 60 s. A question goes to /ask, which can ask a model three times in a row
// (the plan, then the query form, then the sentence), each with the SDK's
// ten-minute timeout and two retries. Atlas now gives the read 12 s (then
// reads in code) and a question 20 s, then answers with what it has and where
// the full answer will finish.
const ATLAS_READ_MS = () => Number(process.env.ATLAS_READ_MS) || 12000;
const ATLAS_ANSWER_MS = () => Number(process.env.ATLAS_ANSWER_MS) || 20000;
// FLOWS-13 item 6: and the whole answer, the read included, has one limit. A question's lookup gets
// what is left of it, never a fresh 20 s after a slow read.
const ATLAS_TOTAL_MS = () => Number(process.env.ATLAS_TOTAL_MS) || 20000;
const NS = require("../server/atlas/noSource");   // FLOWS-13 item 6: a question nothing in Steward answers
const WR = require("../server/atlas/whyRows");   // ATLAS-8: a why answer's rows, drawn and footed; a figure is its person's
const RS = require("../server/atlas/rowsSteps");
const PB = require("../server/atlas/planBridge");   // ATLAS-16 item 1
const CF = require("../server/atlas/closestFigure");   // ATLAS-19 item 1: the model never sums
const SN = require("../server/atlas/shortName");   // ATLAS-18 item 4
const WP = require("../server/atlas/whichPerson"), GQ = require("../server/atlas/goalAsk");   // ATLAS-12 items 2, 3
const BA = require("../server/atlas/briefAsk"), CN = require("../server/atlas/callNote");   // ATLAS-12 items 6, 4
const CA = require("../server/atlas/campaignAsk");   // ATLAS-11 item 1: a campaign, appeal or fund by any part of its name   // ATLAS-8: "list them", LYBUNT, Home's figures; the question kept

const AG = require("../server/atlas/agent");   // AGENT-6: Atlas answers by looking
const PROP = require("../server/atlas/proposal");   // SENDS-1: Atlas proposes, she saves
const RQ = require("../server/atlas/resume");   // FLOWS-16: a question resumes whole; a follow-up finds the person talked about
const IC = require("../server/atlas/inContext");
const GC = require("../server/atlas/giftConfirm");   // ATLAS-15 item 2: a gift suggestion waits for her confirm, to the cent   // ATLAS-14: the screen, the hard lines, a fix and its Approve
const WH = require("../server/atlas/whose"), RR = require("../server/auth/roleRules");   // FIX-230: whose requests, lines and fixes these are; FIX-232: and what each took to read
function mount(ctx) {
const { query, run, wrap, checkWriteAccess, actor, uuid, orgTz, agentGate, maybeStartJourneyFromServer, computeRetentionRate, computeDriftForDonors } = ctx;
const requireAuth = [ctx.requireAuth, WH.door];   // FIX-232: a request or a line named in the address opens for whoever may read it now
require("./atlasMore").mount({ query, wrap, requireAuth, agentGate });   // ATLAS-3
ASR.mount({ query, run, wrap, requireAuth, checkWriteAccess, agentGate });   // AGENT-6
IC.mount({ app: routers.r0, query, run, wrap, requireAuth, checkWriteAccess, actor });   // ATLAS-14: Approve, Undo, Discard
const app = routers.r0;
const AT = () => import("../shared/atlas.js");
const VM = () => import("../shared/voiceMemo.js");
const AS = () => import("../shared/agentShape.js");
const VT = () => import("../shared/voiceTalk.js");
const engine = () => require("./agent").routers.engine;
const atlasName = () => String(process.env.ATLAS_NAME || "").trim() || "Atlas";
const j = v => (typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return null; } })() : v);
const first = name => String(name || "").split(/\s+/)[0];
// ATLAS-5: the org's civil today, from its own timezone (shared/atlasDates.js todayIn).
const atlasToday = async (orgId, tz = null) => (await ADm()).todayIn((tz || await orgTz(orgId)).timezone);

const { asHer } = require("../server/ai/agentCall");   // her own click on one of Steward's routes, in-process, with her session

// ── WHO SHE MEANT ───────────────────────────────────────────────────────────
// { state: "matched", id } | { state: "choices", options } | { state: "none" }.
// A whole name goes to donorMatch (same last name, then first name, nickname
// or initial). One word is a first name, a nickname of one, or a last name.
// "the Halvorsens" is a family: their household, or the one record of that
// name. A near miss ("Undine" for Ondine) is offered, never taken.
function lev(a, b) {
  const p = Array.from({ length: b.length + 1 }, (_, k) => k);
  for (let i = 1; i <= a.length; i++) {
    let prev = p[0]; p[0] = i;
    for (let k = 1; k <= b.length; k++) { const t = p[k]; p[k] = Math.min(p[k] + 1, p[k - 1] + 1, prev + (a[i - 1] === b[k - 1] ? 0 : 1)); prev = t; }
  }
  return p[b.length];
}
const near = (a, b) => a.length >= 4 && b.length >= 4 && a[0] === b[0] ? lev(a, b) <= (a.length >= 6 ? 2 : 1) : a.length >= 5 && lev(a, b) === 1;
// ACCESS-2: `req` narrows them to a portfolio user's people (server/auth/portfolio.js),
// so a name outside it is one Atlas can't find.
async function people(orgId, req) {
  const v = require("../server/auth/portfolio").visibleSql(req, "d");
  const rows = await query(`SELECT d.id, d.name, d.household_id, h.name AS household, h.primary_donor_id, d.total_giving
                  FROM donors d LEFT JOIN households h ON h.id = d.household_id AND h.org_id = d.org_id
                 WHERE d.org_id=? AND d.deleted_at IS NULL AND ${NOT_ERASED("d")} AND COALESCE(d.is_sample,false) = false${v.sql} ORDER BY d.total_giving DESC NULLS LAST, d.id LIMIT 20000`, [orgId, ...v.args]);
  return (await require("../server/auth/portfolio").asSeen(req && req.user, orgId, rows)).map(p => (p.household_id ? p : { ...p, household: null }));   // FIX-232
}
async function resolvePerson(orgId, said, all) {
  const raw = String(said || "").replace(/[’]/g, "'").replace(/'s$/i, "").replace(/^(mr|mrs|ms|dr)\.?\s+/i, "").trim();
  if (!raw) return { state: "none" };
  const fam = SN.familyOf(raw);   // ATLAS-18 item 4: "the Smiths", "the Smith family"
  const toks = raw.toLowerCase().split(/\s+/).filter(Boolean);
  const parsed = all.map(p => ({ p, n: DM.parseName(p.name) || { first: "", last: "" } }));
  const opts = list => ({ state: list.length === 1 ? "matched" : list.length ? "choices" : "none", id: list.length === 1 ? list[0].id : null, options: list });
  if (fam) {
    const last = fam;
    const kin = parsed.filter(x => x.n.last === last || x.n.last === last + "s" || SN.familyOf(x.p.name) === last).map(x => x.p);
    const hh = new Set(kin.map(p => p.household_id).filter(Boolean));
    if (hh.size === 1 && kin.every(p => p.household_id)) {
      const h = kin[0];
      return { state: "matched", id: h.primary_donor_id && kin.some(p => p.id === h.primary_donor_id) ? h.primary_donor_id : kin[0].id, family: h.household };
    }
    return opts(kin);
  }
  const byKey = require("../server/atlas/orgNames").matches(raw, all);   // ATLAS-16 item 6: "Fenwick Holdings" is "Fenwick Holdings, Inc."
  if (byKey.length) return opts(byKey);
  if (toks.length >= 2) {
    // ACCESS-2: donorMatch reads the whole org; only the people in `all` count.
    const m0 = await DM.matchDonor(orgId, { name: raw });
    const inAll = new Set(all.map(p => p.id));
    const picks = m0.state === "choices" ? m0.choices.filter(c => inAll.has(c.id)) : [];
    const m = m0.state === "matched" && !inAll.has(m0.selectedId) ? { state: "none" }
      : m0.state === "choices" ? (picks.length ? { ...m0, choices: picks } : { state: "none" }) : m0;
    if (m.state === "matched") return { state: "matched", id: m.selectedId };
    if (m.state === "choices") return { state: "choices", options: m.choices.map(c => all.find(p => p.id === c.id) || { id: c.id, name: c.name }) };
    // A typo in either half: first and last each within a letter or two.
    const [f, l] = [toks[0], toks[toks.length - 1]];
    const close = parsed.filter(x => (x.n.first === f || DM.sameFirst(f, x.n.first) || near(f, x.n.first)) && (x.n.last === l || near(l, x.n.last))).map(x => x.p);
    return { ...opts(close), ...(close.length === 1 ? { state: "choices", id: null } : {}), near: true };
  }
  const w = toks[0];
  const byFirst = parsed.filter(x => x.n.first === w).map(x => x.p);
  if (byFirst.length) return opts(byFirst);
  const byNick = parsed.filter(x => x.n.first && DM.sameFirst(w, x.n.first)).map(x => x.p);
  if (byNick.length) return opts(byNick);
  const byLast = parsed.filter(x => x.n.last === w).map(x => x.p);
  if (byLast.length) return opts(byLast);
  const short = SN.orgShort(w, all), byShort = short.length ? short : SN.leadWord(w, all);   // ATLAS-18 item 4: "Fenwick" is "Fenwick Holdings, Inc."; ATLAS-25: "W402" is "W402 Permutation Probe"
  if (byShort.length) return opts(byShort);
  const close = parsed.filter(x => near(w, x.n.first) || near(w, x.n.last)).map(x => x.p);
  // A near miss is always a question, even when only one record is close.
  return close.length ? { state: "choices", options: close, near: true } : { state: "none" };
}

// What tells two people apart: their email, last gift, and when last in touch.
async function personOptions(orgId, list, today) {
  const ids = list.slice(0, 8).map(p => p.id);
  // TRUTH-3: each match says its lifetime (shared/numbers/lifetime.js), so "Which Walter?" tells them apart.
  const rows = ids.length ? await query(`SELECT d.id, d.name, d.email, d.last_gift_amount, d.last_gift_date, d.city, ROUND(${require("../shared/numbers/lifetime").LIFETIME("d")} * 100)::bigint AS life_cents
                                           FROM donors d WHERE d.org_id=? AND d.id = ANY(?::text[])`, [orgId, ids]) : [];
  const AT_ = await AT();
  return ids.map(id => rows.find(r => r.id === id)).filter(Boolean).map(r => ({ id: r.id, name: r.name, lifetimeCents: Number(r.life_cents) || 0,
    detail: [r.city, r.email, Number(r.life_cents) > 0 ? `lifetime ${AT_.usd(Number(r.life_cents))}` : null, Number(r.last_gift_amount) > 0 ? `last gift ${AT_.usd(Math.round(Number(r.last_gift_amount) * 100))}, ${AT_.dayWords(String(r.last_gift_date).slice(0, 10), today)}` : "no gifts yet"].filter(Boolean).join(" · ") }));
}

// ── WHERE IT HAPPENED: EVENTS, JOURNEYS, GROUPS ─────────────────────────────
const TARGET_SQL = {
  event: "SELECT id, name, LEFT(date::text,10) AS date FROM events WHERE org_id=? ORDER BY date DESC NULLS LAST LIMIT 200",
  journey: "SELECT id, name FROM cultivation_templates WHERE org_id=? AND archived_at IS NULL ORDER BY name",
  group: "SELECT id, name FROM audiences WHERE org_id=? AND kind='static' ORDER BY name",
};
async function resolveTarget(orgId, kind, heard, today, ahead = false) {
  const T = await VT();
  const rows = await query(TARGET_SQL[kind], [orgId]);
  const clean = String(heard || "").replace(/\b(event|journey|group|list|guest list|the|our)\b/gi, " ").replace(/\b(donors|gifts|givers)\b/gi, m => m.slice(0, -1)).replace(/\s+/g, " ").trim();
  if (!clean) return { state: "choices", options: rows.slice(0, 4) };
  // "Harbor Run" when there is a Harbor Run each year. FIX-49: someone who
  // went, came or attended was at the latest one that has happened; someone
  // put on a guest list goes to the soonest one still ahead (`ahead`). Rows
  // come newest first.
  if (kind === "event") {
    const words = clean.toLowerCase().split(" ");
    const all = rows.filter(r => words.every(w => ` ${String(r.name).toLowerCase()} `.includes(` ${w} `) || String(r.name).toLowerCase().includes(w)));
    if (all.length > 1) {
      const past = all.filter(r => !r.date || r.date <= today);
      const coming = all.filter(r => r.date && r.date >= today);
      const row = ahead ? coming[coming.length - 1] || past[0] : past[0] || all[all.length - 1];
      return { state: "matched", row };
    }
  }
  const m = T.matchName(clean, rows);
  if (m.exact) return { state: "matched", row: m.exact };
  // A singular or plural apart ("major donors" for Major donor).
  const sing = s => String(s).toLowerCase().replace(/[^a-z0-9 ]/g, "").split(" ").map(w => w.replace(/s$/, "")).join(" ");
  const one = rows.filter(r => sing(r.name) === sing(clean));
  if (one.length === 1) return { state: "matched", row: one[0] };
  return { state: "choices", options: m.options };
}

// ── THE ACTIVITY LOG: WHO, WHAT, WHERE, UNDO ────────────────────────────────
async function logAction(req, a) {
  const id = newId("aa");
  const who = actor(req);
  // POLISH-15: never a word or a definition twice in one answer (server/atlas/noRepeat.js).
  a = { ...a, line: require("../server/atlas/noRepeat").tidyLine(a.line, req.atlasSaid || (req.atlasSaid = { defs: new Set() })) };
  await WH.keepTook(run, req.user.orgId, a.requestId, id, a.needs || req.took);
  await run(`INSERT INTO atlas_actions (id,org_id,request_id,card_id,run_id,kind,state,line,donor_id,place,place_id,link,waits,undoable,actor_id,actor_name,created_by,created_by_name,question)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [id, req.user.orgId, a.requestId || null, a.cardId || null, a.runId || null, a.kind, a.state, require("../server/donors/briefWhole").cutWhole(a.line, 1200),   // ATLAS-13 item 2: whole sentences, never "one ro"
     a.donorId || null, a.place || null, a.placeId || null, JSON.stringify(a.link || null), !!a.waits, !!a.undoable,
     "system:atlas", atlasName(), who.id, who.name, RS.auditQuestion(req.atlasQuestion)]);   // ATLAS-8 item 6: what she asked
  return id;
}
const ER = require("../server/erasure/erased");   // SAFE-7 item 3: an erased person is answered with the erasure only
const { NOT_ERASED } = require("../shared/numbers/pickable");   // SAFE-7 item 4: no name finds an erased person
// SAFE-7 item 3: a question about the person on screen (no other name in it): brief me, tell me about, her, them, this person.
const ERASED_ASK = /\b(brief|tell me|about (her|him|them)|who is|what do (i|we) know|next (move|step)|draft|write|email|call|text|thank|invite|ask (her|him|them)|her|him|them|their|she|he|they|this (person|donor|record))\b/i;
const CT = require("../server/atlas/cardToken");   // ATLAS-21 item 1: Not now is a hard no
const UN = require("../server/atlas/undo");   // FIX-198
function actionOut(r) {
  return { id: r.id, requestId: r.request_id, kind: r.kind, state: r.state, line: r.line, donorId: r.donor_id, place: r.place, placeId: r.place_id,
    link: j(r.link), waits: r.waits === true && r.state === "waiting", undoable: r.undoable === true && r.state === "done", by: r.actor_name,
    forName: r.created_by_name, at: r.created_at, seenAt: r.seen_at,
    ...(r.kind === "proposal" && r.waits === true && r.state === "waiting" && r.request_id ? { opens: r.request_id } : {}),   // FIX-118: a suggestion opens itself, whatever link its row holds
    ...(r.waits === true && r.state === "waiting" && r.card_id ? { token: CT.tokenFor(r.org_id, r.request_id, r.card_id) } : {}) };   // ATLAS-21: the card's own token
}
// The line as this person may use it (FIX-232: no Undo on a gift an admin has to remove, server/atlas/undo.js).
const lineOut = (req, r) => { const a = actionOut(r); return a.undoable && UN.GIFT_STAYS(req.user, a.kind) ? { ...a, undoable: false } : a; };
// FIX-232: as `req`'s person may read it now; null when nothing in it is open to them.
async function requestOut(orgId, id, req) {
  const [m] = await query("SELECT * FROM voice_memos WHERE id=? AND org_id=?", [id, orgId]);
  if (!m) return null;
  if (!(await WH.requestOpen(req, id))) return null;
  const mine = await WH.linesSql(req), rows = await query(`SELECT * FROM atlas_actions WHERE org_id=? AND request_id=?${mine.sql} ORDER BY created_at, id`, [orgId, id, ...mine.args]);
  await require("../server/atlas/erasedQuestions").dropErasedLines(query, orgId, rows);   // ERASE-2
  const read = j(m.read) || {};
  const saved = read.answers || {};
  const lines = rows.map(r => ({ ...lineOut(req, r), ...(saved[r.id] ? { answer: AN.publicAnswer(saved[r.id]) } : {}) }));
  const waiting = lines.filter(l => l.waits).length;
  const AT_ = await AT();
  const asks = m.status === "needs_answers" ? (await require("../server/atlas/erasedQuestions").questionsWithoutErased(query, orgId, [m], req.user)).get(m.id) : [];   // SAFE-8: no erased person is a choice
  return { id: m.id, text: m.text, status: m.status, ai: m.ai, questions: asks,
    lines, waiting, spoke: m.status === "needs_answers" ? (read.atlas && read.atlas.spoke) || "" : (read.atlas && read.atlas.spoke) || RS.spokeOver(AT_.spokeFor(lines, waiting), lines),   // ATLAS-8: never "found" over a can't   // MONEY-3: "Here's what I found." over an answer
    timings: read.atlas && read.atlas.timings, undoneAt: lines.some(l => l.undoable) ? null : m.undone_at, follows: (read.atlas && read.atlas.follows) || null,   // ATLAS-3: the request this one followed
    proposal: read.atlas && read.atlas.proposal ? read.atlas.proposal : null,   // SENDS-1: what Save will write, or what it wrote
    fixes: await IC.forRequest({ query }, orgId, id),   // ATLAS-14: each card, and what Approve or Undo did
    groupPlan: read.atlas && await WH.planOpen(req.user, read.atlas.groupPlan) ? GA.publicPlan(read.atlas.groupPlan) : null,   // ATLAS-7: the one confirm, and what Do it did
    readingOff: m.status === "needs_answers" ? null : RS.readingOffLine(m.ai, lines) };   // ATLAS-8 item 6: said first, over an answer given half-blind
}

// ── READ, RESOLVE, ASK ──────────────────────────────────────────────────────
const PRONOUN = /^(she|her|he|him|they|them|hers|his|their)$/i;
const NEEDS_PERSON = new Set(["came_to_event", "register_for_event", "gift", "pledge", "add_to_journey", "remove_from_journey", "add_to_group",
  "remove_from_group", "draft_email", "log_conversation", "note", "send_receipt", "send_now", "recurring_change", "personal_detail", "find", "merge", "about", "link", "person_gifts"]);   // ATLAS-20: a person's gifts
// A reminder may name someone or nobody ("remind me to call Ingrid", "remind me to order shirts").
const MAY_PERSON = new Set(["reminder"]);
const TARGET_KIND = { came_to_event: "event", register_for_event: "event", add_to_journey: "journey", remove_from_journey: "journey", add_to_group: "group", remove_from_group: "group" };

// FLOWS-13 item 6: the steps code answers with no model and no lookup, or null.
const CODE_ANSWERED = new Set(["cant_know", "setting_fact", "giving_total"]);
async function answeredInCode(orgId, text, { today, all }) {
  const [AT6, D6, [o6]] = await Promise.all([AT(), import("../shared/atlasDates.js"), query("SELECT vocabulary_json FROM orgs WHERE id=?", [orgId])]);
  const q6 = GR.questionSteps(text, { today, org: o6 || {}, A: AT6, D: D6 });
  if (q6) return q6.every(x => CODE_ANSWERED.has(x.kind)) ? q6 : null;
  // A known shape that does something (find, about, a gift) is read as usual; a bare question is checked here.
  if (GT.parseGivingQuestion(text) || AT6.readInCode(text).some(x => x.kind !== "question")) return null;
  const names = ((await all.catch(() => [])) || []).map(p => p.name);
  const line = NS.noSource(text, names);
  return line ? [{ kind: "cant_know", line, words: text }] : null;
}

async function readSteps(orgId, text, { today, onPage, gateP = null }) {
  const AT_ = await AT();
  const gate = await (gateP || agentGate(orgId));
  // TOP100-1: the Top 100's two asks are read here, on the server only, so the browser's bundle does not carry them.
  // POLISH-12: only for an org that has turned the Top 100 on; otherwise her words are read as anything else.
  const T100 = require("../server/majorGifts/top100Atlas"), t100 = T100.readInCode(text);
  // POLISH-15 (W-1127-Settings-03): off, any question that names the Top 100 is told so, and where to turn it on.
  const t100Named = T100.namesTop100(text) || !!(t100 && t100.how === "plan" && /^(#|number\b)/i.test(t100.target));   // "#4" is a Top 100 rank
  const t100On = (t100 || t100Named) ? await T100.top100On(query, orgId) : false;
  if (t100 && t100On) return { ai: gate.ok ? "on" : "off", steps: [t100], code: true };
  if (!t100On && t100Named) return { ai: gate.ok ? "on" : "off", steps: [T100.offStep(text)], code: true };
  // ATLAS-5: a known shape skips the model's read (each clause read in code, all of them known).
  const inCode = AT_.readInCode(text);
  if (inCode.length && inCode.every(x => CODE_SHAPES.has(x.kind) && (x.kind === "question" || x.who))) return { ai: gate.ok ? "on" : "off", steps: inCode, code: true };
  let late = false, limit = null;   // FIX-61: the read ran past its time, said in those words. FIX-150: or the account is at its limit
  if (gate.ok) {
    const prompt = AT_.buildAtlasPrompt(text, { today, onPage });
    try {
      const msg = await anthropicFor(orgId).messages.create({
        model: ATLAS_ROUTE_MODEL(), max_tokens: 2000, thinking: { type: "disabled" }, system: prompt.system, messages: prompt.messages,
        tools: [{ name: AT_.ATLAS_TOOL.name, description: AT_.ATLAS_TOOL.description, strict: true, input_schema: AT_.ATLAS_TOOL.input_schema }],
        tool_choice: { type: "tool", name: AT_.ATLAS_TOOL.name },
      }, { timeout: Math.min(ATLAS_READ_MS(), ATLAS_TOTAL_MS()), maxRetries: 0 });   // FLOWS-13: never past the whole answer's limit
      const use = (msg.content || []).find(b => b.type === "tool_use" && b.name === AT_.ATLAS_TOOL.name);
      if (use && use.input) {
        const steps = AT_.normalizeRead(use.input, text);
        // A conversation code can read for certain ("lunch with Margaret went
        // well") stays logged when the model dropped it (a "scratch that"
        // after it took back nothing that happened). Never one still ahead.
        const firstOf = w => String(w || "").toLowerCase().split(/\s+/)[0];
        for (const c of AT_.readInCode(text).filter(x => x.kind === "log_conversation").reverse()) {
          const when = AT_.whenFromWords(c.whenWords, today);
          if (when && when.date > today) continue;
          if (!steps.some(x => x.kind === "log_conversation" && firstOf(x.who) === firstOf(c.who))) steps.unshift(c);
        }
        return { ai: "on", steps };
      }
    } catch (e) {
      console.error("[atlas] read failed:", e && e.status ? e.status : "", String(e && e.message || e).slice(0, 160));
      late = CL.isLate(e); limit = BD.limitOf(e);
      await recordAiFallback(orgId, "atlas", e).catch(() => {});
    }
    return { ai: "failed", late, limit, steps: CN.read(text) || AT_.readInCode(text) };   // ATLAS-12 item 4: a call she reports, read in code
  }
  return { ai: "off", steps: CN.read(text) || AT_.readInCode(text) };
}

// The email's words: the model when AI is on, else the template. Never a
// fact: the run's own check refuses a draft that states one she did not say.
async function writeDraft(orgId, { firstName, opening, words, month, thanks, meet, aboutThem = "", facts = [], fact = null, gift = null, onWords = null, ctx = null, fullName = "" }) {
  // SPEED-3: the voice, the switch and the module are read at once, not in turn.
  // ATLAS-5: once per request (ctx), however many emails it drafts.
  const c = ctx || {};
  const [AT_, voice, gate, DA] = await Promise.all([AT(), c.voice || (c.voice = orgVoice(orgId)), c.gate || (c.gate = agentGate(orgId)), import("../shared/draftAbout.js")]);   // ATLAS-3: in the org's voice
  // FLOWS-10 item 5 / FLOWS-18 (W-1113-Donors-26): the template names one real fact from their record
  // and opens with the About note's detail (shared/draftAbout.js draftTemplate).
  const template = DA.draftTemplate({ firstName, fullName, opening, fact, thanks, meet, month, aboutThem, voice });
  if (!gate.ok || !firstName) return template;   // FIX-212: with no name to use, the template that opens "Hello,"
  try {
    const prompt = AT_.buildDraftPrompt({ firstName, words, month, aboutThem, facts, signoff: voice.signoff || "" });
    const args = { model: ATLAS_MODEL(), max_tokens: 400, thinking: { type: "disabled" }, system: prompt.system, messages: prompt.messages,
      tools: [{ name: AT_.DRAFT_TOOL.name, description: AT_.DRAFT_TOOL.description, strict: true, input_schema: AT_.DRAFT_TOOL.input_schema }],
      tool_choice: { type: "tool", name: AT_.DRAFT_TOOL.name } };
    const timeout = Math.max(5000, ATLAS_ANSWER_MS() - 5000);   // ATLAS-4: the template past 15 s
    // SPEED-3: streamed, so her first words show while the rest is written. The same call and answer.
    const msg = onWords ? await DS.streamTool(anthropicFor(orgId), args, { timeout, onWords })
      : await anthropicFor(orgId).messages.create(args, { timeout, maxRetries: 0 });
    const use = (msg.content || []).find(b => b.type === "tool_use" && b.name === AT_.DRAFT_TOOL.name);
    const out = use && use.input;
    // The month she asked to meet in must be in it; otherwise the template is.
    // FLOWS-18: and a draft whose opening lines leave out the About note's detail is not used.
    // HONEST-2 item 6: and one carrying a note's label ("QA", "About:") or naming nobody is not used.
    if (out && out.body && out.subject && require("../server/atlas/draftGift").names(out.body, gift) && (!meet || !month || out.body.includes(month)) && DA.opensWithAbout(out.body, aboutThem, { name: fullName || firstName })
      && (await import("../shared/suggestionGuard.js")).guardDraft(`${out.subject}\n${out.body}`, { donor: { name: fullName || firstName } }).ok) return { subject: String(out.subject).slice(0, 200), body: String(out.body).replace(/\s+—\s+|—/g, ", ").slice(0, 4000) };
  } catch (e) {
    console.error("[atlas] draft failed:", e && e.status ? e.status : "", String(e && e.message || e).slice(0, 160));
    await recordAiFallback(orgId, "atlas.draft", e).catch(() => {});
  }
  return template;
}

// ATLAS-3: the greeting and sign-off the org taught Steward (Settings, its
// writing samples; shared/draftNote.js voiceFrom). Not ready: none.
async function orgVoice(orgId) {
  const [o] = await query("SELECT voice_samples FROM orgs WHERE id=?", [orgId]);
  let s = o && o.voice_samples;
  if (typeof s === "string") { try { s = JSON.parse(s || "[]"); } catch { s = []; } }
  const D = await import("../shared/draftNote.js");
  const v = D.voiceFrom(Array.isArray(s) ? s : []);
  return v.ready ? v : { signoff: null, signature: null };
}

// Every name and place in the steps, resolved; the questions it leaves.
async function resolveAll(orgId, steps, { today, onPage, talkedAbout = null, answers = {}, all: allP = null, req = null }) {
  const all = await (allP || people(orgId));   // SPEED-3: POST /atlas reads them beside the model
  // FLOWS-16 item 3: "him" is the person the conversation was about, before the page's record.
  let lastWho = talkedAbout ? talkedAbout.name : onPage ? onPage.name : "";
  const whoCache = new Map();
  const questions = [];
  const ask = (q) => { if (!questions.some(x => x.id === q.id)) questions.push(q); };
  for (const [i, st] of steps.entries()) {
    // ATLAS-7: a group ask asks its window (with live counts) and its journey; it names no one person.
    if (st.kind === "group_plan") {
      await GA.resolve({ query, orgId, today, asHer: (method, path, body) => asHer(req, method, path, body) }, st, answers, ask);
      st.index = i;
      continue;
    }
    // TRUTH-3: each name in a giving question is its own person. A name that
    // matches several people asks "Which Walter?" with each one's lifetime;
    // it never adds them together.
    if (st.kind === "giving_total") {
      st.donorIds = []; st.missing = [];
      for (const who of st.whos || []) {
        const key = String(who).toLowerCase(), home = await HA.householdOf(who, st.words, all);
        if (home) { st.donorIds.push(...home.memberIds); if (st.whos.length === 1) st.home = home; else st.together = true; continue; }
        const said20 = talkedAbout && key === String(talkedAbout.name || "").toLowerCase() ? { state: "matched", id: talkedAbout.id } : null;   // ATLAS-20 item 4: "they" is that record
        if (!whoCache.has(key)) whoCache.set(key, said20 || (onPage && (key === onPage.name.toLowerCase() || key === first(onPage.name).toLowerCase()) ? { state: "matched", id: onPage.id } : await resolvePerson(orgId, who, all)));
        const r = whoCache.get(key), qid = `p:${key}`;
        if (r.state === "matched") st.donorIds.push(r.id);
        else if (r.state === "choices") {   // ATLAS-12 item 2: "Two people match: A ($X) and B ($Y). Which one?", Both sums
          const got = WP.picked(answers[qid], r.options.slice(0, 8));
          if (got) { st.donorIds.push(...got); if (got.length > 1) st.together = true; }
          else ask(WP.givingQuestion(qid, who, await personOptions(orgId, r.options, today), { more: Math.max(0, r.options.length - 8), nearMiss: !!r.near }));
        } else st.missing.push(who);
      }
      st.donorIds = [...new Set(st.donorIds)];
      st.index = i;
      continue;
    }
    // ATLAS-3: "link Stephen and Margaret" is two people related, never a merge,
    // whatever the read said. A merge is only ever her word for one.
    if (st.kind === "merge" && !/\b(merge|combine|duplicates?|same person)\b/i.test(st.words) && /\b(link|connect|related|married|spouses?|partners?)\b/i.test(st.words)) st.kind = "link";
    // ATLAS-3: "remind me to call her" names the person she was just talking about.
    // FLOWS-16 item 3: and "follow up next week", said right after asking about someone, is them too.
    if (MAY_PERSON.has(st.kind) && !st.who) st.who = RQ.nameInWords(st.words) || "";   // the name she said, on any page
    if (MAY_PERSON.has(st.kind) && !st.who && lastWho && (/\b(her|him|them|she|he|they)\b/i.test(st.words) || RQ.pointsAtSomeone(st.words))) st.who = lastWho;
    if (NEEDS_PERSON.has(st.kind) || (MAY_PERSON.has(st.kind) && st.who)) {
      if (!st.who) st.who = SN.familyIn(st.words) || "";   // ATLAS-18 item 4: "the Smiths" said is never the page's record
      if (!st.who || PRONOUN.test(st.who)) st.who = lastWho || st.who;
      if (st.who && !PRONOUN.test(st.who)) lastWho = st.who;
      const key = String(st.who || "").toLowerCase();
      if (key && !PRONOUN.test(key)) {
        if (!whoCache.has(key)) {
          let r = st.exactId && all.some(p => p.id === st.exactId) ? { state: "matched", id: st.exactId }   // ATLAS-12 item 6: briefAsk matched the whole name
            : onPage && (key === onPage.name.toLowerCase() || key === first(onPage.name).toLowerCase()) ? { state: "matched", id: onPage.id } : await resolvePerson(orgId, st.who, all);
          // The person she is on answers "which Margaret?" for the name that matches them.
          if (r.state === "choices" && onPage && r.options.some(o => o.id === onPage.id)) r = { state: "matched", id: onPage.id };
          whoCache.set(key, r);
        }
        const r = whoCache.get(key);
        const qid = `p:${key}`;
        if (r.state === "matched") st.donorId = r.id;
        else if (r.state === "choices") {
          if (answers[qid] && r.options.some(o => o.id === answers[qid])) st.donorId = answers[qid];
          else ask({ id: qid, kind: "person", said: st.who, sentence: `Which ${st.who}?`, options: await personOptions(orgId, r.options, today),
            more: Math.max(0, r.options.length - 8), nearMiss: !!r.near });
        } else st.notFound = true;
      } else st.noWho = true;
      if ((st.kind === "merge" || st.kind === "link") && st.target) {
        const r2 = await resolvePerson(orgId, st.target, all);
        if (r2.state === "matched") st.otherId = r2.id;
        // ATLAS-3: "which Margaret?" for the second person of a link, asked like the first.
        else if (st.kind === "link" && r2.state === "choices") {
          const q2 = `p:${String(st.target).toLowerCase()}`;
          if (answers[q2] && r2.options.some(o => o.id === answers[q2])) st.otherId = answers[q2];
          else ask({ id: q2, kind: "person", said: st.target, sentence: `Which ${st.target}?`, options: await personOptions(orgId, r2.options, today), more: Math.max(0, r2.options.length - 8), nearMiss: !!r2.near });
        }
      }
      // ATLAS-3: the relation, from her words; when they don't say, one click.
      if (st.kind === "link") {
        st.relation = AN.linkKind(st.words);
        const q3 = `rel:${String(st.who).toLowerCase()}:${String(st.target).toLowerCase()}`;
        if (!st.relation && answers[q3] && AN.LINK_WORD[answers[q3]]) st.relation = answers[q3];
        else if (!st.relation && st.target) ask({ id: q3, kind: "relation", said: st.words, sentence: `How are ${st.who} and ${st.target} related?`,
          options: AN.LINK_CHOICES.map(([id, name, detail]) => ({ id, name, detail })) });
      }
    }
    const tk = TARGET_KIND[st.kind];
    if (tk) {
      const r = await resolveTarget(orgId, tk, st.target, today, st.kind === "register_for_event");
      const qid = `${tk}:${String(st.target || "").toLowerCase()}`;
      if (r.state === "matched") { st.targetId = r.row.id; st.targetName = r.row.name; st.targetDate = r.row.date || null; }
      else if (answers[qid] && r.options.some(o => o.id === answers[qid])) { const o = r.options.find(x => x.id === answers[qid]); st.targetId = o.id; st.targetName = o.name; st.targetDate = o.date || null; }
      else if (r.options && r.options.length) ask({ id: qid, kind: tk, said: st.target, sentence: `Which ${tk}${st.target ? ` did you mean by "${st.target}"` : ""}?`,
        options: r.options.map(o => ({ id: o.id, name: o.name, detail: o.date ? o.date : "" })) });
      else st.targetMissing = true;
    }
    st.index = i;
  }
  return { steps, questions };
}

// ── RUN EVERYTHING ──────────────────────────────────────────────────────────
// One instruction row per request (the runs hang off it), one run per step.
async function runStep(req, m, insId, step) {
  const orgId = req.user.orgId;
  const A = await AS();
  const E = engine();
  const ppl = await E.agentReadPeople(orgId, { ids: [step.donorId, step.otherDonorId].filter(Boolean) });
  const plan = A.compilePlan([step], { people: ppl, reads: "your words" });
  const out = await E.agentRunPlan(orgId, { id: insId, text: m.text, plan, authorization: A.AUTH_DRAFT, grounded: m.text },
    { userId: req.user.userId, auth: req.headers.authorization || null });
  await run("UPDATE voice_memos SET run_ids = run_ids || ?::jsonb WHERE id=? AND org_id=?", [JSON.stringify([out.runId]), m.id, orgId]);
  const o = (out.steps || [])[0] || {};
  return { runId: out.runId, outcome: o.outcome, reason: o.reason, entityId: o.entityId || null, ok: o.outcome === A.OUTCOME_DONE || o.outcome === A.OUTCOME_WAITING };
}

const CARDS = require("../server/atlas/cards");   // FIX-198: one card a write
async function addCard(orgId, memoId, card) {
  await CARDS.appendCards(run, orgId, memoId, [card]);
  return card;
}

// ATLAS-3: what a line answered (a list, a person), kept with the request.
// ATLAS-6: the facts an Ask answer carries under its sentence (not the sentence itself).
function answerFacts(body) {
  if (!body || typeof body !== "object") return {};
  const a = body.answer && typeof body.answer === "object" ? (({ sentence, ...rest }) => rest)(body.answer) : {};
  return a;
}
async function saveAnswer(orgId, memoId, actionId, answer) {
  const [x] = await query("SELECT read FROM voice_memos WHERE id=? AND org_id=?", [memoId, orgId]);
  const read = j(x && x.read) || {};
  read.answers = { ...(read.answers || {}), [actionId]: answer };
  await run("UPDATE voice_memos SET read=? WHERE id=? AND org_id=?", [JSON.stringify(read), memoId, orgId]);
}

async function execute(req, m, steps, { today, ai, prior = null }) {
  const orgId = req.user.orgId;
  // SPEED-3: what execute needs before its first step is read at once, not in turn.
  const [AT_, V, AN4, clientSafe, CS, nameRows] = await Promise.all([AT(), VM(), import("../shared/atlasNote.js"), require("../server/shared/clientSafe").privacyFor(orgId),
    import("../shared/clientSafe.js"), query("SELECT id, name FROM donors WHERE org_id=? AND id = ANY(?::text[])",
      [orgId, [...new Set(steps.flatMap(s => [s.donorId, s.otherId]).filter(Boolean))]])]);
  { // ATLAS-4: a labelled line kept in a conversation's note ("Notes: …") is not a step of its own.
    // ATLAS-5: nor is a trailing line kept in a note ("QA A5"): the whole message is the note.
    for (const x of steps) if (x.kind === "note") x.noteText = AN4.noteText(m.text, x);
    const notes = steps.map(x => (x.kind === "log_conversation" ? AN4.conversationNote(m.text, x) : x.kind === "note" ? x.noteText : "")).filter(Boolean).map(n => n.toLowerCase());
    const inNote = x => x.words && notes.some(n => n.includes(String(x.words).toLowerCase().replace(/[.!?;]+$/, "")));
    steps = steps.filter(x => !(["other", "question"].includes(x.kind) && inNote(x)));
    // A second note whose words the first one already holds is the same note.
    const kept = [];
    steps = steps.filter(x => { if (x.kind !== "note") return true; const dup = kept.some(n => n.includes(String(x.words || "").toLowerCase().replace(/[.!?;]+$/, ""))); if (!dup) kept.push(x.noteText.toLowerCase()); return !dup; });
    // ATLAS-5 (W-1108-Atlas-02X): one answer per person, however many times the read asked.
    const seen = new Set();
    steps = steps.filter(x => x.kind !== "about" || !x.donorId || (!seen.has(x.donorId) && seen.add(x.donorId)));
  }
  const names = new Map(nameRows.map(r => [r.id, r.name]));
  const nm = id => names.get(id) || "them";
  const insId = newId("ai");
  const base = { requestId: m.id };
  // ACCESS-1: a viewer's Atlas answers questions and does nothing else. The
  // steps that would log, draft or change are said once and left out, before
  // any of them starts (the server refuses their writes too, in auth.js).
  if (req.user.role === "viewer") {
    const VO = await import("../shared/viewOnly.js");
    const kept = steps.filter(x => VO.ATLAS_READ_KINDS.has(x.kind));
    if (kept.length < steps.length) await logAction(req, { ...base, kind: "refused", state: "refused", line: VO.VIEWER_ATLAS_SENTENCE });
    steps = kept;
  }
  // ACCESS-2: a portfolio user's Atlas reads only their people. A question
  // about the whole org (Ask) and the org's Top 100 read everyone, so they are
  // said once and left out.
  if (require("../server/auth/portfolio").isScoped(req.user)) {
    const kept = steps.filter(x => x.kind !== "question" && x.kind !== "top100" && x.kind !== "population" && x.kind !== "population_call" && x.kind !== "home_figure" && x.kind !== "campaign_ask" && x.kind !== "period_total" && x.kind !== "retention" && x.kind !== "lifetime_total" && x.kind !== "recurring_trouble" && x.kind !== "year_end" && x.kind !== "thanks_sent" && x.kind !== "waiting_post" && x.kind !== "data_changes" && x.kind !== "erased_ask" && x.kind !== "thank_first" && x.kind !== "fund_balance");   // ATLAS-28: the erased line and the thank-you queue are the org's   // ATLAS-22: the org's today   // ATLAS-8, ATLAS-9: the org's lists too
    if (kept.length < steps.length) await logAction(req, { ...base, kind: "refused", state: "refused",
      line: "You see the people assigned to you, so I can only answer about them. Questions about the whole organization are for colleagues who see everyone." });
    steps = kept;
  }
  const cardId = () => newId("vc");
  const log = BD.linesOf(req, m.text, AG.isTask, a => logAction(req, { ...base, ...a }));
  const refusedClients = new Set();
  const missing = new Set();
  let giftCard = null;
  const propose = [];       // SENDS-1: what Save will write
  let signature = null;
  const person = (id, extra = {}) => ({ donorId: id, link: { tab: "donor", donorId: id, ...extra } });
  const heldFor = new Set();   // one held-back card per person and kind of detail
  const holdBack = async (id, words) => {
    const cat = V.sensitiveCategory(words) || "family";
    if (heldFor.has(`${id}:${cat}`)) return;
    heldFor.add(`${id}:${cat}`);
    const c = await addCard(orgId, m.id, { id: cardId(), kind: "sensitive", category: cat, neutral: V.NEUTRAL[cat], quote: words, donorId: id, state: "waiting", title: V.NEUTRAL[cat].replace(/\.$/, "") });
    await log({ kind: "held_back", state: "waiting", waits: true, cardId: c.id, line: `I held back a personal detail about ${first(nm(id))}. Keep it as a note?`, ...person(id), place: "person", placeId: id });
  };

  // ATLAS-3: a thank-you for an amount she named that is not on record (and
  // not in this request) waits for the gift first; no email is written for it.
  // SPEED-3: each person's check at once.
  await Promise.all(steps.filter(st => (st.kind === "draft_email" || st.kind === "send_now") && st.donorId && !steps.some(x => ["gift", "pledge"].includes(x.kind) && x.donorId === st.donorId))
    .map(async st => { st.unrecorded = await AN.unrecordedAmount({ query, orgId, donorId: st.donorId, words: st.words, amountFromWords: AT_.amountFromWords }); }));
  const say = PG.sayer(req, steps.length);
  // Every email starts writing at once, beside the other steps, before
  // anything else is written (SPEED-3: the draft is the slowest call Atlas makes).
  // Its words show on the status line as they come, the first unfinished email's.
  const drafts = new Map();
  const shown = [];
  const showNext = () => { const nx = shown.find(x => !x.done); if (nx && nx.words) PG.words(req, nx.words); };
  for (const st of steps) if ((st.kind === "draft_email" || st.kind === "send_now") && st.donorId && !st.unrecorded && !(clientSafe.on && clientSafe.clientIds.has(st.donorId))) {
    const when = AT_.whenFromWords(st.whenWords, today);
    const me = { done: false, words: "" };
    shown.push(me);
    const onWords = w => { me.words = w; if (shown.find(x => !x.done) === me) PG.words(req, w); };
    drafts.set(st, (async () => {
      const AM = require("./atlasMore");   // FLOWS-10 item 5: the facts Call script reads, About note first
      const [{ gift, line }, [ab], G, fx] = await Promise.all([require("../server/atlas/draftGift").forDraft({ query, orgId, donorId: st.donorId, words: st.words, amountFromWords: AT_.amountFromWords, given: st.gift, name: nm(st.donorId), pending: steps.some(x => ["gift", "pledge"].includes(x.kind) && x.donorId === st.donorId) }), query("SELECT about_them FROM donors WHERE id=? AND org_id=?", [st.donorId, orgId]), import("../shared/greeting.js"), AM.facts(orgId, st.donorId, req.user).catch(() => null)]), plain = !!(gift && gift.plain); st.giftLine = line;   // FIX-84 item 1: the gift a thank-you is about, or a plain note
      return writeDraft(orgId, { fullName: nm(st.donorId), aboutThem: (ab && ab.about_them) || "", facts: [gift && gift.line, ...(fx ? AM.factLines(fx).filter(l => !/^What the team wrote about them/.test(l)) : [])].filter(Boolean), gift, fact: gift ? gift.fact : AM.oneFact(fx), firstName: require("../shared/spokenName.cjs").spokenFirst(nm(st.donorId)), opening: G.greetingLine({ name: nm(st.donorId) }), words: plain ? require("../server/atlas/draftGift").PLAIN_WORDS : st.words, month: when ? AT_.monthWord(when.date) : "",
        thanks: !plain && /\bthank/i.test(st.words), meet: /\bmeet|meeting|lunch|coffee|visit|sit down\b/i.test(st.words), onWords, ctx: req.atlasCtx || (req.atlasCtx = {}) });
    })().finally(() => { me.done = true; showNext(); }));
    drafts.get(st).catch(() => {});   // awaited at its step; never an unhandled rejection before then
  }
  await Promise.all([
    run(`INSERT INTO agent_instructions (id,org_id,text,kind,status,send_authorization,persona,created_by,created_by_name,turned_on_by,turned_on_by_name,turned_on_at)
             VALUES (?,?,?,'task','done','draft','atlas',?,?,?,?,NOW())`, [insId, orgId, m.text, actor(req).id, actor(req).name, actor(req).id, actor(req).name]),
    run("UPDATE voice_memos SET instruction_id=? WHERE id=? AND org_id=?", [insId, m.id, orgId]),
  ]);
  const before = [...(req.took || [])], back = prior ? prior.took : [];   // FIX-232: each step's lines keep what that step took to read
  for (const st of steps) {
    const id = st.donorId;
    req.took = new Set([...before, ...(st.follows || st.kind === "question" ? back : [])]);
    // A client in privacy mode: nothing about them is written, kept or read.
    if (id && clientSafe.on && clientSafe.clientIds.has(id)) {
      if (!refusedClients.has(id)) { refusedClients.add(id); await log({ kind: "refused", state: "refused", line: AT_.REFUSE.client(nm(id)) }); }
      continue;
    }
    if ((NEEDS_PERSON.has(st.kind) || (MAY_PERSON.has(st.kind) && st.notFound)) && !id) {
      // Somebody not in Steward is said once, however many steps name them.
      const key = String(st.who || "").toLowerCase();
      if (!missing.has(key)) {
        missing.add(key);
        if (st.notFound) await log({ kind: "not_found", state: "refused", line: SN.notFoundLine(st.who, AT_.REFUSE.not_found(st.who)) });
        // ATLAS-7: no_who is only for a one-person ask; words naming a group are said as a group.
        else if (!["merge"].includes(st.kind)) await log({ kind: "not_found", state: "refused", line: GA.namesGroup(st.words) ? GA.GROUP_LINE : AT_.REFUSE.no_who });
      }
      if (st.kind !== "merge") continue;
    }
    if (TARGET_KIND[st.kind] && !st.targetId) {
      await log({ kind: "not_found", state: "refused", line: `I couldn't find a ${TARGET_KIND[st.kind]} called "${st.target}", so I left that out.` });
      continue;
    }
    say(st, id ? nm(id) : "");
    const held = V.sensitiveCategory(st.words) && ["note", "log_conversation", "other", "personal_detail"].includes(st.kind);
    if (st.kind === "personal_detail" || (held && st.kind === "note")) { await holdBack(id, st.words); continue; }
    switch (st.kind) {
      case "came_to_event":
      case "register_for_event": {
        const happened = !st.targetDate || st.targetDate <= today;
        // She says they came to an event that is still ahead: it can't be marked yet.
        if (st.kind === "came_to_event" && !happened) {
          await log({ kind: "attended", state: "refused", line: `${st.targetName} is on ${AT_.dayWords(st.targetDate, today)} and hasn't happened yet, so I didn't mark ${first(nm(id))} as attended.`,
            donorId: id, place: "event", placeId: st.targetId, link: { tab: "events", eventId: st.targetId } });
          break;
        }
        const attend = st.kind === "came_to_event";
        const r = await runStep(req, m, insId, { tool: attend ? "mark_attended" : "register_event", donorId: id, eventId: st.targetId, eventName: st.targetName, citesRows: [id] });
        const line = r.ok ? (attend ? `Marked ${nm(id)} as attended at ${st.targetName}.` : `Added ${nm(id)} to the ${st.targetName} guest list.`)
          : `I couldn't ${attend ? "mark" : "add"} ${first(nm(id))} ${attend ? "at" : "to"} ${st.targetName}: ${r.reason || "it did not run"}.`;
        await log({ kind: attend ? "attended" : "registered", state: r.ok ? "done" : "failed", runId: r.runId, undoable: r.ok, line, donorId: id,
          place: "event", placeId: st.targetId, link: { tab: "events", eventId: st.targetId } });
        break;
      }
      case "gift":
      case "pledge": {
        // ATLAS-15 item 2: her own words hold the amount; the model's "$6,345" never drops the .50 she said.
        const cents = GC.exactCents(AT_.amountFromWords(st.amountWords || st.words), st.words, m.text);
        if (!cents) { await log({ kind: "not_found", state: "refused", line: `I didn't catch the amount ${first(nm(id))} ${st.kind === "gift" ? "gave" : "pledged"}, so I left it for you.` }); break; }
        const c = await addCard(orgId, m.id, { id: cardId(), kind: "money", moneyKind: st.kind, cents, fundId: null, fundName: null, donorId: id, quote: st.words, state: "waiting",
          title: st.kind === "gift" ? `Record a ${AT_.usd(cents)} gift from ${first(nm(id))}?` : `Record a pledge of ${AT_.usd(cents)} from ${first(nm(id))}?` });
        if (st.kind === "gift") giftCard = c;
        await log({ kind: st.kind, state: "waiting", waits: true, cardId: c.id, line: `${AT_.usd(cents)} ${st.kind} from ${nm(id)}: tap to record.`, donorId: id,
          place: "gifts", placeId: id, link: { tab: "donor", donorId: id, section: "giving" } });
        break;
      }
      case "send_receipt": {
        if (!giftCard) { await log({ kind: "not_found", state: "refused", line: "I need the gift first, then the receipt can go. Tell me the amount." }); break; }
        const c = await addCard(orgId, m.id, { id: cardId(), kind: "thanks", afterCard: giftCard.id, giftId: null, donorId: id, cents: giftCard.cents, state: "waiting",
          title: `Send ${first(nm(id))} the receipt and thank-you`, detail: `For the ${AT_.usd(giftCard.cents)} gift, once it is recorded` });
        await log({ kind: "receipt", state: "waiting", waits: true, cardId: c.id, line: `Receipt and thank-you to ${first(nm(id))}: tap to send, after the gift.`, donorId: id,
          place: "gifts", placeId: id, link: { tab: "donor", donorId: id, section: "giving" } });
        break;
      }
      case "send_now":
      case "draft_email": {
        const when = AT_.whenFromWords(st.whenWords, today);
        const meet = /\bmeet|meeting|lunch|coffee|visit|sit down\b/i.test(st.words);
        const thanks = /\bthank/i.test(st.words);
        const month = when ? AT_.monthWord(when.date) : "", fn = first(nm(id));
        if (st.unrecorded) {
          const c = await addCard(orgId, m.id, { id: cardId(), kind: "money", moneyKind: "gift", cents: st.unrecorded, fundId: null, fundName: null, donorId: id, quote: st.words, state: "waiting",
            title: `Record a ${AT_.usd(st.unrecorded)} gift from ${fn}?` });
          giftCard = c;
          await log({ kind: "gift", state: "waiting", waits: true, cardId: c.id, line: AN.recordFirstLine(AT_.usd(st.unrecorded), nm(id)), donorId: id,
            place: "gifts", placeId: id, link: { tab: "donor", donorId: id, section: "giving" } });
          break;
        }
        const { subject, body } = await drafts.get(st); if (st.giftLine) await log({ kind: "answer", state: "done", line: st.giftLine, donorId: id });
        const noAsk = await require("../server/shared/draftAsks").draftRefusal(query, orgId, { id, name: nm(id) }, { subject, body }); if (noAsk) { await log({ kind: "refused", state: "refused", line: noAsk, donorId: id }); break; }   // FIX-159
        // SENDS-1: proposed, signed, written only on Save. The email is the draft alone; "remind me" is her tick.
        if (signature == null) signature = await PROP.signatureFor(orgId, req.user.userId).catch(() => "");
        propose.push({ pid: newId("pi"), kind: "draft", donorId: id, name: nm(id), subject, body: PROP.withSignature(body, signature), thanks, meet, month,
          remindMe: false, remindDue: when ? when.date : AT_.addDays(today, 7), remindTitle: meet ? `Book the meeting with ${nm(id)}` : `Follow up with ${nm(id)} about the email` });
        if (st.kind === "send_now") await log({ kind: "refused", state: "refused", line: AT_.REFUSE.send_now });
        break;
      }
      case "reminder": {
        const when = AT_.whenFromWords(st.whenWords || st.words, today) || AT_.whenFromWords(st.words, today) || { date: AT_.addDays(today, 7) };
        // Her words without the when ("the first week of January"), and a
        // pronoun said as the person ("thank him" is "Thank Henrik").
        // ATLAS-5: the words that named the day come out wherever they sit ("Remind me next Tuesday to call Sterling").
        const said = when.said ? new RegExp(`\\s*\\b${String(when.said).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b\\s*`, "i") : null;
        let label = String(st.words || "Follow up").replace(said || /$^/, " ").replace(/\s+/g, " ").trim().replace(/^(remind me\s+)?(to\s+)?/i, "")
          .replace(/\s*\b((the|in the|by the|on the|in|by|on)\s+)?(in the new year|new year|after thanksgiving|next week|tomorrow|in \w+ (days?|weeks?|months?)|on \w+day|(first week of |early |mid |late |end of )?(january|february|march|april|may|june|july|august|september|october|november|december)( \d+)?)\b.*$/i, "").trim() || "Follow up";
        if (id) label = label.replace(/\b(him|her|them)\b/i, first(nm(id)));
        // FLOWS-16 item 3: a follow-up with nobody to attach it to is a question, never a Save that writes 0 things.
        else { await log({ kind: "not_found", state: "refused", line: RQ.NO_PERSON_LINE }); break; }
        const lbl = st.title || label[0].toUpperCase() + label.slice(1);   // ATLAS-12 item 4: a call note's follow-up keeps what they said
        propose.push({ pid: newId("pi"), kind: "follow_up", donorId: id || null, name: id ? nm(id) : null, title: lbl, due: when.date });   // SENDS-1
        break;
      }
      case "add_to_journey":
      case "remove_from_journey": {
        const start = st.kind === "add_to_journey";
        const r = await runStep(req, m, insId, { tool: start ? "start_journey" : "stop_journey", donorId: id, journeyId: st.targetId, journeyName: st.targetName, citesRows: [id] });
        await log({ kind: start ? "journey_added" : "journey_removed", state: r.ok ? "done" : "failed", runId: r.runId, undoable: r.ok,
          line: r.ok ? (start ? `Added ${first(nm(id))} to ${st.targetName}.` : `Took ${first(nm(id))} out of ${st.targetName}.`) : `I couldn't ${start ? "add" : "take"} ${first(nm(id))} ${start ? "to" : "out of"} ${st.targetName}: ${r.reason}.`,
          donorId: id, place: "journey", placeId: st.targetId, link: { tab: "journeys", journeyId: st.targetId } });
        break;
      }
      case "add_to_group":
      case "remove_from_group": {
        const add = st.kind === "add_to_group";
        const r = await runStep(req, m, insId, { tool: add ? "add_to_group" : "remove_from_group", donorId: id, groupId: st.targetId, groupName: st.targetName, citesRows: [id] });
        await log({ kind: add ? "group_added" : "group_removed", state: r.ok ? "done" : "failed", runId: r.runId, undoable: r.ok,
          line: r.ok ? (add ? `Added ${first(nm(id))} to ${st.targetName}.` : `Took ${first(nm(id))} out of ${st.targetName}.`) : `I couldn't change ${st.targetName}: ${r.reason}.`,
          donorId: id, place: "group", placeId: st.targetId, link: { tab: "groups", groupId: st.targetId } });
        break;
      }
      case "log_conversation": {
        const V2 = V.conversationKind(st.how, st.words);
        const when = AT_.whenFromWords(st.whenWords, today);
        const date = when && when.date <= today ? when.date : today;
        // ATLAS-4: the note is her words as typed, labels and all (shared/atlasNote.js).
        const keep = V.stripSensitive((await import("../shared/atlasNote.js")).conversationNote(m.text, st));
        const label = V.HOW_LABEL[V2.how] || "Conversation";
        // SENDS-1: proposed; logged only on Save.
        propose.push({ pid: newId("pi"), kind: "call", donorId: id, name: nm(id), label, how: V2.how, convKind: V2.kind, date,
          note: (new RegExp(`\\b${label}\\b`, "i").test(keep.text) || /\b(call|lunch|coffee|meeting|visit|tour|dinner|breakfast|met|spoke|talked)\b/i.test(keep.text) ? keep.text : `${label}. ${keep.text}`).slice(0, 2000) });
        for (const h of keep.held) await holdBack(id, h);
        break;
      }
      case "note": {
        propose.push({ pid: newId("pi"), kind: "note", donorId: id, name: nm(id), note: String(st.noteText || st.words || "") });   // SENDS-1; ATLAS-5: her whole message
        break;
      }
      case "merge": {
        if (id && st.otherId && id !== st.otherId) {
          const r = await runStep(req, m, insId, { tool: "propose_merge", donorId: id, otherDonorId: st.otherId, citesRows: [id, st.otherId] });
          await log({ kind: "refused", state: "refused", runId: r.runId, line: r.ok ? AT_.REFUSE.merge : AT_.REFUSE.merge_one, link: { tab: "data-health" }, place: "data_health" });
        } else await log({ kind: "refused", state: "refused", line: AT_.REFUSE.merge_one, link: { tab: "data-health" } });
        break;
      }
      case "recurring_change":
        await log({ kind: "refused", state: "refused", line: AT_.REFUSE.recurring_change(id ? nm(id) : ""), ...(id ? person(id, { section: "giving" }) : {}) });
        break;
      case "find":
        await log({ kind: "found", state: "done", line: `Here's ${nm(id)}.`, ...person(id) });
        break;
      case "giving_total": {
        // ATLAS-6: a period's amount reads that period (shared/numbers), each gift quoted from its row;
        // a forecast says what is known instead. Lifetime only when no period was named.
        if (st.period && (st.donorIds || []).length) {
          const pa = await GR.periodAnswer(query, orgId, st.donorIds, st.period, today);
          const miss6 = (st.missing || []).length ? ` I couldn't find ${st.missing.join(" or ")} in Steward.` : "";
          const first6 = pa.people[0] ? pa.people[0].name.split(/\s+/)[0] : "they";
          const fy6 = pa.people.reduce((x, p) => x + p.cents, 0);
          const line6 = st.home ? HA.periodLine(st.home, pa.people, GR.soFar(st.period, today), { predict: st.predict }) : st.predict ? `I can't predict next year's giving, but ${fy6 > 0 ? `${first6} gave ${GT.usd(fy6)} ${st.period.words}` : `${first6} hasn't given anything ${st.period.words}`}.` : pa.sentence + miss6;
          const aid6 = await log({ kind: "answer", state: "done", line: line6, ...(pa.people.length === 1 || st.home ? person(st.home ? st.home.primaryId : pa.people[0].id, { section: "giving" }) : {}) });
          await saveAnswer(orgId, m.id, aid6, { type: "giving", period: pa.period, rows: pa.rows, definition: pa.definition });
          break;
        }
        // TRUTH-3: every figure from shared/numbers, the sum in code.
        const ppl = await GT.figuresFor(query, orgId, st.donorIds || []);
        const miss = (st.missing || []).length ? ` I couldn't find ${st.missing.join(" or ")} in Steward, so ${st.missing.length === 1 ? "that name is" : "those names are"} not in it.` : "";
        const ans = ppl.length ? GT.answerFor(ppl, { together: !!st.together || /\btogether|combined|between them\b/i.test(st.words || "") }) : null;
        const aidT = await log({ kind: "answer", state: "done", line: ans ? (st.home ? HA.lifetimeLine(st.home, ppl) : ans.sentence) + miss : `I couldn't find ${(st.whos || []).join(" or ") || "them"} in Steward.`,
          ...(ppl.length === 1 || st.home ? person(st.home ? st.home.primaryId : ppl[0].id, { section: "giving" }) : {}) });
        if (ppl.length) await saveAnswer(orgId, m.id, aidT, { type: "giving_total", donorIds: ppl.map(p => p.id), totalCents: ans.totalCents });   // ATLAS-11 item 3: Tell me more goes on from it
        break;
      }
      case "setting_fact": {   // ATLAS-6: from the org's settings and the team's titles, never a lookup that can't find them
        const of6 = await GR.orgFactAnswer(query, orgId, st.fact);
        await log({ kind: "answer", state: "done", line: of6 ? of6.sentence : "I couldn't read that from your settings just now." });
        break;
      }
      case "cant_know": await log({ kind: "answer", state: "done", line: st.line, ...(st.link ? { link: st.link } : {}) }); break;   // ATLAS-6: said plainly, never the question echoed
      case "in_context": {   // ATLAS-14: a hard line, an answer about the screen, or a fix's card (Approve writes it)
        if (st.refused) { await log({ kind: "refused", state: "refused", line: st.line }); break; }
        if (st.fixId) await IC.attach({ run }, orgId, st.fixId, m.id);
        for (const it of st.propose || []) {
          if (it.kind === "draft" && signature == null) signature = await PROP.signatureFor(orgId, req.user.userId).catch(() => "");
          propose.push({ pid: newId("pi"), ...it, ...(it.kind === "draft" ? { body: PROP.withSignature(it.body, signature) } : {}) });
        }
        await log({ kind: "answer", state: "done", line: st.line, ...(st.donorId ? person(st.donorId) : {}) });
        break;
      }
      case "group_plan": await log(await GA.propose({ req, query, run, asHer: (method, path, body) => asHer(req, method, path, body), memoId: m.id, step: st, today })); break;   // ATLAS-7
      case "top100": await log(await require("../server/majorGifts/top100Atlas").answer({ req, query, step: st, today, top100Rows: require("../server/majorGifts/top100").top100Rows })); break;   // TOP100-1
      case "about": {
        // ATLAS-3: what Steward knows about them, not only their numbers.
        const pa = await (st.news ? require("../server/atlas/whatsNew").answer : AN.personAnswer)({ query, orgId, donorId: id, name: nm(id), today, viewer: req.user });   // SIGNALS-1: "what's new with ..."
        const aid = await log({ kind: "answer", state: "done", line: pa ? `${st.lead ? st.lead + " " : ""}${pa.spoke}` : `I couldn't read ${nm(id)}'s record just now.`, ...person(id) });   // FIX-77 item 3: "The sixth on that list is …"
        if (pa) await saveAnswer(orgId, m.id, aid, { type: "person", ...pa });
        break;
      }
      case "link": {
        if (!st.otherId) { await log({ kind: "not_found", state: "refused", line: st.target ? AT_.REFUSE.not_found(st.target) : "Who should I link them to? Say both names." }); break; }
        const r = await asHer(req, "POST", `/donors/${id}/relationships`, { relatedDonorId: st.otherId, relationshipType: st.relation });
        const ok2 = r.status === 201 || r.status === 409;
        await log({ kind: "linked", state: ok2 ? "done" : "failed", donorId: id, place: "person", placeId: id, link: { tab: "donor", donorId: id, ...(r.status === 201 ? { relationshipId: r.body.id } : {}) },
          line: r.status === 201 ? `Linked ${nm(id)} and ${nm(st.otherId)} (${AN.LINK_WORD[st.relation]}).` : r.status === 409 ? `${nm(id)} and ${nm(st.otherId)} are already linked.`
            : `I couldn't link ${first(nm(id))} and ${first(nm(st.otherId))}: ${(r.body && r.body.error) || "it did not go through"}.` });
        break;
      }
      case "bare_name": {   // ATLAS-23 item 4: several people by the name she said, each with their lifetime
        const o23 = await require("../server/atlas/bareName").runMany(st, { query, orgId });
        const aid23 = await log({ kind: "answer", state: "done", line: o23.line });
        if (o23.answer) await saveAnswer(orgId, m.id, aid23, o23.answer);
        break;
      }
      case "campaign_ask": {   // ATLAS-11 item 1: Home's own card for the goal she named
        const o11 = await (st.truth ? require("../server/atlas/groundTruth") : CA).run(st, { query, orgId, get: p => asHer(req, "GET", p) });
        const aid11 = await log({ kind: "answer", state: "done", line: o11.line, ...(o11.link ? { link: o11.link } : {}) });
        if (o11.answer) await saveAnswer(orgId, m.id, aid11, o11.answer);
        break;
      }
      case "prior_rows": case "population": case "population_call": case "home_figure": case "period_total": case "retention": case "screen_count": case "today_plan": case "briefing": case "biggest_donor": case "week_changes": case "other_org": case "lifetime_total": case "donor_rank": case "recurring_trouble": case "compare_two": case "year_end": case "closest_figure":   // ATLAS-18; ATLAS-15: a screen's own count; ATLAS-8, ATLAS-9: rows on a screen; ATLAS-13: the org's total; ATLAS-17: briefings, rankings, another org
        await RS.run(st, { log, save: (aid, ans) => saveAnswer(orgId, m.id, aid, ans), get: p => asHer(req, "GET", p), query, orgId, parse: j, role: req.user.role, viewer: req.user, opener: lines => require("../server/atlas/briefing").aiOpener(orgId, lines, { gate: req.atlasCtx && req.atlasCtx.gate, model: ATLAS_MODEL() }), words: w => PG.words(req, w) });
        break;
      case "question": {
        // ATLAS-12 item 1: a part of her question that names a population or Home's figure reads the registry, never Ask.
        const reg12 = (RS.read(st.target || st.words, null) || []).filter(x => x.kind !== "question");   // ATLAS-22: a reader that hands a question to Ask
        if (reg12.length) { for (const s12 of reg12) await RS.run(s12, { log, save: (aid, ans) => saveAnswer(orgId, m.id, aid, ans), get: p => asHer(req, "GET", p), query, orgId, parse: j, role: req.user.role, viewer: req.user }); break; }
        // ATLAS-5: something Steward does not keep is said plainly, at once, with no lookup.
        const ck = AT_.cantKnow(st.target || st.words);
        if (ck) { await log({ kind: "answer", state: "done", line: ck }); break; }
        const ctl = new AbortController();
        const leftMs = Math.max(3000, ATLAS_TOTAL_MS() - (Date.now() - (req.atlasT0 || Date.now())));   // FLOWS-13
        const budgetMs = Math.min(ATLAS_ANSWER_MS(), leftMs);
        const budget = setTimeout(() => ctl.abort(), budgetMs);
        const r = await asHer(req, "POST", "/ask", { text: st.target || st.words, ...(prior && prior.context ? { context: prior.context } : {}) }, { signal: ctl.signal })
          .catch(e => ({ status: 504, body: null, timedOut: ctl.signal.aborted, error: e }))
          .finally(() => clearTimeout(budget));
        if (r.timedOut) {
          await log({ kind: "answer", state: "done", link: { tab: "ask", text: st.target || st.words },
            line: `I couldn't look that up just now: I stopped after ${Math.round(budgetMs / 1000)} seconds. Ask me again in a minute, or open it in Ask, where the full answer will finish.` });
          break;
        }
        // ATLAS-16 item 1: whatever Ask planned, a count in a screen family is that screen's, or refused (planBridge.js).
        const pb = r.status < 300 ? PB.stepOf(r.body, { today, words: st.target || st.words }) : null;
        if (pb && pb.refuse) { await log({ kind: "answer", state: "done", line: PB.REFUSAL }); break; }
        if (pb) { for (const s16 of [].concat(pb)) await RS.run(s16, { log, save: (aid, ans) => saveAnswer(orgId, m.id, aid, ans), get: p => asHer(req, "GET", p), query, orgId, parse: j, role: req.user.role, viewer: req.user }); break; }
        // ATLAS-19 item 1: a plan that adds up gifts is said from the screen's function, or the closest one (closestFigure.js).
        const cf = r.status < 300 ? CF.guard(r.body, { words: st.target || st.words, today }) : null;
        if (cf) { for (const s19 of cf) await RS.run(s19, { log, save: (aid, ans) => saveAnswer(orgId, m.id, aid, ans), get: p => asHer(req, "GET", p), query, orgId, parse: j, role: req.user.role, viewer: req.user }); break; }
        if (r.status === 403 && r.body && r.body.error === "major_gifts_only") { await log({ kind: "answer", state: "done", line: RR.MAJOR_GIFTS_LINE }); break; }   // FIX-232: the pipeline question's own words
        const said0 = r.status < 300 && r.body && (r.body.sentence || (r.body.answer && r.body.answer.sentence) || r.body.headline);
        // FIX-61 item 4: Ask could not reach the model, AI was turned off since she asked, or the agent's own look came to nothing:
        // then "Steward doesn't keep that" is not known, so it is not said.
        const cant0 = r.status >= 300 || !said0 || !!AT_.plainCant(st.target || st.words, said0);
        if ((req.atlasBudget && r.body && r.body.couldntLook) || cant0 && (r.status >= 300 || !said0 || (r.body && r.body.couldntLook) || req.atlasUnsure || (ai === "on" && !(await agentGate(orgId)).ok))) { await sayMissed(req, log, st.target || st.words); break; }
        const said1 = AT_.plainCant(st.target || st.words, said0, { failed: req.atlasLookFailed }) || said0;   // ATLAS-5: plain words when Ask can't answer
        // ATLAS-6: every amount and date in the sentence is one Ask read, or the template goes instead.
        const read6 = r.body && typeof r.body === "object" ? (({ sentence, headline, answer, ...rest }) => rest)(r.body) : {};
        let said = said1 && r.status < 300 && said1 !== said0 ? said1 : said1 ? GR.groundedReply(String(said1), GR.factsOf(read6, answerFacts(r.body)), r.body.template || "Here's what I found. Open it in Ask for the details.").sentence : said1;
        // ATLAS-8: a why answer draws its people, and its total foots to them; a figure beside a name is that person's own.
        const why8 = r.status < 300 ? WR.whyAnswer(r.body, { question: st.target || st.words }) : null;
        if (why8 && said) said = WR.whyLine(String(said), why8).sentence;
        if (said && WR.misattributed(String(said), WR.personFacts(r.body && r.body.who, r.body && r.body.people, r.body && r.body.rows)).length)
          said = why8 ? WR.rowsSentence(why8) : (r.body.template || "Here's what I found. Open it in Ask for the details.");
        const def8 = r.status < 300 && said ? require("../server/atlas/populations").countDefinition(r.body) : null;   // ATLAS-8: a count ends with its definition
        if (def8 && !String(said).includes(def8)) said = `${String(said).replace(/\s+$/, "")} ${def8}`;
        if (said) PG.words(req, String(said));   // SPEED-3: the answer's sentence shows while the list is read
        // ATLAS-3: a set of people comes back as the people, with the count and why each matched.
        const list = r.status < 300 && !why8 ? await AN.listAnswer({ ask: r.body, query, orgId, asHer, req, today }).catch(e => { console.error("[atlas] list:", e.message); return null; }) : null;
        const aid = await log({ kind: "answer", state: "done", line: said ? String(said) : "I couldn't answer that just now.", link: { tab: "ask", text: st.target || st.words } });
        if (why8) await saveAnswer(orgId, m.id, aid, why8);
        else if (list) await saveAnswer(orgId, m.id, aid, { type: "list", question: st.target || st.words, ...list });
        break;
      }
      case "undo": {
        await log({ kind: "undo", ...await UNDO.undoLast(req, m.id) });   // FIX-198: the button's own door, and its sentence
        break;
      }
      default:
        // ATLAS-20: every kind rowsSteps answers runs here, so a new reader needs no second list (KINDS is the one list).
        if (RS.KINDS.has(st.kind)) { await RS.run(st, { log, save: (aid, ans) => saveAnswer(orgId, m.id, aid, ans), get: p => asHer(req, "GET", p), query, orgId, parse: j, role: req.user.role, viewer: req.user }); break; }
        // ATLAS-21 item 6: a read that failed or ran out of time says so, never "AI is off" (it is on) or nothing.
        if ((ai === "failed" || req.atlasBudget) && !AG.isTask(m.text)) { if (!req.atlasMissed) await sayMissed(req, log, m.text); req.atlasMissed = true; break; }   // FIX-61: a question, not something to do; said once
        await log({ kind: "cant", state: "refused", line: req.atlasBudget ? req.atlasBudget.sentence : ai === "on" ? AT_.CANT_LINE(st.words) : ai === "failed" ? RS.READ_FAILED : AT_.AI_OFF_REFUSAL });   // ATLAS-11 item 5: the header says AI is off
    }
  }
  // SENDS-1: everything she would have had written is one proposal, saved only by her Save.
  // (A meeting asked for in an email is the draft's "remind me" box, off until she ticks it.)
  if (propose.length) {
    await PROP.storeProposal(orgId, m.id, propose);
    const who = (propose.find(x => x.donorId) || {}).donorId || null;   // the line opens the person it is about
    await log({ kind: "proposal", state: "waiting", waits: true, line: PROP.proposalLine(propose),
      ...(who ? { donorId: who, link: { tab: "donor", donorId: who }, place: "person", placeId: who } : { link: { tab: "tasks" } }) });
  }
}

// SENDS-1 · SAVE. The claim first (server/atlas/proposal.js), then one write per item.
async function saveProposal(req, m, items) {
  const orgId = req.user.orgId;
  const [AT_, AD] = await Promise.all([AT(), ADm()]);
  const today = await atlasToday(orgId);
  const insId = m.instruction_id;
  const log = a => logAction(req, { requestId: m.id, ...a });
  const person = (id, extra = {}) => ({ donorId: id, link: { tab: "donor", donorId: id, ...extra } });
  const fnOf = it => first(it.name || "them");
  let wrote = 0;
  for (const it of items) {
    if (it.skip) { await log({ kind: it.kind === "call" ? "logged" : it.kind === "follow_up" ? "reminder" : it.kind, state: "refused", line: `Left out, as you asked: ${it.kind === "draft" ? `the email to ${fnOf(it)}` : it.kind === "follow_up" ? `"${it.title}"` : `the ${it.kind} for ${fnOf(it)}`}.` }); continue; }
    if (it.kind === "call") {
      const r = await runStep(req, m, insId, { tool: "log_conversation", donorId: it.donorId, kind: it.convKind, how: it.how, date: it.date <= today ? it.date : today, memoId: m.id, note: it.note, citesRows: [it.donorId] });
      await log({ kind: "logged", state: r.ok ? "done" : "failed", runId: r.runId, undoable: r.ok,
        line: r.ok ? `Logged the ${String(it.label || "conversation").toLowerCase()} with ${it.name}, ${AD.dayWithWeekday(it.date, today)}.` : `I couldn't log that: ${r.reason}.`,
        ...person(it.donorId, { section: "timeline" }), place: "person", placeId: it.donorId });
      if (r.ok) wrote++;
    } else if (it.kind === "note") {
      const r = await runStep(req, m, insId, { tool: "log_note", donorId: it.donorId, note: it.note, citesRows: [it.donorId] });
      await log({ kind: "note", state: r.ok ? "done" : "failed", runId: r.runId, undoable: r.ok, line: r.ok ? `Noted on ${it.name}: "${String(it.note).slice(0, 80)}".` : `I couldn't save that note: ${r.reason}.`,
        ...person(it.donorId, { section: "timeline" }), place: "person", placeId: it.donorId });
      if (r.ok) wrote++;
    } else if (it.kind === "follow_up") {
      const r = await runStep(req, m, insId, { tool: "create_task", donorId: it.donorId || undefined, title: it.title, due: it.due, citesRows: it.donorId ? [it.donorId] : [] });
      await log({ kind: "reminder", state: r.ok ? "done" : "failed", runId: r.runId, undoable: r.ok, line: r.ok ? `Reminder for ${AD.dayWithWeekday(it.due, today)}: ${String(it.title).replace(/\.$/, "")}.` : `I couldn't set that reminder: ${r.reason}.`,
        donorId: it.donorId || null, place: "tasks", placeId: r.entityId, link: it.donorId ? { tab: "donor", donorId: it.donorId, section: "thread" } : { tab: "tasks" } });
      if (r.ok) wrote++;
    } else if (it.kind === "draft") {
      const r = await runStep(req, m, insId, { tool: "draft_note", donorId: it.donorId, subject: it.subject, body: it.body, purpose: it.thanks ? "thank_you" : undefined, noThread: true, citesRows: [it.donorId] });
      const what = it.thanks ? "a thank-you" : "an email";
      if (r.ok && r.entityId) {
        await log({ kind: "draft", state: "waiting", waits: true, runId: r.runId, undoable: false,
          line: `Drafted ${what} to ${fnOf(it)}${it.meet ? ` asking to meet${it.month ? ` in ${it.month}` : ""}` : ""}. Review and send.`, donorId: it.donorId,
          place: "communications", placeId: r.entityId, link: { tab: "communications", draftId: r.entityId, donorId: it.donorId } });
        wrote++;
      } else await log({ kind: "draft", state: "failed", line: `I couldn't draft ${what} to ${fnOf(it)}: ${r.reason || "it did not run"}.` });
      if (it.remindMe) {
        const t = await runStep(req, m, insId, { tool: "create_task", donorId: it.donorId, title: it.remindTitle, due: it.remindDue, citesRows: [it.donorId] });
        await log({ kind: "reminder", state: t.ok ? "done" : "failed", runId: t.runId, undoable: t.ok, line: t.ok ? `Reminder for ${AD.dayWithWeekday(it.remindDue, today)}: ${it.meet ? "book the meeting" : String(it.remindTitle).replace(/\.$/, "")}.` : `I couldn't set the reminder: ${t.reason}.`,
          donorId: it.donorId, place: "tasks", placeId: t.entityId, link: { tab: "donor", donorId: it.donorId, section: "thread" } });
        if (t.ok) wrote++;
      }
    }
  }
  await run("UPDATE atlas_actions SET state='done', waits=false, line=? WHERE org_id=? AND request_id=? AND kind='proposal' AND state='waiting'",
    [wrote === 0 ? "Nothing was saved." : `Saved ${wrote === 1 ? "one thing" : `${wrote} things`}.`, orgId, m.id]);   // FLOWS-16 item 3: never "Saved 0 things."
  await run(`UPDATE voice_memos SET read = jsonb_set(read, '{atlas,proposal,savedCount}', to_jsonb(?::int)) WHERE id=? AND org_id=?`, [wrote, m.id, orgId]);
  return wrote;
}

// ── THE DOOR ────────────────────────────────────────────────────────────────
require("../server/atlas/conversation").mount({ query, run, wrap, requireAuth, checkWriteAccess, requestOut, parse: j });   // ATLAS-11 item 4
GC.mount(app, { query, run, wrap, requireAuth, checkWriteAccess, parse: j, actionRow: (o, id) => actionRow(o, id), today: o => atlasToday(o), settle: (o, a) => settleWaiting(o, [a]),   // ATLAS-15 item 2
  setSeparate: (o, a) => CARDS.patchCard(run, o, a.request_id, a.card_id, { separate: true }) });
app.get("/atlas/status", requireAuth, wrap(async (req, res) => {
  const AT_ = await AT();
  const gate = await agentGate(req.user.orgId);
  // ATLAS-13 item 5: on staging, the header line says staging's AI is off (shared/atlasReading.js STAGING_HEADER).
  const offHeader = gate.ok ? null : require("../server/shared/stagingEnv").isStaging() ? (await import("../shared/atlasReading.js")).STAGING_HEADER : null;
  res.json({ name: atlasName(), ai: gate.ok ? "on" : "off", reason: gate.ok ? null : gate.reason, rules: AT_.ATLAS_RULES, aiOffLine: gate.ok ? null : AT_.AI_OFF_LINE, ...(offHeader ? { offHeader } : {}) });
}));

app.post("/atlas", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const t0 = Date.now();
  req.atlasT0 = t0;
  const orgId = req.user.orgId;
  let text = String((req.body && req.body.text) || "").replace(/\s+/g, " ").trim();
  // ATLAS-14 item 1: the record open on screen is the record "her" and "this donor" mean.
  if (!req.body.donorId && req.body.screen && typeof req.body.screen.donorId === "string") req.body.donorId = req.body.screen.donorId;
  if (text.length < TEXT_MIN) return res.status(400).json({ error: "empty", sentence: "Tell me what happened, what to do, or what you want to know." });
  if (text.length > TEXT_MAX) return res.status(400).json({ error: "too_long", sentence: "That's too long for me. Say it in a few sentences." });
  PG.set(req, "Reading what you asked");
  req.atlasQuestion = text;   // ATLAS-8 item 6: kept on every line this request writes
  // SPEED-3: the four reads before the model are independent, so they go at once.
  let [[org], tz, onPage0, prior] = await Promise.all([
    query("SELECT name, agent_paused_at FROM orgs WHERE id=?", [orgId]),
    orgTz(orgId),
    req.body.donorId ? query("SELECT id, name, erased_at FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL", [String(req.body.donorId), orgId]).then(r => r[0] || null) : null,
    // ATLAS-3 · Tell me more: the request before this one carries who it was about.
    AN.priorContext({ query, orgId, userId: actor(req).id, followsId: req.body.followsId, parse: j, viewer: req.user }),
  ]);
  if (org && org.agent_paused_at) return res.status(503).json({ error: "paused", sentence: `${atlasName()} is paused for this organization, so I did nothing.` });
  // SAFE-7 item 3: on an erased person's record, a question about them ("brief me", "tell me about her") is answered
  // with the erasure and no facts; any other question is asked as if no record were open.
  let erasedOnPage = null;
  if (onPage0 && onPage0.erased_at) { erasedOnPage = onPage0; onPage0 = null; }
  const erasedLine = erasedOnPage && ERASED_ASK.test(text) ? ER.ONLY(await ER.erasedAt(orgId, erasedOnPage.id)) : null;
  const today = await atlasToday(orgId, tz);
  // ATLAS-14: the hard lines, a question about the screen, and a fix, read in code before anything else.
  const ic = await IC.read(req, text, req.body, { query, run, actor, today, org: (await query("SELECT vocabulary_json FROM orgs WHERE id=?", [orgId]))[0] || {} });
  if (ic && ic.text) text = ic.text;
  const top = await require("../server/atlas/topDonorDraft").resolve(text, { get: path => asHer(req, "GET", path), query, orgId }); if (top && top.text) text = top.text;   // FIX-81 item 4: "our largest donor" is a person to draft to
  const asked = text;   // AGENT-6: her own words, before a follow-up is rewritten for the readers below
  // ATLAS-15 item 5: "and in October?" is the question before it with the period changed, read the same way.
  const fp = await require("../server/atlas/followPeriod").rewrite(text, prior, { query, orgId });
  if (fp && fp.text) text = fp.text;
  // ATLAS-20 item 4: "how much did they give in December?" after an answer about one person is that person's question.
  const pf = !(fp && fp.text) ? require("../server/atlas/pickFollow").pronoun(text, prior) : null;
  if (pf) text = pf.text;
  let onPage = onPage0;
  if (!onPage && prior && prior.onPage) onPage = prior.onPage;
  const talkedAbout = RQ.personInConversation(prior);   // FLOWS-16 item 3
  PG.lap(req, "setup");
  // SPEED-3: everyone a name could match is read while the model reads her words.
  const all = people(orgId, req);
  all.catch(() => {});
  // ATLAS-5: the org's context once per request: the AI switch, the voice (writeDraft).
  req.atlasCtx = { gate: agentGate(orgId) };
  req.atlasCtx.gate.catch(() => {});
  // ATLAS-7: a group ask ("every donor who gave over 1000 … in my top 100 … a journey") is read in code, never as one person.
  // ACCESS-4: a question about a page the asker can't open (billing, the Major Gifts page) is refused in one sentence.
  const pageNo = require("../server/auth/roleRules").atlasRefusal(text, req.user);
  // FIX-75 item 6: with the Top 100 off, a ranked list of donors (any size) is said to be off, before any model looks.
  const t100Off = erasedLine || pageNo ? null : await require("../server/majorGifts/top100Atlas").offFor(text, { query, orgId });
  const inCtx = !erasedLine && !pageNo && !t100Off && ic && ic.steps ? ic.steps : null;
  const group = erasedLine || pageNo || t100Off || inCtx ? null : await GA.read(text);
  // FLOWS-13 item 6 (W-1114-Atlas-23): what code answers for certain is known before any model is
  // asked. ATLAS-6's shapes (a setting, a thing not kept, a forecast, an amount) and a question that
  // names nothing Steward keeps (server/atlas/noSource.js) skip the model's read and the lookup loop.
  // ATLAS-8: "list them" after an answer, LYBUNT, Home's figures: rows a screen already holds.
  // ATLAS-12: "and the Gala?" after a goal answer (goalAsk.followUp); a brief by any wording, on any name on file (briefAsk). ATLAS-17: another org named (otherOrg.js).
  const other = erasedLine || pageNo || t100Off || inCtx || group ? null : (top && (top.step || (!top.text && { kind: "cant_know", line: top.line, words: text }))) || await require("../server/atlas/groundTruth").readAll(asked, { query, orgId, orgName: (org || {}).name }) || await require("../server/atlas/otherOrg").read(text, { query, orgId, all: await all.catch(() => []) }) || require("../server/atlas/whatsNew").read(text, await all.catch(() => []), onPage || talkedAbout) || require("../server/atlas/firstReaders").read(asked, { prior, all: await all.catch(() => []) });   // ATLAS-27: typed sums before another org's name ("Fundraising shows $X"), then the erased line, which one, budget, a brief
  // AGENT-6: a question is answered by looking (server/atlas/agent); null leaves everything below as it was.
  const looked = erasedLine || pageNo || t100Off || (inCtx && !AG.mayLook(ic, asked)) || group || other || await HA.asked(text, await all.catch(() => [])) ? null : await AG.answer(req, asked, agentLends(req, { today, tz, prior, onPage }));
  req.atlasLookFailed = !!(looked && looked.failed); req.atlasLate = !!(looked && looked.late);
  if (looked && looked.memoId) { PG.lap(req, "agent"); return res.status(201).json({ request: await requestOut(orgId, looked.memoId, req) }); }
  if (req.atlasBudget) req.atlasCtx.gate = BD.gateFor(req);   // FIX-63: the day's AI budget is spent, so no model is asked
  // FIX-61 item 4: the model could not be reached, so Atlas says that and names the page, and no older reader guesses.
  req.atlasUnsure = !!(looked && looked.unsure);
  const missed = looked && looked.failed ? { kind: "cant_know", ...CL.couldntLook(text, { all: await all.catch(() => []), onPage: onPage || talkedAbout, late: req.atlasLate }), words: text } : null;
  const early = missed ? [missed] : erasedLine ? [{ kind: "cant_know", line: erasedLine, words: text }] : pageNo ? [{ kind: "cant_know", line: pageNo, words: text }] : t100Off ? [t100Off] : fp && fp.ask ? [{ kind: "cant_know", line: fp.ask, words: text }] : inCtx ? inCtx : group ? null : other ? [other] : (RS.read(text, prior) || await CA.read(text, { query, orgId }) || await CA.read(GQ.followUp(text, prior) || "", { query, orgId })
    || await CA.readBrief(text, { query, orgId, all: await all.catch(() => []) })   // ATLAS-23 item 2: a briefing on a campaign or fund
    || (SN.read(text) ? [SN.read(text)] : null) || BA.read(text, await all.catch(() => [])) || require("../server/atlas/bareName").read(text, await all.catch(() => []))   // ATLAS-23 item 4: a name alone
    || await answeredInCode(orgId, text, { today, all }));
  const read = group ? { ai: (await req.atlasCtx.gate).ok ? "on" : "off", steps: [group], code: true }
    : early ? { ai: (await req.atlasCtx.gate).ok ? "on" : "off", steps: early, code: true }
    : await readSteps(orgId, text, { today, onPage: onPage ? onPage.name : null, gateP: req.atlasCtx.gate });
  if (read.late) req.atlasLate = true;
  if (read.limit) req.atlasBudget = read.limit;
  // TRUTH-3: "how much did Marlowe and Renee give together" is one question
  // about each named person, answered in code (server/atlas/givingTotal.js),
  // whatever the read made of it. Never /ask with the names run together.
  const gq = early ? null : GT.parseGivingQuestion(text);
  if (gq && !group) read.steps = [{ kind: "giving_total", who: gq.names.join(" and "), whos: gq.names, words: text }];
  // ATLAS-6: a period, an org fact, a thing Steward doesn't keep, a forecast, and
  // each part of a compound question, read in code (server/atlas/grounded.js).
  {
    const [AT6, D6, [o6]] = await Promise.all([AT(), import("../shared/atlasDates.js"), query("SELECT vocabulary_json FROM orgs WHERE id=?", [orgId])]);
    const q6 = early ? null : GR.questionSteps(text, { today, org: o6 || {}, A: AT6, D: D6 });
    if (q6 && !group) read.steps = q6;
  }
  const t1 = Date.now();
  PG.lap(req, "read");
  const { steps, questions } = await resolveAll(orgId, read.steps, { today, onPage, talkedAbout, all, req });
  PG.lap(req, "resolve"); const id = newId("vm");
  const source = req.body.source === "speech" ? "atlas_speech" : "atlas";
  const spoke = questions.length ? (questions.length === 1 ? "One question first, then I'll do all of it." : `${questions.length} questions first, then I'll do all of it.`) : null;
  await run(`INSERT INTO voice_memos (id,org_id,text,source,status,ai,donor_ids,read,cards,run_ids,created_by,created_by_name) VALUES (?,?,?,?,?,?,?,?,'[]','[]',?,?)`,
    [id, orgId, text, source, questions.length ? "needs_answers" : "planned", read.ai === "on" || req.atlasBudget ? "on" : "off",
     JSON.stringify(RQ.donorIdsOf(steps)),
     JSON.stringify({ took: {}, atlas: { steps, questions, spoke, onPage: onPage ? onPage.id : null, follows: prior ? prior.id : null, timings: { readMs: t1 - t0 } } }), actor(req).id, actor(req).name]);
  if (questions.length) return res.json({ request: await requestOut(orgId, id, req) });
  const [m] = await query("SELECT * FROM voice_memos WHERE id=? AND org_id=?", [id, orgId]);
  if (looked && looked.notice) await logAction(req, { requestId: id, kind: "cant", state: "refused", line: looked.notice });   // AGENT-6 item 6
  if (top && top.text) await logAction(req, { requestId: id, kind: "answer", state: "done", line: top.line }); await execute(req, m, steps, { today, ai: read.ai, prior });
  if (looked && looked.usage) await AG.keepUsage(query, orgId, id, looked.usage);
  PG.lap(req, "run");
  await finishRequest(orgId, id, steps, { readMs: t1 - t0, totalMs: Date.now() - t0, laps: req.atlasLaps || [] });
  if (req.audit) req.audit.summary(`${atlasName()}: ${steps.length} ${steps.length === 1 ? "step" : "steps"}`, { count: steps.length });
  res.status(201).json({ request: await requestOut(orgId, id, req) });
}));

// AGENT-6: what the agent borrows from this file. It reads as her and writes only Atlas's own request, lines and proposal.
const CL = require("../server/atlas/couldntLook"), BD = require("../server/atlas/budgetDoor");   // FIX-61 item 4; FIX-63 item 3
const sayMissed = async (req, log, asked) => { const { line, link } = req.atlasBudget ? BD.missed(req, asked, await people(req.user.orgId, req).catch(() => [])) : CL.couldntLook(asked, { all: await people(req.user.orgId, req).catch(() => []), late: req.atlasLate }); return log({ kind: "answer", state: "done", line, link }); };
const agentLends = (req, { today, tz, prior, onPage }) => require("../server/atlas/agent/lend").lend(req, { today, tz, prior, onPage }, { query, run, newId, actor, parse: j, asHer, anthropicFor, logAction, saveAnswer,
  finishRequest, writeDraft, atlasToday, PG, PROP, figureDeps: { computeRetentionRate, computeDriftForDonors } });

async function finishRequest(orgId, id, steps, timings) {
  const [m] = await query("SELECT read FROM voice_memos WHERE id=? AND org_id=?", [id, orgId]);
  const read = j(m && m.read) || {};
  await run("UPDATE voice_memos SET status='done', donor_ids=?, read=? WHERE id=? AND org_id=?",
    [JSON.stringify(RQ.donorIdsOf(steps)), JSON.stringify({ ...read, atlas: { ...(read.atlas || {}), steps, questions: [], spoke: null, timings } }), id, orgId]);
}

// Her answers: every question at once. Then every step runs.
app.post("/atlas/:id/answer", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const t0 = Date.now();
  const orgId = req.user.orgId;
  const [m] = await query("SELECT * FROM voice_memos WHERE id=? AND org_id=? AND source LIKE 'atlas%'", [req.params.id, orgId]);
  if (!m) return res.status(404).json({ error: "Not found" });
  if (m.status !== "needs_answers") return res.status(409).json({ error: "already_done", sentence: "I've already done this one." });
  const read = j(m.read) || {};
  req.atlasQuestion = m.text;   // ATLAS-8 item 6
  const answers = req.body && typeof req.body.answers === "object" && req.body.answers ? req.body.answers : {};
  const today = await atlasToday(orgId);
  const onPage = read.atlas && read.atlas.onPage ? (await query("SELECT id, name FROM donors WHERE id=? AND org_id=?", [read.atlas.onPage, orgId]))[0] : null;
  // FLOWS-16 item 4 (W-1116-Atlas-02X): the step resumes whole, its period and every other part of the
  // question with it. Only what resolving wrote comes off, so it resolves again with her answers.
  const fresh = (read.atlas.steps || []).map(RQ.unresolved);
  const prior = await AN.priorContext({ query, orgId, userId: actor(req).id, followsId: read.atlas.follows, parse: j, viewer: req.user });
  const { steps, questions } = await resolveAll(orgId, fresh, { today, onPage, talkedAbout: RQ.personInConversation(prior), answers, all: people(orgId, req), req });
  if (questions.length) {
    await run("UPDATE voice_memos SET read=? WHERE id=? AND org_id=?", [JSON.stringify({ ...read, atlas: { ...read.atlas, questions } }), m.id, orgId]);
    return res.status(400).json({ error: "unanswered", sentence: "Pick one for each question.", request: await requestOut(orgId, m.id, req) });
  }
  const took = await run("UPDATE voice_memos SET status='planned' WHERE id=? AND org_id=? AND status='needs_answers'", [m.id, orgId]);
  if (!took || took.changes === 0) return res.status(409).json({ error: "already_done" });
  await execute(req, { ...m, status: "planned" }, steps, { today, ai: m.ai, prior });
  await finishRequest(orgId, m.id, steps, { ...(read.atlas.timings || {}), answerMs: Date.now() - t0 });
  res.status(201).json({ request: await requestOut(orgId, m.id, req) });
}));

// SENDS-1 · SAVE THE PROPOSAL. Nothing Atlas proposed is written before this.
// The body names the proposal it saves (and her edits); a second Save of the
// same proposal writes nothing and answers with what the first one did.
app.post("/atlas/:id/save", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [m] = await query("SELECT * FROM voice_memos WHERE id=? AND org_id=? AND source LIKE 'atlas%'", [req.params.id, orgId]);
  if (!m) return res.status(404).json({ error: "Not found" });
  const proposal = ((j(m.read) || {}).atlas || {}).proposal;
  const pid = String((req.body && req.body.proposalId) || "");
  if (!proposal || proposal.id !== pid) return res.status(404).json({ error: "no_proposal", sentence: "There's nothing waiting to be saved here." });
  if (m.undone_at) return res.status(409).json({ error: "undone", sentence: "This was undone, so there's nothing to save." });
  if (proposal.discardedAt) return res.status(409).json({ error: "discarded", sentence: "You discarded this one, so nothing was saved." });
  if (!(await PROP.claimProposal(orgId, m.id, pid, new Date().toISOString()))) {
    return res.status(200).json({ already: true, sentence: "Already saved.", request: await requestOut(orgId, m.id, req) });
  }
  const items = PROP.mergeEdits(proposal.items, req.body && req.body.items);
  // What was saved is what she saw, edits and all.
  await run(`UPDATE voice_memos SET read = jsonb_set(read, '{atlas,proposal,items}', ?::jsonb) WHERE id=? AND org_id=?`, [JSON.stringify(items), m.id, orgId]);
  const wrote = await saveProposal(req, m, items);
  if (req.audit) req.audit.summary(`${atlasName()}: saved ${wrote} of ${items.length}`, { count: wrote });
  res.status(201).json({ request: await requestOut(orgId, m.id, req) });
}));

// ATLAS-7 · DO IT. The group plan she saw, written once: the list, the journey, the people.
app.post("/atlas/:id/group", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [m] = await query("SELECT id FROM voice_memos WHERE id=? AND org_id=? AND source LIKE 'atlas%'", [req.params.id, orgId]);
  if (!m) return res.status(404).json({ error: "Not found" });
  const out = await GA.runPlan({ req, query, run, memoId: m.id, startJourney: maybeStartJourneyFromServer,
    asHer: (method, path, body) => asHer(req, method, path, body), log: a => logAction(req, { requestId: m.id, ...a }) });
  if (out.refused) return res.status(403).json({ error: "major_gifts_only", sentence: out.refused });
  if (out.already) return res.status(409).json({ error: "not_waiting", sentence: "This plan isn't waiting any more.", request: await requestOut(orgId, m.id, req) });
  if (req.audit) req.audit.summary(`${atlasName()}: did the group plan`, { count: (out.ran.planIds || []).length });
  res.status(201).json({ request: await requestOut(orgId, m.id, req) });
}));

// ATLAS-3 · the status line while she waits: what Atlas is doing right now.
app.get("/atlas/progress/:key", requireAuth, wrap(async (req, res) => {
  res.json({ progress: await PG.getShared(req.user.orgId, req.user.userId, req.params.key) });   // SCALE-3: any replica's line
}));

// SENDS-3 item 4 · OPEN LIST SHOWS THE PEOPLE AND MAKES NOTHING. "Atlas
// \"Open list\" created a 424-person group as a side effect." Open list is now
// the People list filtered to this answer's saved ids (groups.js `fromAtlas`);
// this read gives that list's heading. A group is made only by SAVE AS GROUP,
// the POST below, which she presses on its own.
async function listAnswerOf(orgId, actionId) {
  const a = await actionRow(orgId, actionId);
  if (!a || !a.request_id) return { a: null, ans: null };
  const [m] = await query("SELECT read FROM voice_memos WHERE id=? AND org_id=?", [a.request_id, orgId]);
  const ans = ((j(m && m.read) || {}).answers || {})[a.id];
  return { a, ans: ans && ["list", "why", "agent"].includes(ans.type) && Array.isArray(ans.ids) && ans.ids.length ? ans : null };
}
app.get("/atlas/actions/:id/list", requireAuth, wrap(async (req, res) => {
  const { a, ans } = await listAnswerOf(req.user.orgId, req.params.id);
  if (!a) return res.status(404).json({ error: "Not found" });
  if (!ans) return res.status(409).json({ error: "no_list", sentence: "That answer has no list of people to open." });
  const [g] = ans.groupId ? await query("SELECT id, name FROM audiences WHERE id=? AND org_id=?", [ans.groupId, req.user.orgId]) : [];
  res.json({ question: String(ans.question || ""), count: ans.ids.length, group: g ? { id: g.id, name: g.name } : null });
}));

// ATLAS-3 · SAVE AS GROUP: the same people, every time. The first press keeps
// this answer's people as a group (POST /groups and its members route, so the
// actor stamp and the audit row are theirs); every press after opens it.
app.post("/atlas/actions/:id/group", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const { a, ans } = await listAnswerOf(orgId, req.params.id);
  if (!a) return res.status(404).json({ error: "Not found" });
  if (!ans) return res.status(409).json({ error: "no_list", sentence: "That answer has no list of people to save." });
  if (ans.groupId) {
    const [g] = await query("SELECT id, name FROM audiences WHERE id=? AND org_id=?", [ans.groupId, orgId]);
    if (g) return res.json({ groupId: g.id, name: g.name, count: ans.ids.length, made: false });
  }
  const today = await atlasToday(orgId);
  let made = null;
  for (let n = 0; n < 4 && !made; n++) {
    const name = AN.groupName(ans.question, today) + (n ? ` ${n + 1}` : "");
    const r = await asHer(req, "POST", "/groups", { name, kind: "static", description: `The people Atlas found for "${String(ans.question).slice(0, 200)}".` });
    if (r.status === 201 && r.body && r.body.id) made = r.body;
    else if (r.status !== 409) return res.status(r.status || 500).json(r.body || { error: "group_failed" });
  }
  if (!made) return res.status(409).json({ error: "group_name_taken" });
  // TIDY-1: marked as Atlas's, so Groups shows it under "From Atlas" and it
  // goes after 30 days unless somebody renames, pins or sends to it.
  await run("UPDATE audiences SET made_by='atlas' WHERE id=? AND org_id=?", [made.id, orgId]);
  for (let i = 0; i < ans.ids.length; i += 500) {
    const r = await asHer(req, "POST", `/groups/${made.id}/members`, { donorIds: ans.ids.slice(i, i + 500) });
    if (r.status >= 300) return res.status(r.status).json(r.body || { error: "members_failed" });
  }
  await saveAnswer(orgId, a.request_id, a.id, { ...ans, groupId: made.id });
  res.status(201).json({ groupId: made.id, name: made.name, count: ans.ids.length, made: true });
}));

app.get("/atlas/:id", requireAuth, wrap(async (req, res, next) => {
  if (["activity", "notes", "status", "progress", "conversation"].includes(req.params.id)) return next();
  const out = await requestOut(req.user.orgId, req.params.id, req);
  if (!out) return res.status(404).json({ error: "Not found" });
  res.json({ request: out });
}));

// ── ONE TAP, AND DO ALL OF THIS ─────────────────────────────────────────────
// A tap is her yes on the card behind the line, through Tell Steward's own
// card route (the Add Gift route for money, the receipt route for a receipt).
async function actionRow(orgId, id) { const [a] = await query("SELECT * FROM atlas_actions WHERE id=? AND org_id=?", [id, orgId]); return a || null; }
async function syncFromCards(orgId, requestId) {
  const [m] = await query("SELECT cards FROM voice_memos WHERE id=? AND org_id=?", [requestId, orgId]);
  const cards = j(m && m.cards) || [];
  const AT_ = await AT();
  for (const c of cards) {
    if (c.state === "waiting") continue;
    const state = c.state === "saved" ? "done" : c.state === "discarded" ? "discarded" : c.state;
    const line = c.state === "saved" && c.kind === "money" ? `Recorded the ${AT_.usd(c.cents)} ${c.moneyKind === "pledge" ? "pledge" : "gift"}.`
      : c.state === "saved" && c.kind === "thanks" ? c.said || `Sent the receipt and thank-you.` : c.state === "saved" && c.kind === "sensitive" ? "Kept the detail as a note." : c.state === "discarded" && c.kind === "money"
      ? `Let go: nothing was recorded for the ${AT_.usd(c.cents)} ${c.moneyKind === "pledge" ? "pledge" : "gift"}.` : null;   // ATLAS-21: a no reads as a no, never "tap to record"
    await run(`UPDATE atlas_actions SET state=?, waits=false, undoable=?, line=COALESCE(?, line), updated_at=NOW() WHERE org_id=? AND request_id=? AND card_id=? AND state='waiting'`,
      [state, c.state === "saved" && c.kind === "money", line, orgId, requestId, c.id]);
  }
}
// ── DONE ELSEWHERE, GONE EVERYWHERE (POLISH-3) ──────────────────────────────
// A waiting line asks for a yes on one card. The same thing can be done
// another way: the gift typed on the Add Gift form, the receipt sent from the
// gift, the draft sent from Communications, or the card answered in Tell
// Steward. Margaret Chen's $10,000 was recorded and Home still said "tap to
// record", and a late tap would have recorded it twice. settledElsewhere
// READS what each waiting line asks for and whether it already exists (a GET
// shows the answer without writing it); settleWaiting writes it down, from a
// POST or from the one after-change step.
async function settledElsewhere(orgId, rows) {
  const out = new Map();
  const waiting = rows.filter(r => r.state === "waiting" && r.waits === true && r.request_id && r.card_id);
  if (!waiting.length) return out;
  const memos = await query("SELECT id, cards FROM voice_memos WHERE org_id=? AND id = ANY(?::text[])", [orgId, [...new Set(waiting.map(r => r.request_id))]]);
  const cardsOf = new Map(memos.map(m => [m.id, j(m.cards) || []]));
  const AT_ = await AT();
  const day = d => new Date(String(d).slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  // A gift for this person, of this amount, written since (or just before) she said it.
  const giftFor = async (a, c) => {
    if (c.giftId) { const [g] = await query("SELECT id, date, thanked_at, idempotency_key FROM gifts WHERE id=? AND org_id=?", [c.giftId, orgId]); return g || null; }
    const [g] = await query(`SELECT id, date, thanked_at, idempotency_key FROM gifts WHERE org_id=? AND donor_id=? AND ROUND(amount*100)=? AND created_at >= ?::timestamptz - interval '2 days'
                             AND LEFT(date::text, 10) >= to_char(?::timestamptz - interval '3 days', 'YYYY-MM-DD') ORDER BY created_at LIMIT 1`, [orgId, c.donorId, c.cents, a.created_at, a.created_at]);
    return g || null;
  };
  for (const a of waiting) {
    const cards = cardsOf.get(a.request_id) || [];
    const c = cards.find(x => x.id === a.card_id);
    if (!c) continue;
    if (c.state !== "waiting") { out.set(a.id, { card: c, cardDecided: true }); continue; }
    // HONEST-6 item 4: a line whose amount the pre-MONEY-1 reader cut short is set aside (server/atlas/misread.js).
    const MR = require("../server/atlas/misread");
    const now = MR.misreadCents(c, AT_.amountFromWords);
    if (now) { out.set(a.id, { card: c, patch: { state: "discarded", by: "Misread amount" }, state: "discarded", line: MR.SET_ASIDE(AT_.usd, c.cents, now) }); continue; }
    if (c.kind === "money" && c.moneyKind === "gift") {
      const g = await giftFor(a, c);
      // The tap's own gift can pass through the after-change step before its card is marked: that is this line's own yes, with its Undo.
      const own = g && g.idempotency_key === `voice:${a.request_id}:${c.id}`;
      if (g) out.set(a.id, { card: c, patch: { state: "saved", giftId: g.id, ...(own ? {} : { by: "Recorded elsewhere" }) }, undoable: own,
        line: own ? `Recorded the ${AT_.usd(c.cents)} gift.` : `Already recorded: the ${AT_.usd(c.cents)} gift on ${day(g.date)}.` });
    } else if (c.kind === "money" && c.moneyKind === "pledge") {
      const [p] = await query(`SELECT id, idempotency_key, EXISTS (SELECT 1 FROM atlas_card_decisions k WHERE k.org_id=pledges.org_id AND k.memo_id=? AND k.card_id=? AND k.decision='yes') AS tapped
                                 FROM pledges WHERE org_id=? AND donor_id=? AND ROUND(amount*100)=? AND created_at >= ?::timestamptz - interval '2 days' ORDER BY created_at LIMIT 1`, [a.request_id, c.id, orgId, c.donorId, c.cents, a.created_at]);
      const own = !!p && p.tapped && p.idempotency_key === `voice:${a.request_id}:${c.id}`;   // FIX-96: her tap's own pledge (her yes is on file, so a key somebody sent is not enough)
      if (p) out.set(a.id, { card: c, patch: { state: "saved", pledgeId: p.id, ...(own ? {} : { by: "Recorded elsewhere" }) }, undoable: own, line: `${own ? "Recorded" : "Already recorded:"} the ${AT_.usd(c.cents)} pledge.` });
    } else if (c.kind === "thanks") {
      const giftCard = cards.find(x => x.id === c.afterCard);
      const g = giftCard ? await giftFor(a, giftCard) : null;
      if (!g) continue;
      const [rc] = await query("SELECT id FROM receipts WHERE org_id=? AND gift_id=? AND voided_at IS NULL LIMIT 1", [orgId, g.id]);
      if (rc || g.thanked_at) out.set(a.id, { card: c, patch: { state: "saved", receiptId: rc ? rc.id : null, by: "Done elsewhere" }, line: "Already thanked." });
    } else if (c.kind === "draft" && c.draftId) {
      const [d] = await query("SELECT status FROM agent_drafts WHERE id=? AND org_id=?", [c.draftId, orgId]);
      if (d && d.status !== "pending") out.set(a.id, { card: c, patch: { state: d.status === "sent" ? "saved" : "discarded", by: "Done elsewhere" },
        line: d.status === "sent" ? "Sent." : null, state: d.status === "sent" ? "done" : "discarded" });
    }
  }
  return out;
}
// What a reader is shown for a line that was settled elsewhere (nothing written).
function asSettled(r, s) {
  if (!s) return r;
  if (s.cardDecided) {
    const st = s.card.state === "saved" ? "done" : s.card.state;
    return { ...r, state: st, waits: false };
  }
  return { ...r, state: s.state || "done", waits: false, undoable: s.undoable === true, line: s.line || r.line };
}
async function settleWaiting(orgId, rows) {
  const found = await settledElsewhere(orgId, rows);
  const memos = new Set();
  for (const [id, s] of found) {
    const a = rows.find(r => r.id === id);
    memos.add(a.request_id);
    if (s.cardDecided) continue;
    await CARDS.patchCard(run, orgId, a.request_id, a.card_id, s.patch || {}, "waiting");
    await run(`UPDATE atlas_actions SET state=?, waits=false, undoable=?, line=COALESCE(?, line), updated_at=NOW() WHERE id=? AND org_id=? AND state='waiting'`,
      [s.state || "done", s.undoable === true, s.line || null, id, orgId]);
  }
  for (const rid of memos) await syncFromCards(orgId, rid);
  return found.size;
}
// The one after-change step calls this for the people it touched.
settleForDonors = async (orgId, donorIds) => {
  const ids = [...new Set(donorIds || [])].filter(Boolean);
  if (!ids.length) return 0;
  const rows = await query("SELECT * FROM atlas_actions WHERE org_id=? AND state='waiting' AND waits=true AND donor_id = ANY(?::text[])", [orgId, ids]);
  return rows.length ? settleWaiting(orgId, rows) : 0;
};
app.post("/atlas/actions/:id/yes", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  let a = await actionRow(orgId, req.params.id);
  if (!a) return res.status(404).json({ error: "Not found" });
  // Done another way since it was asked: write that down, and never do it twice.
  if (a.state === "waiting" && await settleWaiting(orgId, [a])) a = await actionRow(orgId, a.id);
  if (a.state !== "waiting" || !a.card_id) return res.status(409).json({ error: "not_waiting", sentence: a.state === "done" ? "This one is already done." : a.state === "discarded" ? CT.REFUSE.said_no.sentence : "This one isn't waiting for you." });
  if (a.kind === "draft") return res.status(400).json({ error: "open_the_draft", sentence: "Open the draft to read it and send it yourself." });
  // ATLAS-15 item 2: a gift is written only after she confirms its amount, date and source (giftConfirm.js).
  let confirm = null;
  if (a.kind === "gift" || a.kind === "pledge") {   // ATLAS-21: a pledge confirms too
    const c = GC.readConfirm(req.body, await atlasToday(orgId), a.kind);
    if (c.error) return res.status(c.error === "confirm_first" ? 409 : 400).json({ ...c, sheet: await GC.sheet({ query, parse: j }, orgId, a, await atlasToday(orgId)) });
    confirm = c;
  }
  const r = await asHer(req, "POST", `/voice/memos/${a.request_id}/cards/${a.card_id}/yes`, { cardToken: req.body && req.body.cardToken, ...(confirm ? { confirm: req.body.confirm } : {}), ...(req.body && req.body.confirmFarOutside === true ? { confirmFarOutside: true } : {}),
    ...(req.body && req.body.secondPledge === true ? { secondPledge: true } : {}), ...(req.body && req.body.confirmDate === true ? { confirmDate: true } : {}),   // FIX-246
    ...(req.body && req.body.confirmOnFile === true ? { confirmOnFile: true } : {}) });   // SAFE-5 item 1; SAFE-6: and already on file   // her words, read again by the card route's same reader
  // The card may have been decided even when the answer is an error (the gift
  // was recorded and a follow-on failed): the line follows the card either way.
  await syncFromCards(orgId, a.request_id);
  if (r.status >= 300) return res.status(r.status).json(r.body || { error: "not_done" });
  res.json({ request: await requestOut(orgId, a.request_id, req) });
}));
app.post("/atlas/actions/:id/no", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const a = await actionRow(orgId, req.params.id);
  if (!a) return res.status(404).json({ error: "Not found" });
  if (a.state !== "waiting" || !a.card_id) return res.status(409).json({ error: "not_waiting" });
  const r = await asHer(req, "POST", `/voice/memos/${a.request_id}/cards/${a.card_id}/no`, {});
  if (r.status >= 300) return res.status(r.status).json(r.body || { error: "not_done" });
  await syncFromCards(orgId, a.request_id);
  res.json({ request: await requestOut(orgId, a.request_id, req) });
}));
app.post("/atlas/:id/all", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [m] = await query("SELECT id FROM voice_memos WHERE id=? AND org_id=? AND source LIKE 'atlas%'", [req.params.id, orgId]);
  if (!m) return res.status(404).json({ error: "Not found" });
  const shown = req.body && req.body.tokens && typeof req.body.tokens === "object" ? req.body.tokens : {};   // ATLAS-21: actionId -> the token each line showed
  const rows = await query("SELECT id, card_id FROM atlas_actions WHERE org_id=? AND request_id=? AND card_id IS NOT NULL", [orgId, m.id]);
  const r = await asHer(req, "POST", `/voice/memos/${m.id}/all`, { cardTokens: Object.fromEntries(rows.filter(x => shown[x.id]).map(x => [x.card_id, String(shown[x.id])])) });
  await syncFromCards(orgId, m.id);
  res.status(r.status < 300 ? 200 : r.status).json({ request: await requestOut(orgId, m.id, req), failed: (r.body && r.body.failed) || [] });
}));

// ── ATLAS-5 · LET IT GO (W-1108-Atlas-08X) ──────────────────────────────────
// Discard a proposal (nothing is written), or dismiss any waiting line: the
// proposal's, a tap's (the card's own No), or an unanswered question.
app.post("/atlas/:id/discard", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [m] = await query("SELECT id FROM voice_memos WHERE id=? AND org_id=? AND source LIKE 'atlas%'", [req.params.id, orgId]);
  if (!m) return res.status(404).json({ error: "Not found" });
  await WT.discardProposal({ query, run }, orgId, m.id);
  res.json({ request: await requestOut(orgId, m.id, req) });
}));
app.post("/atlas/:id/dismiss-question", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [m] = await query("SELECT id, status FROM voice_memos WHERE id=? AND org_id=? AND source LIKE 'atlas%'", [req.params.id, orgId]);
  if (!m) return res.status(404).json({ error: "Not found" });
  if (!(await WT.dismissQuestion({ run }, orgId, m.id))) return res.status(409).json({ error: "not_waiting", sentence: "That question isn't waiting any more." });
  res.json({ ok: true });
}));
app.post("/atlas/actions/:id/dismiss", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const a = await actionRow(orgId, req.params.id);
  if (!a) return res.status(404).json({ error: "Not found" });
  if (a.state !== "waiting") return res.status(409).json({ error: "not_waiting", sentence: "This one isn't waiting for you." });
  if (a.kind === "proposal") await WT.discardProposal({ query, run }, orgId, a.request_id);
  else if (a.card_id) {
    const r = await asHer(req, "POST", `/voice/memos/${a.request_id}/cards/${a.card_id}/no`, {});
    if (r.status >= 300) return res.status(r.status).json(r.body || { error: "not_done" });
    await syncFromCards(orgId, a.request_id);
  } else if (a.kind === "draft") return res.status(400).json({ error: "dismiss_the_draft", sentence: "Use the draft's own × to dismiss it." });
  else await run("UPDATE atlas_actions SET state='discarded', waits=false, updated_at=NOW() WHERE id=? AND org_id=? AND state='waiting'", [a.id, orgId]);
  res.json({ ok: true, action: lineOut(req, await actionRow(orgId, a.id)), request: a.request_id ? await requestOut(orgId, a.request_id, req) : null });
}));

// ── UNDO: ONE LINE, OR THE WHOLE REQUEST ────────────────────────────────────
// FIX-198: server/atlas/undo.js takes it back and says what stayed.
const UNDO = UN.make({ query, run, parse: j, actor, asHer, syncFromCards });
app.post("/atlas/actions/:id/undo", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const A = await AS();
  const a = await actionRow(orgId, req.params.id);
  if (!a) return res.status(404).json({ error: "Not found" });
  if (a.state !== "done" || a.undoable !== true) return res.status(409).json({ error: "not_undoable", sentence: "That one can't be undone." });
  if (Date.now() - new Date(a.created_at).getTime() > A.UNDO_DAYS * 86400000) return res.status(409).json({ error: "outside_undo_window", sentence: `It has been more than ${A.UNDO_DAYS} days, so this can't be undone here.` });
  const u = await UNDO.oneAtATime(orgId, a.request_id, async () => { const now = await actionRow(orgId, a.id); return now.state === "done" ? UNDO.undoAction(req, now) : {}; });
  if (u.busy) return res.status(409).json(UN.BUSY);
  if (u.value.stayed) return res.status(409).json({ error: "not_undone", sentence: UN.lineStayed(u.value.stayed) });   // ATLAS-21: never "Undone" over a write that stayed
  const sentence = UN.doneSentence(u.value);   // FIX-240: an email that had already gone
  res.json({ ok: true, ...(sentence ? { sentence } : {}), request: await requestOut(orgId, a.request_id, req), action: lineOut(req, await actionRow(orgId, a.id)) });
}));
app.post("/atlas/:id/undo", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const memo = async () => (await query("SELECT id, undone_at FROM voice_memos WHERE id=? AND org_id=? AND source LIKE 'atlas%'", [req.params.id, orgId]))[0];
  const m = await memo();
  if (!m) return res.status(404).json({ error: "Not found" });
  const u = await UNDO.oneAtATime(orgId, m.id, async () => ((await UNDO.isUndone(orgId, await memo())) ? null : UNDO.undoRequest(req, m.id)));
  const request = await requestOut(orgId, m.id, req);
  if (u.busy) return res.status(409).json({ ...UN.BUSY, request });
  if (!u.value) return res.status(409).json({ error: "already_undone", sentence: "This was already undone.", request });
  res.json({ ok: true, undone: u.value.undone, stayed: u.value.stayed, ...(u.value.sentence ? { sentence: u.value.sentence } : {}), request });
}));

// ── THE BELL AND THE NOTES ──────────────────────────────────────────────────
// The bell: everything, newest first. Its number is what waits on a person plus what is new to her (FIX-118).
app.get("/atlas/activity", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const mine = await WH.linesSql(req);   // FIX-230: staff who see only their own people read their own lines
  const recent = await query(`SELECT * FROM (SELECT * FROM atlas_actions WHERE org_id=? AND NOT (kind='answer' AND state='done' AND undoable IS NOT TRUE) ORDER BY created_at DESC, id DESC OFFSET 0) atlas_actions WHERE TRUE${mine.sql} ORDER BY created_at DESC, id DESC LIMIT 60`, [orgId, ...mine.args]);   // newest first, asked line by line until there are sixty
  const waitingRows = await query(`SELECT * FROM atlas_actions WHERE org_id=? AND waits=true AND state='waiting'${mine.sql}`, [orgId, ...mine.args]);
  // ATLAS-15 item 2: the count and the list are one set: every waiting line is listed, however old.
  const seenIds = new Set(recent.map(r => r.id));
  await require("../server/atlas/erasedQuestions").dropErasedLines(query, orgId, recent, waitingRows);   // SAFE-8 item 2: no line about an erased person
  const rows = [...recent, ...waitingRows.filter(r => !seenIds.has(r.id))].sort((x, y) => new Date(y.created_at) - new Date(x.created_at) || String(y.id).localeCompare(String(x.id)));
  const [settled, asking, mentioned] = await Promise.all([settledElsewhere(orgId, waitingRows), WT.openQuestions(query, orgId, actor(req).id, req.user),
    require("../server/mail/emailTogether").openMentions(query, orgId, actor(req).id)]);   // ATLAS-5: her open questions wait too; BUILDER-3: and comments that @mention her
  // POLISH-15 item 5: each line's Undo only inside its window, and Undo all on a saved proposal (server/atlas/bellUndo.js).
  const lines0 = await require("../server/atlas/bellUndo").withUndo(query, orgId, rows.map(r => lineOut(req, asSettled(r, settled.get(r.id)))), (await AS()).UNDO_DAYS, req.user);
  // ATLAS-15 item 2: two suggestions of one gift show as one, and are counted once.
  const { lines, folded } = await GC.foldLines({ query, parse: j }, orgId, waitingRows.filter(r => !settled.has(r.id)), lines0);
  // FIX-77, FIX-118: the money notices, each kind read on its own (server/core/bell.js), in their place by time.
  const bell = await require("../server/core/bell").bellNotices(query, req.user);
  const yes = await require("../server/core/bellWaiting").waitingLines(query, req);   // FIX-134: the emails that wait for an admin, first
  const items = [...yes.lines, ...mentioned, ...asking.map(x => ({ ...x, by: atlasName() })), ...(bell.items.length ? [...bell.items, ...lines].sort((a, b) => new Date(b.at) - new Date(a.at)) : lines)];
  res.json({ name: atlasName(), waiting: waitingRows.length - settled.size - folded + asking.length + mentioned.length + yes.lines.length,
    ...require("../server/atlas/bellPanel").panel(items, { ...bell, failed: [...bell.failed, ...yes.failed] }),   // the lines as the panel draws them, and how many are new
    changes: await require("../server/shared/changeMarks").changeMarks(query, orgId) });
}));
// The notes on one page: what Atlas did there that nobody has seen yet, and anything still waiting there. Reading never marks them seen (a GET changes
// nothing); the page posts /atlas/notes/seen once it has shown them.
const PLACES = new Set(["event", "journey", "group", "communications", "gifts", "person", "tasks", "data_health", "home"]);
app.get("/atlas/notes", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const place = String(req.query.place || "");
  if (!PLACES.has(place)) return res.status(400).json({ error: "bad_place" });
  const pid = req.query.id ? String(req.query.id) : null;
  const params = [orgId];
  let where = "org_id=? AND state <> 'undone'";
  if (place === "person") { where += " AND donor_id=?"; params.push(pid); }
  else if (place === "gifts") { where += " AND place='gifts'"; }
  else if (place === "communications") { where += " AND place='communications'"; }
  else if (place === "home") { where += " AND waits=true AND state='waiting'"; }
  else { where += " AND place=?"; params.push(place); if (pid) { where += " AND place_id=?"; params.push(pid); } }
  const mine = await WH.linesSql(req); where += mine.sql; params.push(...mine.args);
  const rows = await require("../server/core/personHas").read("atlas.actions", orgId, place === "person" ? pid : null, () => query(`SELECT * FROM atlas_actions WHERE ${where} AND (seen_at IS NULL OR (waits=true AND state='waiting')) ORDER BY created_at DESC LIMIT 20`, params));
  const settled = await settledElsewhere(orgId, rows);
  const shown = rows.map(r => asSettled(r, settled.get(r.id)))
    // Home lists only what waits; a page keeps a settled line it has not shown yet.
    .filter(r => (place === "home" ? r.waits === true && r.state === "waiting" : r.seen_at == null || (r.waits === true && r.state === "waiting")));
  const notes = await require("../server/atlas/bellUndo").withUndo(query, orgId, shown.map(r => lineOut(req, r)), (await AS()).UNDO_DAYS, req.user);   // POLISH-15 item 5
  res.json({ name: atlasName(), notes: (await GC.foldLines({ query, parse: j }, orgId, shown.filter(r => r.waits === true && r.state === "waiting"), notes)).lines });   // ATLAS-15: one gift, one suggestion
}));
app.post("/atlas/notes/seen", requireAuth, wrap(async (req, res) => {
  const ids = (Array.isArray(req.body && req.body.ids) ? req.body.ids : []).map(String).slice(0, 50);
  const mine = await WH.linesSql(req);
  if (ids.length) await run(`UPDATE atlas_actions SET seen_at=COALESCE(seen_at, NOW()) WHERE org_id=? AND id = ANY(?::text[])${mine.sql}`, [req.user.orgId, ids, ...mine.args]);
  res.json({ ok: true });
}));
}

module.exports = { routers, mount, settleForDonors: (...a) => settleForDonors(...a) };
