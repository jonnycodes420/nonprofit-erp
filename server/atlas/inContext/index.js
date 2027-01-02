// server/atlas/inContext/index.js · ATLAS-14. ATLAS IN CONTEXT: IT SEES THE SCREEN,
// PROPOSES THE FIX, AND DOES IT ONCE YOU APPROVE.
//
// Rillet's bar ("Aura in Context"), inside Steward's line: Atlas reads, drafts
// and proposes; a person approves every write; nothing reaches a donor and no
// money moves without a person.
//
//   read(req, text, body)   called first by POST /atlas. In order:
//     1. the hard lines (hardLines.js): a send, a charge or refund, the mail
//        block, another org's data: refused in one sentence, nothing read;
//     2. "this donor" on a profile becomes the person's name, so every reader
//        Atlas already has takes it (a brief, a gift, a note);
//     3. a question about the screen ("these 12", "why is this number", "this
//        report") is answered from what the page sent (screen.js);
//     4. a fix (fixes.js): a card is stored here, its plan untouched until
//        Approve. A viewer never gets a card; a portfolio user only for people
//        they can open.
//   POST /atlas/fixes/:id/approve   runs the plan, each call the route a person's
//                                   click uses, as her, marked as Atlas's (the audit
//                                   row: the person who approved, and system:atlas)
//   POST /atlas/fixes/:id/undo      the plan's undo, the same way
//   POST /atlas/fixes/:id/discard   nothing written, the card says so
//
// The card's words come from code (template sentences), with AI on or off: the
// facts and the write never come from a model.
"use strict";
const { newId } = require("../../shared/newId");
const SC = require("./screen");
const FX = require("./fixes");
const HL = require("./hardLines");
const AC = require("../../ai/agentCall");

const parse = v => (typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return null; } })() : v);

// A read of one of Steward's own routes, as the person (the route's own checks apply).
function getAs(req) {
  return async path => {
    const r = await fetch(`http://127.0.0.1:${process.env.PORT || 3001}${path}`, { headers: { authorization: req.headers.authorization || "" } });
    let body = null; try { body = await r.json(); } catch { body = null; }
    return { status: r.status, body, needs: require("../../auth/roleRules").alsoTook(req, r.headers) };
  };
}

async function read(req, text, body, { query, run, actor, today, org }) {
  // 1 · the lines Atlas never crosses, before anything is read
  const no = HL.refusal(text);
  if (no) return { steps: [{ kind: "in_context", refused: true, line: no.sentence, words: text }] };
  const screen = SC.clean(body && body.screen);
  const orgId = req.user.orgId;
  // 2 · "this donor": the record open on screen
  let said = null;
  if (screen.donorId && SC.THIS_PERSON.test(text)) {
    const [d] = await query("SELECT name FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL", [screen.donorId, orgId]);
    if (d) said = SC.personWords(text, screen, d.name);
  }
  const found = await inScreen(req, said || text, screen, { query, run, actor, today, org });
  return found ? { ...found, ...(said ? { text: said } : {}) } : said ? { text: said } : null;
}
async function inScreen(req, text, screen, { query, run, actor, today, org }) {
  const orgId = req.user.orgId;
  const c = { req, query, orgId, text, screen, today, org: org || {}, get: getAs(req) };
  // 3 · a question about what is on screen
  const asked = await SC.listAnswer(c, text, screen) || await SC.figureAnswer(c, text, screen) || SC.reportAnswer(text, screen);
  if (asked) return { steps: [{ kind: "in_context", line: asked.line, words: text, figures: asked.figures || null }] };
  // 4 · a fix
  const fx = await FX.propose(c);
  if (!fx) return null;
  if (!fx.card && !fx.proposal) return { steps: [{ kind: "in_context", line: fx.line, words: text }] };
  // A person who can only view gets the answer, never the card.
  if (req.user.role === "viewer") return { steps: [{ kind: "in_context", line: `${fx.line || fx.card.sentence} You can view Steward but not change it, so ask a colleague who can.`.replace(/I drafted a follow-up and a task for you to save\. /, ""), words: text }] };
  if (fx.proposal) return { steps: [{ kind: "in_context", line: fx.line, words: text, propose: fx.proposal, donorId: fx.donorId || null }] };
  const who = actor(req), id = newId("afx");
  await run(`INSERT INTO atlas_fixes (id, org_id, request_id, kind, card, plan, undo, created_by, created_by_name) VALUES (?,?,NULL,?,?::jsonb,?::jsonb,?::jsonb,?,?)`,
    [id, orgId, fx.kind, JSON.stringify({ ...fx.card, after: fx.after || null }), JSON.stringify(fx.plan), JSON.stringify(fx.undo || []), who.id, who.name]);
  return { steps: [{ kind: "in_context", line: fx.card.sentence, words: text, fixId: id, donorId: fx.donorId || null }] };
}

