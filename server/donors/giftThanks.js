// server/donors/giftThanks.js · FLOWS-11 item 6 (W-1114-Finance-04X). DELETING A GIFT CANCELS
// EVERY THANK-YOU IT STARTED, ONE WAY.
//
// The fleet deleted a past gift and kept "Call to say thank you, Due Nov 16" on the profile; a
// future gift's delete voided its thank-you with a logged note. One door, two outcomes: the
// delete voided tasks by `tasks.source_gift_id` (FIX-10), which a gift's own thank-you carries,
// but a past first gift's thank-you is the first step of the journey it started ("New donor,
// first year"), and a journey's step names its thread, never the gift. So the journey ran on for a
// gift that no longer existed.
//
// Inside the delete's own transaction, this stops every active journey the gift started: its
// open step's thread is closed with the reason `gift_deleted` (as the gift's own thread is), the
// task on that thread is voided with the same reason, and every step not done is skipped,
// "Skipped, the gift was removed". The count of voided tasks joins the delete's own count, so the
// one timeline note ("Gift removed, thank-you cancelled. …") says both.
//
// Which journeys a gift started: `source_gift_id` (stamped by journeyStart.js since FLOWS-11), a
// gift trigger's event `gift:<id>`, and, for a first-gift journey started before the stamp, a
// first-gift journey whose person has no other gift left (the gift that started it is gone).
"use strict";
const { queryTx, runTx } = require("../db/query");
const OWED = require("../core/thanksOwed");

const SKIPPED = "Skipped, the gift was removed";

// SQL: the active journeys gift `?` (args: org, donor, gift, gift, gift) started.
const STARTED_BY = `SELECT p.id, p.template_name FROM cultivation_plans p
   WHERE p.org_id = ? AND p.donor_id = ? AND p.status = 'active'
     AND (p.source_gift_id = ? OR p.trigger_event = 'gift:' || ?
          OR (p.source_gift_id IS NULL AND p.trigger_key = 'first_gift'
              AND NOT EXISTS (SELECT 1 FROM gifts og WHERE og.org_id = p.org_id AND og.donor_id = p.donor_id AND og.id <> ? AND og.amount > 0)))`;   // any gift row left, refunded or not: only a gift that is GONE stops it

