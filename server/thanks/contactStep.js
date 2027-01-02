// server/thanks/contactStep.js · FIX-285. A CONTACT NEVER MARKS A GIFT'S THANK-YOU DONE.
//
// A meeting's note (server/outreach/meetingNote.js) and an email in either direction (closeThreadStepForContact) finish an
// open "get in touch" step. "Send thank-you note" was one of them, so coffee, a schedule, or a change of address the donor
// sent in marked a $20 gift's thank-you done though nobody had thanked. One rule for both now:
//
//   · nothing owed (shared/numbers/mayAsk.js OWED): every contact step closes as an outcome, as before;
//   · a gift owed: its thank-you step still gives up the person's one open place, so a journey that was waiting takes its
//     turn on the day it always did, but it closes `dismissed`, reason `thank_you_task`, and each gift it stood for goes on
//     as that gift's one task (thankYouOnce.js, the only writer). A step that stands for no gift (a volunteer's journey's
//     "Thank them for signing up") is answered, and the gifts waiting behind it get their tasks.
//
// The same task is a gift's thank-you wherever its step has no place: `keep`, called by openGiftThread, by the next step
// typed after a meeting, and when a journey's own thank-you goes back to waiting; and `rest`, after a Done thanked for one
// of two gifts. A gift she said needs no thank-you never gets one back.
//
// ORDER OF LOCKS: a journey's turn is taken before this and never inside it; then the person's thank-you lock, the gifts,
// the step, its task. A gift being thanked at the same moment either is seen as thanked here, or finds the new task and
// closes it.
"use strict";
const { query, run, inOneStep } = require("../db/query");
const { withPersonLock } = require("../shared/personLock");
const MAY = require("../../shared/numbers/mayAsk");
const CORE = require("../core/thankable");
const TP = require("./thankPair");
const { THANK_TYPES } = require("../shared/thankYouOnce");

const ACTOR = { id: "system:thank-you", name: "Steward (thank-you)" };
const turn = (orgId, donorId, fn) => withPersonLock("thank-you", orgId, donorId, fn);
const journeyStep = (orgId, by) => require("../shared/outbox").dep("giftOfJourneyStep")(orgId, by);

// fn(owed): the person's gifts owed thanks, newest first, held until what fn writes is saved.
const holding = (orgId, donorId, fn) => inOneStep(() => turn(orgId, donorId, async () => {
  const seen = await MAY.allOwed(query, orgId, donorId);
  if (!seen.length) return fn(seen);
  await CORE.holdGifts(query, orgId, seen.map(g => g.id));
  return fn(await MAY.allOwed(query, orgId, donorId));
}));

// Everybody at one meeting: each person's lock to the commit, then all their gifts at once in id order. Person by person,
// the gifts were in another order than "Mark as thanked" takes a couple's in, and the two stopped each other.
async function holdAll(orgId, donorIds) {
  for (const id of [...donorIds].sort()) await turn(orgId, id, async () => {});
  const owed = await MAY.allOwed(query, orgId, donorIds);
  if (owed.length) await CORE.holdGifts(query, orgId, owed.map(g => g.id));
}

// The gifts "No thank-you needed" was said about: their draft left the queue that way, or that Done still stands. One whose
// draft was brought back waits again. And the ones she put away herself: the step that stood for them was dismissed ("Handled
// outside Steward"), or their task was deleted.
async function declined(orgId, donorId, gifts) {
  const ids = gifts.map(g => g.id), said = new Set(await CORE.declinedByDone(query, orgId, ids)), away = new Set(await CORE.taskDeleted(query, orgId, ids));
  const put = await query(
    `SELECT opening_gift_id, (created_at - INTERVAL '10 minutes')::text AS since, closed_at::text AS until FROM threads
      WHERE org_id=? AND donor_id=? AND close_kind='dismissed' AND close_reason IN ('handled_outside', 'no_longer_prospect') AND opening_gift_id IS NOT NULL AND next_step_type = ANY(?::text[])`, [orgId, donorId, THANK_TYPES]);
  for (const g of gifts) if (put.some(t => t.opening_gift_id === g.id || (g.at >= t.since && g.at <= t.until))) away.add(g.id);
  const drafts = await query(
    `SELECT gift_id, also_gift_ids, skipped_at IS NULL AS open, retired_reason FROM thank_you_drafts
      WHERE org_id=? AND sent_at IS NULL AND (gift_id = ANY(?::text[]) OR also_gift_ids && ?::text[])`, [orgId, ids, ids]);
  const covers = (d, id) => d.gift_id === id || (d.also_gift_ids || []).includes(id);
  return new Set(ids.filter(id => {
    if (away.has(id)) return true;
    const own = drafts.filter(d => covers(d, id));
    return !own.some(d => d.open) && (said.has(id) || own.some(d => d.retired_reason === "not_needed"));
  }));
}