// The card belongs to the request that asked for it (set once the request has its id).
async function attach({ run }, orgId, fixId, requestId) {
  await run("UPDATE atlas_fixes SET request_id=? WHERE id=? AND org_id=? AND request_id IS NULL", [requestId, fixId, orgId]);
}
function out(r) {
  const card = parse(r.card) || {}, res = parse(r.result) || null;
  return { id: r.id, kind: r.kind, state: r.state, card, approvedBy: r.approved_by_name || null, approvedAt: r.approved_at || null,
    undoneAt: r.undone_at || null, sentence: res && res.sentence ? res.sentence : null, error: res && res.error ? res.error : null };
}
async function forRequest({ query }, orgId, requestId) {
  return (await query("SELECT * FROM atlas_fixes WHERE org_id=? AND request_id=? ORDER BY created_at, id", [orgId, requestId])).map(out);
}

// "{{0.batchId}}" -> what the first call answered.
function fill(v, results) {
  if (typeof v === "string") return v.replace(/\{\{(\d+)\.([A-Za-z]+)\}\}/g, (_, i, k) => String(((results[+i] || {})[k]) ?? ""));
  if (Array.isArray(v)) return v.map(x => fill(x, results));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, results)]));
  return v;
}
// Each call, as her, marked as Atlas's. The first refusal stops the rest and is said as the route said it.
async function runCalls(req, fix, calls, reason) {
  const ctx = { auth: req.headers.authorization || "", userId: req.user.userId, instructionId: fix.id, instructionText: reason, via: "atlas" };
  const bodies = [];
  for (const call of calls) {
    const r = await AC.call(ctx, call.method, call.path, call.body);
    if (r.status >= 300) return { ok: false, bodies, status: r.status, sentence: (r.body && (r.body.sentence || r.body.message || (typeof r.body.error === "string" && r.body.error.length > 14 ? r.body.error : null))) || "That didn't go through, so nothing was changed." };
    bodies.push(r.body || {});
  }
  return { ok: true, bodies };
}