// FIX-309 · A GIFT IS LEAVING THE FILE, AND SO DOES ITS THANK-YOU. The one function for a person's delete (gifts.js) and for a
// gift Stripe took back, a refund in full or a lost dispute (outreach/handlers/giftRemoved.js). In the caller's transaction,
// before the gift's row goes:
//   · its open tasks are voided and the thank-you step it opened is closed. A task already done stays done, and a step a
//     person wrote over it, or a meeting that took its place, stays;
//   · the journeys it started stop, and the shared draft lets go of it (stopJourneysOfGift below);
//   · one person has one open step, so the step may have stood for another gift that came in while it was open. It stays then,
//     for that gift. And a step another gift opened, kept only for this one because that other is thanked, closes.
// Answers { tasks, journeys, openSteps, drafts }; `snap` is the delete's snapshot, so its Undo puts all of it back.
async function cancelThanks(client, { orgId, donorId, giftId, who, snap = null }) {
  const db = { query: (s, a) => queryTx(client, s, a), run: (s, a) => runTx(client, s, a) };
  const TP = require("../thanks/thankPair");
  // The person's gifts still owed thanks, held in id order before any step is touched: one being thanked right now is waited for.
  const owed = await OWED.holdOwed(db.query, orgId, donorId, giftId), others = owed.filter(g => g.id !== giftId);
  const opened = (await db.query(`SELECT ${STEP} FROM threads WHERE org_id = ? AND opening_gift_id = ? AND closed_at IS NULL`, [orgId, giftId])).filter(TP.isThankThread);
  let tasks = await closeSteps(db, orgId, opened.map(t => t.id), giftId);
  const stopped = await stopJourneysOfGift(client, orgId, donorId, giftId, who, snap);
  tasks += stopped.tasks;
  if (donorId && others.length) tasks -= await handOver(db, orgId, { donorId, ids: [...opened.map(t => t.id), ...(stopped.threads || [])], others, snap });
  else if (donorId && owed.length) tasks += await closeKept(db, orgId, { donorId, giftId, snap });
  return { ...stopped, tasks };
}
const STEP = "id, donor_id, next_step_type, next_step_label, opening_gift_id";
// The step before its task, as "Done" on a step takes them (the threads trigger writes the task after): two orders would stand still.
const holdSteps = async (query, orgId, ids) => { if (ids.length) await query("SELECT id FROM threads WHERE org_id = ? AND id = ANY(?::text[]) ORDER BY id FOR UPDATE", [orgId, ids]); };
// Void first: closing a step marks its task done (the threads trigger), and a cancelled thank-you is never "Done".
async function closeSteps(db, orgId, ids, giftId = null) {
  await holdSteps(db.query, orgId, ids);
  const v = await db.run(`UPDATE tasks SET voided_at = NOW(), voided_reason = 'gift_deleted', updated_at = NOW()
      WHERE org_id = ? AND voided_at IS NULL AND COALESCE(done, 0) = 0
        AND (thread_id = ANY(?::text[]) OR (thread_id IS NULL AND (source_gift_id = ? OR thanks_gift_id = ?)))`, [orgId, ids, giftId, giftId]);
  if (ids.length) await db.run(`UPDATE threads SET closed_at = NOW(), close_kind = 'dismissed', close_reason = 'gift_deleted'
      WHERE org_id = ? AND id = ANY(?::text[]) AND closed_at IS NULL`, [orgId, ids]);
  return Number(v && v.changes) || 0;
}
// The step just closed stood for the person's newest gift that came in while it was open (or typed just before it opened).
async function handOver(db, orgId, { donorId, ids, others, snap }) {
  const TP = require("../thanks/thankPair");
  if (!ids.length || (await db.query("SELECT 1 FROM threads WHERE org_id = ? AND donor_id = ? AND closed_at IS NULL", [orgId, donorId])).length) return 0;
  const [th] = (await db.query(`SELECT ${STEP}, created_at - INTERVAL '10 minutes' AS since FROM threads WHERE org_id = ? AND id = ANY(?::text[]) ORDER BY created_at DESC`, [orgId, ids])).filter(TP.isThankThread);
  // A gift with an open task of its own has its thank-you there.
  const own = new Set((await db.query(`SELECT thanks_gift_id AS id FROM tasks WHERE org_id = ? AND thanks_gift_id = ANY(?::text[]) AND thread_id IS NULL
      AND voided_at IS NULL AND COALESCE(done, 0) = 0`, [orgId, others.map(g => g.id)])).map(t => t.id));
  const next = th && others.find(g => g.opens && !own.has(g.id) && new Date(g.created_at) >= new Date(th.since));
  if (!next) return 0;
  await TP.openForGift(db, orgId, th, next.id, snap);
  return 1;
}
// FIX-282: a merge was undone and this thank-you step left with its gift (`step`, as it was). If it also stood for one the kept person gave
// while it was open, they get a step like it for that one.
async function standsForAnother(client, orgId, { donorId, step }) {
  const db = { query: (s, a) => queryTx(client, s, a), run: (s, a) => runTx(client, s, a) };
  const others = (await OWED.holdOwed(db.query, orgId, donorId, null)).filter(g => g.id !== step.opening_gift_id);
  const next = others.find(g => g.opens && new Date(g.created_at) >= new Date(new Date(step.created_at).getTime() - 600000));
  if (!next || (await db.query("SELECT 1 FROM threads WHERE org_id = ? AND donor_id = ? AND closed_at IS NULL", [orgId, donorId])).length) return 0;
  const label = String(step.next_step_label || "").replace(/^Call to thank for the \$[\d,.]+ gift$/, "Call to thank them"), id = require("../shared/newId").newId("th");
  await db.run("INSERT INTO threads SELECT * FROM jsonb_populate_record(NULL::threads, ?::jsonb)", [JSON.stringify({ ...step, id, donor_id: donorId, opening_gift_id: next.id, next_step_label: label })]);
  await db.run("UPDATE tasks SET source_gift_id = ? WHERE org_id = ? AND thread_id = ?", [next.id, orgId, id]);
  return 1;
}
// Nobody of theirs is owed thanks once this gift goes, and the step was opened by a gift already thanked.
async function closeKept(db, orgId, { donorId, giftId, snap }) {
  const TP = require("../thanks/thankPair");
  const [th] = (await db.query(`SELECT ${STEP} FROM threads WHERE org_id = ? AND donor_id = ? AND closed_at IS NULL AND opening_gift_id <> ?`, [orgId, donorId, giftId])).filter(TP.isThankThread);
  if (!th || !(await OWED.isThanked(db.query, orgId, th.opening_gift_id))) return 0;
  const ids = [th.id];
  if (snap) {
    snap.threads = [...new Set([...(snap.threads || []), ...ids])];
    snap.tasks = [...new Set([...(snap.tasks || []), ...(await db.query("SELECT id FROM tasks WHERE org_id = ? AND thread_id = ANY(?::text[]) AND voided_at IS NULL AND COALESCE(done, 0) = 0", [orgId, ids])).map(t => t.id)])];
  }
  return closeSteps(db, orgId, ids);
}