// The gifts a step stood for: the one that opened it and those that came in while it was open (they opened no step of their
// own), or the newest. An imported gift opens no step, so it is only ever the newest. A monthly plan's own charge opens none
// either, and has its own automatic thank-you, so it is never one of them unless it opened the step.
async function stoodFor(orgId, donorId, owed, { opening = null, since = null, except = [] }) {
  const no = await declined(orgId, donorId, owed);
  const left = owed.filter(g => !except.includes(g.id) && !no.has(g.id) && (!g.renewal || g.id === opening));
  const own = left.filter(g => g.id === opening || (since && !g.imported && g.at >= since));
  return own.length ? own : left.slice(0, 1);
}

// Each gift's one task, for the person's owner, due when its step would have been. Nobody openGiftThread refuses gets one.
// `step`: the one that gave up its place. Its owner keeps the tasks, and the gift that opened it keeps the words and the day she gave it.
// Answers the ids of the tasks this wrote.
async function tasksFor(orgId, donorId, gifts, actor, { step = null, opening = null, besides = null } = {}) {
  if (!gifts.length) return [];
  const d = await CORE.thankable(query, orgId, donorId, step && step.owner_id);
  if (!d) return [];
  const today = require("../../shared/numbers/orgTime").orgToday(d);   // ORG_TZ_SEAM_OK
  const { nextStepSuggestion } = await import("../../shared/threadShape.js");
  const { usd } = require("../../shared/numbers/giftText"), { thankFrom } = require("../../shared/numbers/thankDue");
  const made = [], own = nextStepSuggestion("gift", today).label;
  for (const g of gifts) {
    const its = step && g.id === opening ? step : null, hers = its && its.opening_gift_id === g.id && its.next_step_label !== own ? its.next_step_label : null;
    const r = await require("../shared/thankYouOnce").thankYouTaskOnce({ orgId, donorId, giftId: g.id, again: true, besides, actor,
      title: hers || `Send thank-you note for the ${usd(g.cents)} gift`, due: (its && its.due) || nextStepSuggestion("gift", thankFrom(g.date, today)).due,
      assignee: d.owner_id ? { id: d.owner_id, name: d.assigned_to_name } : null });
    if (r.created) made.push(r.id);
  }
  return made;
}

