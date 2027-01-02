// server/tasks/threadDone.js · FLOWS-1 item 12. MARK DONE MARKS IT DONE.
//
// Home's "Done" on a next step always opened the Log a call dialog: a step
// could only be finished by logging a conversation. Now Done closes the step
// as done (close_kind 'dismissed' with close_reason 'done', which the
// threads_close_honest check allows: a decision, with its reason on the row),
// and logging a call is an optional link beside it. Like a dismissal, a done
// step moves a journey's plan on. Undo reopens the step while nothing has
// been logged on it since.
//
// UNDO-1 item 3: the journey move is recorded (server/effects/planEffects.js)
// and Undo takes it back before the step reopens; the Done is a line in
// Recent changes with that same Undo.
"use strict";

const WE = require("../effects/writeEffects");
const PE = require("../effects/planEffects");
const TP = require("../thanks/thankPair");
const DONE_UNDO = require("../thanks/doneUndo");   // HONEST-12 item 4: a Done asks first; Mark not thanked takes it back

function register(app, { query, run, wrap, requireAuth, checkWriteAccess, actor, advanceCultivationPlan }) {
  TP.register(app, { query, wrap, requireAuth });   // MONEY-3 item 6: the question a thank-you's Done asks first
  app.post("/threads/:id/done", requireAuth, checkWriteAccess, DONE_UNDO.askFirst("thread"), wrap(DONE_UNDO.door("thread_done", async (req, res) => {
    const { orgId } = req.user;
    const who = actor(req);
    const db = { query, run };
    const [own] = await query("SELECT donor_id FROM threads WHERE id=? AND org_id=?", [req.params.id, orgId]);
    // FIX-62: the close (or the reopen) and its journey move, one turn. FIX-258: a Done is one save too, answered once it is saved.
    const say = (status, body) => ({ status, body }), undo = !!req.body && req.body.done === false;
    const out = await (undo ? PE.oneMove : PE.oneSave)(orgId, own && own.donor_id, async () => {
    const [t] = await query("SELECT id, donor_id, next_step_label, closed_at, close_kind, close_reason, closing_interaction_id FROM threads WHERE id=? AND org_id=?", [req.params.id, orgId]);
    if (!t) return say(404, { error: "not_found", sentence: "That next step is no longer here." });
    if (undo) {
      if (!t.closed_at) return say(200, { ok: true, reopened: false });
      if (t.close_reason !== "done" || t.closing_interaction_id) return say(409, { error: "not_undoable", sentence: "That step was closed another way, so it stays closed." });
      const back = await PE.reverseForThread(db, orgId, t.id, who);
      try {
        await run("UPDATE threads SET closed_at=NULL, close_kind=NULL, close_reason=NULL WHERE id=? AND org_id=?", [t.id, orgId]);
      } catch (e) {
        if (/threads_one_open|unique/i.test(e.message)) return say(409, { error: "step_replaced", sentence: "A newer next step is already open for this person, so this one stays done." });
        throw e;
      }
      await TP.afterUndone(db, orgId, { kind: "thread_done", id: t.id }, who);   // MONEY-3 item 6: its thank-you comes back with it
      await WE.finish(db, orgId, "thread_done", t.id, who, "reopened");
      const kept = WE.keptSentence(back);
      return say(200, { ok: true, reopened: true, journeyBack: back.filter(r => r.ok && r.kind === "journey_completed").length,
        sentence: `${t.next_step_label} is open again.${back.some(r => r.ok && r.kind !== "step_opened") ? " Its journey is back where it was."
          : back.some(r => r.ok) ? " The journey step that opened after it is waiting again." : ""}${kept ? " " + kept : ""}` });
    }
    if (t.closed_at) return say(409, { error: "already_closed", sentence: "That step is already closed." });
    await run("UPDATE threads SET closed_at=NOW(), close_kind='dismissed', close_reason='done' WHERE id=? AND org_id=? AND closed_at IS NULL", [t.id, orgId]);
    const [d] = await query("SELECT name FROM donors WHERE id=? AND org_id=?", [t.donor_id, orgId]);
    const parent = { orgId, kind: "thread_done", id: t.id, donorId: t.donor_id, who };
    await WE.begin(db, { ...parent, sentence: `Marked done: ${t.next_step_label}${d && d.name ? ` for ${d.name}` : ""}.`,
      undo: { path: `/threads/${encodeURIComponent(t.id)}/done`, body: { done: false } } });
    // MONEY-3 item 6: a thank-you step's Done moves its gift and its draft with it (thanks/thankPair.js).
    await TP.afterDone(db, { orgId, threadId: t.id, answer: req.body && req.body.thanks, who, parent });
    await PE.advanceWithEffects(advanceCultivationPlan, parent, t.id, { actorId: who.id, actorName: who.name });
    return say(200, { ok: true, sentence: `Done: ${t.next_step_label}.`, listed: true });   // SENDS-3: Recent changes lists it from the server
    });
    res.status(out.status).json(out.body);
  })));
}

// A next step's task unticked: the journey move its close caused goes back, then the step opens again (TASKS-2, UNDO-1).
// FIX-62: in one turn, so nothing can advance the journey while the step still reads closed.
async function reopenStep({ query, run, withTransaction, runTx }, orgId, th, who) {
  return PE.oneMove(orgId, th.donor_id, async () => {
    await PE.reverseForThread({ query, run }, orgId, th.id, who);
    const [busy] = await query("SELECT id FROM threads WHERE org_id=? AND donor_id=? AND closed_at IS NULL AND id<>?", [orgId, th.donor_id, th.id]);
    if (busy) return { refused: { error: "step_replaced", sentence: "A newer next step is already open for this person, so this one stays done." } };
    await withTransaction(async client => {
      await runTx(client, `UPDATE threads SET closed_at=NULL, close_kind=NULL, close_reason=NULL, closing_interaction_id=NULL WHERE id=? AND org_id=?`, [th.id, orgId]);
      if (th.closing_interaction_id) await runTx(client, `DELETE FROM interactions WHERE id=? AND org_id=? AND metadata->>'via' = 'task_done'`, [th.closing_interaction_id, orgId]);
    });
    return { ok: true };
  });
}

// FIX-217: a grant report that went is what its step, "Write the report for …", asked for, so the step closes as Home's own Done
// closes one. A step somebody retyped is theirs. The grant report's save calls it, so the two commit together.
async function finishReportStep({ run }, orgId, threadId) {
  if (threadId) await run(`UPDATE threads SET closed_at=NOW(), close_kind='dismissed', close_reason='done'
                            WHERE id=? AND org_id=? AND closed_at IS NULL AND next_step_label LIKE 'Write the report%'`, [threadId, orgId]);
}

module.exports = { register, reopenStep, finishReportStep };
