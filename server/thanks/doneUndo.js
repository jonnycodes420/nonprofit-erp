// server/thanks/doneUndo.js · HONEST-12 item 4. A THANK-YOU UNDOES THE WAY IT WAS DONE.
//
// Fleet (10 Dec): "Mark task done clears the draft without asking 'were they thanked?'; undoing via Mark not
// thanked restores the draft but not the task, while Mark sent undo restores both."
//
// MONEY-3 made a thank-you's task and its draft move together (thankPair.js), and the Done's question lived in
// the client (lib/completeTask.js thanksAnswer). The profile rail's Mark done never asked, and a Done that carried
// no answer meant "thanked" on the server, so one forgotten door cleared the draft silently. Two rules, here:
//
//   · askFirst: a single Done (POST /tasks/:id/complete, POST /threads/:id/done) on a thank-you that still waits
//     must say how it was thanked ({ thanks: 'elsewhere' | 'not_needed' }). Without an answer it is refused with
//     409 needs_thanks and the question itself, and nothing is written. A door that forgets to ask can no longer
//     clear a draft; it shows the question instead. (Bulk Done still means "thanked", with its own Undo.)
//   · reopenDones: Mark not thanked on a gift whose draft a Done took out of the queue takes that Done back the way
//     the Done's own Undo does (the task or step opens again, its draft and gift come back), so every undo of a
//     thank-you restores both the task and the draft.
"use strict";

const TP = require("./thankPair");

// The Done doors, by the write_effects header kind their Done writes (task_done, thread_done): each is the route's own
// handler, so taking a Done back here is exactly that door's Undo ({ done: false }).
const DOORS = {};
function door(kind, handler) { DOORS[kind] = handler; return handler; }

async function viaDoor(kind, req, id) {
  const handler = DOORS[kind];
  if (!handler) return { status: 0, body: null };
  const out = { status: 200, body: null };
  const res = { status(n) { out.status = n; return res; }, json(b) { out.body = b; return res; }, set() { return res; } };
  await handler({ user: req.user, params: { id: String(id) }, body: { done: false }, query: {}, headers: {}, get: () => undefined }, res);
  return out;
}

const first = n => String(n || "").trim().split(/\s+/)[0] || null;

// Middleware for the two single Done doors. `kind` is "task" or "thread".
function askFirst(kind) {
  return (req, res, next) => {
    const body = req.body || {};
    if (body.done === false || TP.ANSWERS.includes(String(body.thanks || ""))) return next();
    (async () => {
      const { query } = require("../../db");
      const orgId = req.user.orgId;
      let task = null, threadId = null, donorId = null;
      if (kind === "task") {
        [task] = await query("SELECT * FROM tasks WHERE id=? AND org_id=? AND voided_at IS NULL", [req.params.id, orgId]);
        if (!task || task.done === 1 || task.done === true) return next();
        donorId = task.donor_id;
      } else {
        const [th] = await query("SELECT id, donor_id, closed_at FROM threads WHERE id=? AND org_id=?", [req.params.id, orgId]);
        if (!th || th.closed_at) return next();
        threadId = th.id; donorId = th.donor_id;
      }
      const [d] = donorId ? await query("SELECT name FROM donors WHERE id=? AND org_id=?", [donorId, orgId]) : [];
      const q = await TP.question(query, orgId, { task, threadId, name: first(d && d.name) });
      if (!q.ask) return next();
      res.status(409).json({ error: "needs_thanks", question: q,
        sentence: `${q.title} Say whether the thank-you went another way, and then it is marked done.` });
    })().catch(next);
  };
}

// Mark not thanked: the Dones that took these drafts out of the queue, taken back by their own door's Undo.
// Answers { reopened, kept: [sentences] }.
async function reopenDones({ query }, req, draftIds) {
  if (!draftIds || !draftIds.length) return { reopened: 0, kept: [] };
  const rows = await query(`SELECT DISTINCT parent_kind, parent_id FROM write_effects
      WHERE org_id=? AND kind='draft_retired' AND table_name='thank_you_drafts' AND row_id = ANY(?::text[]) AND undone_at IS NULL
        AND parent_kind IN ('task_done', 'thread_done')`, [req.user.orgId, draftIds]);
  let reopened = 0; const kept = [];
  for (const r of rows) {
    const out = await viaDoor(r.parent_kind, req, r.parent_id);
    if (out.status === 200) reopened++;
    else if (out.body && out.body.sentence) kept.push(out.body.sentence);
  }
  return { reopened, kept };
}

module.exports = { door, askFirst, reopenDones };