function mount({ app, query, run, wrap, requireAuth, checkWriteAccess, actor }) {
  const load = async (req, id) => (await query("SELECT * FROM atlas_fixes WHERE id=? AND org_id=?", [String(id), req.user.orgId]))[0] || null;

  app.post("/atlas/fixes/:id/approve", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const f = await load(req, req.params.id);
    if (!f) return res.status(404).json({ error: "not_found", sentence: HL.LINES.org });
    const plan = parse(f.plan) || [];
    if (!plan.length || !plan.every(HL.allowedCall)) return res.status(400).json({ error: "not_allowed", sentence: "That plan asks for something I never do, so nothing was written." });
    const who = actor(req);
    const took = await run(`UPDATE atlas_fixes SET state='approving', approved_by=?, approved_by_name=?, approved_at=NOW() WHERE id=? AND org_id=? AND state='proposed'`,
      [who.id, who.name, f.id, req.user.orgId]);
    if (!took || !took.changes) return res.status(409).json({ error: "not_waiting", sentence: f.state === "discarded" ? "You discarded this one, so nothing was written." : "Already approved.", fix: out(await load(req, f.id)) });
    const card = parse(f.card) || {};
    const r = await runCalls(req, f, plan, card.title || "Atlas's fix");
    if (!r.ok) {
      // a plan of more than one call takes back the ones that went through (each fix here is one call today)
      if (r.bodies.length) await runCalls(req, f, fill(parse(f.undo) || [], r.bodies), `Undo: ${card.title || "Atlas's fix"}`).catch(() => {});
      await run("UPDATE atlas_fixes SET state='failed', result=?::jsonb WHERE id=? AND org_id=?", [JSON.stringify({ error: r.sentence, status: r.status }), f.id, req.user.orgId]);
      return res.status(409).json({ error: "refused", sentence: r.sentence, fix: out(await load(req, f.id)) });
    }
    const sentence = (r.bodies[r.bodies.length - 1] || {}).sentence || "Done.";
    await run("UPDATE atlas_fixes SET state='done', result=?::jsonb WHERE id=? AND org_id=?", [JSON.stringify({ sentence, bodies: r.bodies }), f.id, req.user.orgId]);
    if (req.audit) req.audit.summary(`Atlas's fix approved: ${card.title || f.kind}`, { count: 1 });
    res.status(201).json({ fix: out(await load(req, f.id)) });
  }));

  app.post("/atlas/fixes/:id/undo", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const f = await load(req, req.params.id);
    if (!f) return res.status(404).json({ error: "not_found", sentence: HL.LINES.org });
    const result = parse(f.result) || {};
    const calls = fill(parse(f.undo) || [], result.bodies || []);
    if (!calls.length || !calls.every(HL.allowedCall)) return res.status(400).json({ error: "not_allowed", sentence: "I can't undo that one here." });
    // FIX-275: a merge somebody has changed since, or with a newer one on top, says what goes where before it is undone.
    const merge = calls.find(c => /^\/data-health\/merges\/[^/]+\/undo$/.test(c.path));
    if (merge && f.state === "done" && !(req.body && req.body.confirmed)) {
      const look = await runCalls(req, f, [{ ...merge, path: merge.path.replace(/undo$/, "look") }], "What undoing the merge would do"), l = look.ok && look.bodies[0];
      if (!l || !l.can) return res.status(409).json({ error: "refused", sentence: l ? l.sentence : look.sentence, fix: out(f) });
      if (!l.plain) return res.json({ fix: { ...out(f), ask: [`${l.names.merged} and ${l.names.kept} go back to two records. Each gets back what was theirs.`, ...(l.why ? [`The one that came from the Trash stays on file, because ${l.why}.`] : []), ...l.lines.still,
        ...(l.lines.changed.length ? ["Changed since the merge:"] : []), ...l.lines.changed.map(c => `${c.what}: ${c.goes}`)] } });
    }
    const who = actor(req);
    const took = await run(`UPDATE atlas_fixes SET state='undoing', undone_by=?, undone_by_name=?, undone_at=NOW() WHERE id=? AND org_id=? AND state='done'`, [who.id, who.name, f.id, req.user.orgId]);
    if (!took || !took.changes) return res.status(409).json({ error: "not_done", sentence: f.state === "undone" ? "Already undone." : "There's nothing to undo yet.", fix: out(await load(req, f.id)) });
    const card = parse(f.card) || {};
    const r = await runCalls(req, f, calls, `Undo: ${card.title || "Atlas's fix"}`);
    if (!r.ok) {
      await run("UPDATE atlas_fixes SET state='done', undone_by=NULL, undone_by_name=NULL, undone_at=NULL WHERE id=? AND org_id=?", [f.id, req.user.orgId]);
      return res.status(409).json({ error: "refused", sentence: r.sentence, fix: out(await load(req, f.id)) });
    }
    const sentence = (r.bodies[r.bodies.length - 1] || {}).sentence || "Undone.";
    await run("UPDATE atlas_fixes SET state='undone', result=?::jsonb WHERE id=? AND org_id=?", [JSON.stringify({ ...result, sentence, undo: r.bodies }), f.id, req.user.orgId]);
    res.json({ fix: out(await load(req, f.id)) });
  }));

  app.post("/atlas/fixes/:id/discard", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const f = await load(req, req.params.id);
    if (!f) return res.status(404).json({ error: "not_found", sentence: HL.LINES.org });
    await run("UPDATE atlas_fixes SET state='discarded' WHERE id=? AND org_id=? AND state='proposed'", [f.id, req.user.orgId]);
    res.json({ fix: out(await load(req, f.id)) });
  }));
}

module.exports = { read, attach, forRequest, mount, fill, out };