// A contact answers the person's open contact step. `before`, `spared` and `gift` are a meeting's own money: a step opened
// since it, the steps of a journey it started, and the gift itself, whose own work is told again. `gifts`: only a step a gift opened.
const STEP = "id, next_step_type, next_step_label, opening_gift_id, owner_id, LEFT(due_date::text, 10) AS due, (created_at - INTERVAL '10 minutes')::text AS since";   // `since`: two gifts typed together, before the first one's step opened
async function contact(orgId, donorId, interactionId, { date, before = null, spared = [], gift = null, gifts = false }) {
  const { CONTACT_STEP_TYPES } = await import("../../shared/mailboxLog.js");
  const open = lock => query(
    `SELECT ${STEP} FROM threads WHERE org_id=? AND donor_id=? AND closed_at IS NULL AND next_step_type = ANY(?) AND opened_on <= ?
        AND (?::timestamptz IS NULL OR created_at < ?::timestamptz) AND NOT (id = ANY(?::text[]))${gifts ? " AND opening_gift_id IS NOT NULL" : ""}${lock}`,
    [orgId, donorId, CONTACT_STEP_TYPES, date, before, before, spared]);
  if (!(await open("")).length) return;
  await holding(orgId, donorId, async owed => {
    for (const s of await open(" FOR UPDATE")) {
      const thanks = TP.isThankThread(s) && owed.length > 0;
      const journey = thanks && !s.opening_gift_id ? await journeyStep(orgId, { threadId: s.id }) : null;
      if (thanks && !(journey && !journey.giftId)) {
        await run("UPDATE threads SET closed_at=NOW(), close_kind='dismissed', close_reason='thank_you_task' WHERE id=? AND org_id=?", [s.id, orgId]);
        await run("UPDATE tasks SET voided_at=NOW(), voided_reason='thank_you_task', updated_at=NOW() WHERE org_id=? AND thread_id=? AND voided_at IS NULL", [orgId, s.id]);
      } else await run("UPDATE threads SET closed_at=NOW(), close_kind='outcome', closing_interaction_id=? WHERE id=? AND org_id=?", [interactionId, s.id, orgId]);
      if (!thanks) continue;
      const opening = s.opening_gift_id || (journey && journey.giftId) || null;
      await tasksFor(orgId, donorId, await stoodFor(orgId, donorId, owed, { opening, since: s.since, except: gift ? [gift] : [] }), ACTOR, { step: s, opening });
    }
  });
}

// One gift whose step has no place on the Thread: its thank-you is its task, while it is owed.
const keep = (orgId, donorId, giftId, actor = ACTOR) => holding(orgId, donorId, async owed => {
  const g = owed.find(x => x.id === giftId);
  return g && !(await declined(orgId, donorId, [g])).size ? tasksFor(orgId, donorId, [g], actor) : [];
});

// After a Done on the step `threadId`, which answered for `answered`: the other gifts it stood for.
const rest = (orgId, donorId, threadId, answered, actor) => holding(orgId, donorId, async owed => {
  const [s] = owed.length ? await query(`SELECT ${STEP} FROM threads WHERE id=? AND org_id=?`, [threadId, orgId]) : [];
  return s ? tasksFor(orgId, donorId, await stoodFor(orgId, donorId, owed, { opening: s.opening_gift_id, since: s.since, except: answered }), actor, { step: { owner_id: s.owner_id } }) : [];
});

// Not thanked after all, and what its thanks closed is open again as far as it can be (giftCloses.js reopen): a gift that
// still has nothing gets its task, beside a step that opened for a later gift. After that Undo is saved, never inside it.
async function waitAgain(orgId, donorId, giftIds, actor = ACTOR) {
  const ids = [].concat(giftIds || []).filter(Boolean);
  if (!donorId || !ids.length) return [];
  return holding(orgId, donorId, async owed => {
    const [s] = await query(`SELECT ${STEP} FROM threads WHERE org_id=? AND donor_id=? AND closed_at IS NULL`, [orgId, donorId]);
    const made = [];
    for (const g of owed.filter(x => ids.includes(x.id) && !x.renewal)) {
      const its = !s || !s.opening_gift_id || s.opening_gift_id === g.id || g.at >= s.since;
      made.push(...await tasksFor(orgId, donorId, [g], actor, { besides: its ? null : s.id }));
    }
    return made;
  });
}

// A journey's own thank-you opened: a task written for its gift goes (settleThankYous). It went back to waiting: the gift's comes back.
const isThank = step => TP.isThankThread({ next_step_type: step.step_type, next_step_label: step.label });
async function journeyThanks(orgId, stepId, { open }) {
  const j = await journeyStep(orgId, { stepId });
  if (!j || !j.giftId || !isThank(j)) return;
  if (open) await require("../shared/thankYouOnce").settleThankYous(orgId, j.donorId, j.giftId);
  else await keep(orgId, j.donorId, j.giftId);
}

// Core asks for these by name (server/boot/signalReaders.js loads this file): a contact, a gift whose step found no place, a journey's step undone.
require("../shared/outbox").configure({ holdThanks: holdAll, answerContactStep: contact, keepThankYou: keep, journeyThanks, giftWaitsAgain: waitAgain });
module.exports = { contact, holdAll, keep, rest, waitAgain, journeyThanks, isThank, ACTOR };
