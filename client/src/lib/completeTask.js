// client/src/lib/completeTask.js · FLOWS-17 item 2 (a pilot equine center, a paying customer).
// ONE WAY TO TICK A TASK, WHEREVER IT IS SHOWN.
//
// Allie: "I keep coming to this screen and want to … check box on this screen to mark it as
// done and it doesn't let you here … I have to go to the task tab on the left column." The
// profile drew an empty square beside each open task (Activity and its Tasks tab) that was only a
// picture, and its "Mark done" wrote the whole row back with PUT /tasks/:id, with no Undo and
// no next repeat. Every box now comes here: the Tasks page's own call, POST /tasks/:id/complete
// (which closes a next step through its Thread and makes a repeat's next one), with the same Undo.
// api.js tells lib/changes.js that a task changed, so the Tasks page, Home, the badge and the
// profile all re-read with no reload.
//
// Answers { ok: true, row } when done; { needsOutcome: true, kind } when it is a call or meeting
// that has to say how it went first (the caller opens that dialog, as the Tasks page does);
// throws anything else.
import { apiFetch } from "../api";
import { offerUndo } from "../components/EditHistory";
import { fmtDayShort } from "./taskDue";
// ConfirmDialog is loaded only when a thank-you question is asked (MONEY-3 item 6; Home's first-look budget).

// MONEY-3 item 6: a thank-you's task and its draft move together. Before a thank-you task or Thread step
// is marked done, ask whether the thank-you went another way (server/thanks/thankPair.js says when to ask and
// in what words). Answers { thanks } for the Done's body ({} when there is nothing to ask), or null when she
// cancelled. A question that can't be read never blocks the tick: the server then means "thanked".
export async function thanksAnswer({ taskId = null, threadId = null }) {
  const path = taskId ? `/tasks/${encodeURIComponent(taskId)}/thanks-pair` : `/threads/${encodeURIComponent(threadId)}/thanks-pair`;
  let q = null;
  try { q = await apiFetch(path); } catch { return {}; }
  if (!q || !q.ask) return {};
  return askThanks(q);
}

// "Done: Ask about the gala?" keeps its own mark; only a bare title gets a full stop.
export const doneWords = title => `Done: ${String(title || "").trim()}${/[.?!]$/.test(String(title || "").trim()) ? "" : "."}`;

export const completeCall = (id, done, extra = {}) =>
  apiFetch(`/tasks/${encodeURIComponent(id)}/complete`, { method: "POST", body: JSON.stringify({ ...extra, done }) });

export async function completeTask(t, { after = null, undo = true, answered = null } = {}) {
  let row;
  const thanks = answered || await thanksAnswer({ taskId: t.id });
  if (!thanks) return { cancelled: true };
  try { row = await completeCall(t.id, true, thanks); }
  catch (e) {
    // HONEST-12 item 4: the question could not be read first; the server's refusal carries it.
    if (e && e.error === "needs_thanks" && e.question) {
      const again = await askThanks(e.question);
      if (!again) return { cancelled: true };
      return completeTask(t, { after, undo, answered: again });
    }
    if (e && e.error === "needs_outcome") return { needsOutcome: true, kind: e.kind || null, sentence: e.sentence || null };
    throw e;
  }
  if (after) await after();
  if (undo) offerUndo({
    listed: !!(row && row.listed),   // SENDS-3: the server lists the tick in Recent changes; the toast keeps no second copy
    message: row && row.next ? `${doneWords(t.title)} The next one is on ${fmtDayShort(row.next.due)}.` : doneWords(t.title),
    undoAction: async () => { const r = await completeCall(t.id, false); if (after) await after(); return r; },
  }, t.title);
  return { ok: true, row };
}

// HONEST-12 item 4 (fleet: "Mark task done clears the draft without asking 'were they thanked?'"). The profile
// rail's Mark done posted the step's Done with no answer, so the server read "thanked" and took the draft out
// unasked. Every Done on a next step comes here: the question first, then the Done, with the same Undo as Home's.
// The server refuses an unanswered Done on a thank-you that waits (409 needs_thanks, server/thanks/doneUndo.js);
// if the question could not be read first, that refusal carries it, and it is asked then.
export async function doneStep({ threadId, label, after = null }) {
  const path = `/threads/${encodeURIComponent(threadId)}/done`;
  let thanks = await thanksAnswer({ threadId });
  if (!thanks) return { cancelled: true };
  let r;
  try { r = await apiFetch(path, { method: "POST", body: JSON.stringify(thanks) }); }
  catch (e) {
    if (!(e && e.error === "needs_thanks" && e.question)) throw e;
    thanks = await askThanks(e.question);
    if (!thanks) return { cancelled: true };
    r = await apiFetch(path, { method: "POST", body: JSON.stringify(thanks) });
  }
  if (after) await after();
  offerUndo({ listed: true, message: `Done: ${label}`,
    undoAction: async () => { const u = await apiFetch(path, { method: "POST", body: JSON.stringify({ done: false }) }); if (after) await after(); return u; } }, label);
  return { ok: true, row: r };
}

async function askThanks(q) {
  const { askConfirm } = await import("../components/ConfirmDialog");
  const a = await askConfirm({ title: q.title, body: q.sentence, yes: q.yes, alt: q.alt, no: "Cancel" });
  return a === true ? { thanks: "elsewhere" } : a === "alt" ? { thanks: "not_needed" } : null;
}