// What the timeline says when Stripe took the gift: `why` is "the gift was given back" or "the bank took the gift back".
function takenBackWords(g, { tasks = 0, journeys = [] }, why) {
  const names = journeys.join(", "), many = journeys.length > 1;
  if (tasks > 0 && !wasThanked(g)) return `The thank-you for this gift was cancelled: ${why}.${journeys.length ? ` The ${many ? "journeys" : "journey"} it started (${names}) ${many ? "were" : "was"} stopped.` : ""}`;
  return journeys.length ? `The ${many ? "journeys" : "journey"} this gift started (${names}) ${many ? "were" : "was"} stopped: ${why}.` : null;
}
async function takenBack(client, { orgId, giftId, who, why }) {
  const g = await OWED.theGift((s, a) => queryTx(client, s, a), orgId, giftId);
  if (!g) return;
  const note = takenBackWords(g, await cancelThanks(client, { orgId, donorId: g.donor_id, giftId, who }), why);
  if (note && g.donor_id) await writeLine(client, { orgId, g, who, note, metadata: { via: "stripe", removed_gift_id: g.id, line_key: `thanks-cancelled:${g.id}` } });
}

// In the delete's transaction, before the gift row goes. Answers { tasks, journeys: [names] }.
// MONEY-3 item 6: then the gift's thank-you drafts follow the steps the delete closed (thanks/thankPair.js);
// `snap` is the delete's snapshot, so its Undo puts them back.
async function stopJourneysOfGift(client, orgId, donorId, giftId, who, snap = null) {
  const out = await stopPlans(client, orgId, donorId, giftId, who);
  const db = { query: (s, a) => queryTx(client, s, a), run: (s, a) => runTx(client, s, a) };
  out.drafts = await require("../thanks/thankPair").onGiftDelete(db, { orgId, giftId, who, snap, closedThreadIds: out.threads || [] });
  out.tasks -= out.drafts.reopened || 0;   // a thank-you step kept for the day's other gifts was not cancelled, so the sentences don't say it was
  return out;
}
async function stopPlans(client, orgId, donorId, giftId, who) {
  if (!donorId) return { tasks: 0, journeys: [] };
  const plans = await queryTx(client, STARTED_BY, [orgId, donorId, giftId, giftId, giftId]);
  if (!plans.length) return { tasks: 0, journeys: [] };
  const ids = plans.map(p => p.id);
  const steps = await queryTx(client, `SELECT id, thread_id, status FROM cultivation_plan_steps
                                        WHERE org_id = ? AND plan_id = ANY(?::text[]) AND status IN ('open','pending')`, [orgId, ids]);
  const threads = steps.filter(s => s.status === "open" && s.thread_id).map(s => s.thread_id);
  // NUMBERS-10 item 6: the open step's own words, for the timeline line that says it was cancelled.
  const openSteps = (await queryTx(client, `SELECT label FROM cultivation_plan_steps WHERE org_id = ? AND plan_id = ANY(?::text[]) AND status = 'open'`, [orgId, ids])).map(s => s.label);
  let tasks = 0;
  if (threads.length) {
    await holdSteps((s, a) => queryTx(client, s, a), orgId, threads);
    // Void first: closing a thread marks its task done (the thread's trigger), and a voided task is
    // never "Done" on the timeline (the walk caught it reading done).
    const v = await runTx(client, `UPDATE tasks SET voided_at = NOW(), voided_reason = 'gift_deleted', updated_at = NOW()
                                    WHERE org_id = ? AND thread_id = ANY(?::text[]) AND voided_at IS NULL AND COALESCE(done, 0) = 0`, [orgId, threads]);
    tasks = Number(v && v.changes) || 0;
    await runTx(client, `UPDATE threads SET closed_at = NOW(), close_kind = 'dismissed', close_reason = 'gift_deleted'
                          WHERE org_id = ? AND id = ANY(?::text[]) AND closed_at IS NULL`, [orgId, threads]);
  }
  if (steps.length) {
    await runTx(client, `UPDATE cultivation_plan_steps SET status = 'skipped', closed_at = NOW(), closed_by = ?, closed_by_name = ?, skip_reason = ?
                          WHERE org_id = ? AND id = ANY(?::text[])`, [who.id, who.name, SKIPPED, orgId, steps.map(s => s.id)]);
  }
  await runTx(client, `UPDATE cultivation_plans SET status = 'abandoned', closed_at = NOW(), end_reason = 'gift_deleted'
                        WHERE org_id = ? AND id = ANY(?::text[])`, [orgId, ids]);
  return { tasks, journeys: plans.map(p => p.template_name || "a journey"), openSteps, threads };
}

// NUMBERS-10 item 6 (W-1127-Finance-03): "deleting a donor's gifts still leaves the 'Call to say thank
// you' journey step and note in place with no gift behind it". The step was skipped and its task voided,
// but the timeline kept "Journey step: Call to say thank you, due …" with nothing after it to say the
// thank-you would not happen. So when a delete cancels a thank-you (a journey's open step, or a task
// Steward made for the gift), the timeline gets ONE line saying so; the gift's Undo takes the line away
// (giftDeleteUndo.js, `cancelLineId`), so an undone delete leaves the timeline as it was (THANKS-1's
// complaint was a note that never went away). Inside the delete's transaction. Answers the line's id or null.
const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = d => /^\d{4}-\d{2}-\d{2}/.test(String(d || "")) ? `${MON[Number(String(d).slice(5, 7)) - 1]} ${Number(String(d).slice(8, 10))}, ${String(d).slice(0, 4)}` : "";
function cancelWords(g, { tasks = 0, journeys = [], openSteps = [] } = {}) {
  if (!(tasks > 0) && !journeys.length) return null;
  const day = dayWords(g.date);
  const what = `the ${usd(Math.round((Number(g.amount) || 0) * 100))} gift${day ? ` of ${day}` : ""} was removed`;
  if (journeys.length) {
    const step = openSteps.length ? `${openSteps.join(", ")} (${journeys.join(", ")}) is cancelled` : `the journey it started (${journeys.join(", ")}) is stopped`;
    return `Thank-you cancelled: ${what}, so ${step}.`;
  }
  return `Thank-you cancelled: ${what}, so ${tasks === 1 ? "the thank-you task Steward made for it is" : `the ${tasks} tasks Steward made for it are`} cancelled.`;
}
// NUMBERS-13 item 5 (the brief's call, over THANKS-1's "nothing on the timeline"): every gift delete leaves ONE line,
// as a pledge delete does ("Pledge deleted: $X."), so the delete dialog's promise and the timeline agree. When the
// delete cancelled a thank-you, the line is NUMBERS-10's "Thank-you cancelled: …", which says the gift was removed.
// The Undo (giftDeleteUndo.js restore) takes the line away again.
function deletedWords(g) {
  const day = dayWords(g.date);
  return `Gift deleted: ${usd(require("../money/cents").storedCentsOr0(g.amount))}${day ? ` of ${day}` : ""}.`;
}
// SAFE-3 item 6 (fleet: "deleting a $40 gift wrote 'Thank-you cancelled' for a gift that had been thanked"):
// the delete always writes "Gift deleted: $40 of Oct 2, 2026."; "Thank-you cancelled: …" is a second line,
// written only when a thank-you was actually pending (the gift not yet thanked, and the delete cancelled its
// thank-you task or journey). A thanked gift's stopped journey is said on the deleted line. Answers the ids written.
// FIX-156: the one rule's answer (thanks.js THANKED) where the caller read it with the gift; a receipt or a tax letter is not one.
const wasThanked = g => !!(g && (typeof g.thanked === "boolean" ? g.thanked : g.acknowledgement_sent === true || g.thanked_at));   // ACK-READ-OK: whether a thank-you was still pending
function deleteLines(g, { tasks = 0, journeys = [], openSteps = [] } = {}) {
  if (!g || !g.donor_id) return [];
  const cancelled = cancelWords(g, { tasks, journeys, openSteps });
  if (!cancelled) return [deletedWords(g)];
  if (!wasThanked(g)) return [deletedWords(g), cancelled];
  return [journeys.length ? `${deletedWords(g)} The journey it started (${journeys.join(", ")}) is stopped.` : deletedWords(g)];
}
async function cancelLine(client, { orgId, g, who, tasks, journeys, openSteps }) {
  const notes = deleteLines(g, { tasks, journeys, openSteps });
  if (!notes.length) return [];
  const ids = [];
  for (const [i, note] of notes.entries()) ids.push(await writeLine(client, { orgId, g, who, note,
    metadata: { via: "gift_delete", removed_gift_id: g.id, line_key: `${i ? "thanks-cancelled" : "gift-deleted"}:${g.id}` } }));
  return ids;
}
async function writeLine(client, { orgId, g, who, note, metadata }) {
  const [o] = await queryTx(client, "SELECT timezone FROM orgs WHERE id = ?", [orgId]);
  const day = require("../../shared/numbers/orgTime").orgToday({ timezone: o && o.timezone });   // ORG_TZ_SEAM_OK (the org's civil today)
  const id = require("../shared/newId").newId("i");
  await runTx(client, `INSERT INTO interactions (id, org_id, donor_id, type, note, date, created_by, logged_by_name, metadata)
                        VALUES (?, ?, ?, 'activity', ?, ?, ?, ?, ?)`,
    [id, orgId, g.donor_id, note, day, (who && who.id) || "system:gift-delete", (who && who.name) || null, JSON.stringify(metadata)]);
  return id;
}

// The timeline's one note for a delete: the words FIX-10 wrote for the gift's own tasks, and the
// journeys it stopped. null when nothing was cancelled.
function deleteNote(tasks, journeys = []) {
  if (!(tasks > 0) && !journeys.length) return null;
  const n = Math.max(0, tasks);
  let s = "Gift removed, thank-you cancelled.";
  if (n > 0) s += ` ${n === 1 ? "One task" : `${n} tasks`} Steward had created for this gift ${n === 1 ? "was" : "were"} voided.`;
  if (journeys.length) s += ` The journey it started (${journeys.join(", ")}) was stopped.`;
  return s;
}

// THANKS-1: what the delete cancelled, for the Recent changes line ("" when nothing was).
function cancelledWords(tasks, journeys = []) {
  const n = deleteNote(tasks, journeys);
  return n ? n.replace(/^Gift removed, thank-you cancelled\.\s*/, "Its thank-you was cancelled. ").trim() : "";
}

module.exports = { standsForAnother, cancelThanks, takenBack, takenBackWords, stopJourneysOfGift, deleteNote, cancelledWords, cancelLine, cancelWords, deleteLines, deletedWords, STARTED_BY, SKIPPED };
