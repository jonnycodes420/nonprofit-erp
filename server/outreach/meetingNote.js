// server/outreach/meetingNote.js · FIX-242. ONE NOTE FOR A MEETING, SAVED WHOLE.
//
// "How did it go?" is one press made of several saves: the pledge or gift she confirmed, then her note. The money goes
// first, through the ordinary pledge and gift routes, and the note last (client MeetingPanels.jsx), so the profile keeps
// asking until everything is in. This file is the note's half.
//
//   ONE PRESS CLAIMS THE MEETING. The route looked at logged_at and then wrote, with nothing between, so three presses in
//   one instant wrote three notes. Now `logged_at IS NULL` is part of the write, and the note, the steps and the mark are
//   one transaction: a stop halfway leaves a meeting nobody has written up.
//
//   A NOTE NEVER ANSWERS THIS MEETING'S OWN GIFT. A meeting closes the contact steps that were open for the person. With
//   the gift in first, one of those is the gift's own "Send thank-you note", or the first step of a journey the gift
//   started, and the note marked it done though nobody had thanked. So:
//     no next step typed   what opened since the gift stays open; if another step was in the gift's way, its thank-you is
//                          opened now that the way is clear (R.tellAgain, handlers/journeys.js);
//     a next step typed    hers is the open step. The thank-you is dismissed, never "done"; a journey's step waits its turn.
//   This is what the record said when the note went first. A pledge's own journey ("They make a pledge") is spared the same way.
"use strict";
const { query, run, withAmbientTransaction } = require("../db/query");
const { newId } = require("../shared/newId");
const { withPersonLock } = require("../shared/personLock");
const OUTBOX = require("../shared/outbox");
const R = require("../core/meetingRecord");
const THANKS = require("../thanks/contactStep");

// Every journey write takes the person's turn, so this one does too, and before it holds any row.
const inTurn = (orgId, ids, fn) => ids.length ? withPersonLock("journey", orgId, ids[0], () => inTurn(orgId, ids.slice(1), fn)) : fn();
const journeysSince = (orgId, donorId, money) => money ? OUTBOX.dep("journeyStepsSince")(orgId, donorId, money.at) : [];

// What this meeting brought in, by person: when its first pledge or gift was saved, and the gift's id if there is one.
async function moneyFrom(orgId, eventId, people) {
  const gifts = await R.giftsFrom(orgId, eventId, people), pledges = await OUTBOX.dep("pledgesFromMeeting")(orgId, eventId, people);
  return new Map(people.filter(d => gifts.has(d) || pledges.has(d)).map(d => [d,
    { at: [gifts.get(d)?.at, pledges.get(d)?.at].filter(Boolean).sort()[0], giftId: gifts.get(d)?.id || null }]));
}

// The contact steps the meeting answers: the ones that were open before the money. FIX-285: a gift's thank-you isn't one of
// them; its step gives way and its task goes on (server/thanks/contactStep.js).
async function answerSteps(orgId, donorId, date, intId, money, gifts = false) {
  const spared = (await journeysSince(orgId, donorId, money)).map(s => s.threadId);
  await THANKS.contact(orgId, donorId, intId, { date, before: money ? money.at : null, spared, gift: money ? money.giftId : null, gifts });
}

// What the money opened by itself gives way to the step she typed.
async function makeWay(orgId, donorId, money) {
  const journey = await journeysSince(orgId, donorId, money);
  const gone = await query(
    `UPDATE threads SET closed_at=NOW(), close_kind='dismissed', close_reason='next_step_typed'
      WHERE org_id=? AND donor_id=? AND closed_at IS NULL AND (opening_gift_id = ? OR id = ANY(?::text[])) RETURNING id`, [orgId, donorId, money.giftId, journey.map(s => s.threadId)]);
  for (const { id } of gone) {
    for (const s of journey) if (s.threadId === id) await OUTBOX.dep("journeyStepWaits")(orgId, s.stepId);
    await run(`UPDATE tasks SET voided_at=NOW(), voided_reason='next_step_typed', updated_at=NOW() WHERE org_id=? AND thread_id=? AND voided_at IS NULL`, [orgId, id]);
  }
}

// The next step she typed becomes the open one. Somebody's own open step stays, as it always has.
async function openTyped(orgId, donorId, step, money) {
  for (let tries = 0; tries < 3; tries++) {   // the money's step can open between the two statements: then go round again
    if (money) await makeWay(orgId, donorId, money);
    const put = await query(
      `INSERT INTO threads (id,org_id,donor_id,next_step_type,next_step_label,due_date,opened_on,opening_interaction_id,owner_id,owner_name,created_by,created_by_name)
       VALUES (?,?,?,'follow_up',?,?,?,?,?,?,?,?) ON CONFLICT (org_id, donor_id) WHERE closed_at IS NULL DO NOTHING RETURNING id`,
      [newId("th"), orgId, donorId, step.label, step.due, step.today, step.interactionId, step.who.id, step.userName, step.who.id, step.who.name]);
    if (put.length && money?.giftId) await THANKS.keep(orgId, donorId, money.giftId);   // FIX-285: hers has the place, so the gift's thank-you is its task
    if (put.length || !money) return;
  }
}

// m: { event, note, nextStep, nextStepDate, card, attendees, date, today, who, userName }. Answers the note's id, or null
// when the meeting already had one.
async function saveMeetingNote(orgId, m) {
  const c = m.event;
  const people = [...new Set(c.person_ids || [])];
  const given = [...(await moneyFrom(orgId, c.id, people)).keys()].sort();
  const again = [], onward = [];
  const firstId = newId("int");
  const saved = await withAmbientTransaction(() => inTurn(orgId, given, async () => {
    await R.holdPeople(orgId, people);
    for (const id of [...people].sort()) await withPersonLock("thank-you", orgId, id, async () => {});   // FIX-285: each is held to the commit, in one order, so two notes about one couple take turns
    const mine = await query(
      `UPDATE calendar_events SET note=?, next_step=?, logged_at=NOW(), logged_by=?, interaction_id=?, updated_at=NOW()
        WHERE id=? AND org_id=? AND logged_at IS NULL RETURNING id`, [m.note || null, m.nextStep, m.who.id, firstId, c.id, orgId]);
    if (!mine.length) return false;
    const brought = await moneyFrom(orgId, c.id, people);
    for (const [i, donorId] of people.entries()) {
      const intId = i === 0 ? firstId : newId("int");
      await R.writeLine(orgId, donorId, { id: intId, text: [c.title, m.note].filter(Boolean).join("\n\n"), date: m.date, who: m.who, userName: m.userName,
        meta: { calendar_event_id: c.id, provider: c.provider, location: c.location || null,
                minutes: Math.round((new Date(c.ends_at) - new Date(c.starts_at)) / 60000), next_step: m.nextStep,
                attendees: m.attendees, staff: m.userName, ...m.card } });
      await answerSteps(orgId, donorId, m.date, intId, brought.get(donorId));
    }
    // FIX-33 Part 3: the prep and after tasks are done and the meeting step is answered.
    await require("../donors/meetingEffects").meetingLogged(c.id, firstId);
    for (const donorId of people) {
      const money = brought.get(donorId);
      // A next step with a date becomes the person's open step.
      // FIX-285: a thank-you whose step the booked meeting had taken over is back in the place now, and gives way to hers too.
      if (m.nextStep && m.nextStepDate) await answerSteps(orgId, donorId, m.date, firstId, money, true);
      if (m.nextStep && m.nextStepDate) await openTyped(orgId, donorId, { label: m.nextStep, due: m.nextStepDate, today: m.today, interactionId: firstId, who: m.who, userName: m.userName }, money);
      else if (money?.giftId) { const id = await R.tellAgain(orgId, donorId, money.giftId, m.who); if (id) again.push(id); }
      else if (money) onward.push(donorId);
    }
    return true;
  }));
  if (!saved) return null;
  for (const id of again) OUTBOX.relaySoon(id);
  // A pledge's journey that found an older step in its way takes its turn now. Saved already: the hourly check is behind it.
  for (const donorId of onward) await OUTBOX.dep("advanceCultivationPlan")(orgId, donorId, { actorId: "system:journey", actorName: "Steward (journey)" })
    .catch(e => console.error("[meeting-note] journey:", e.message));
  return firstId;
}

// The same person sending the same words again: the note is in and only its answer was lost. Anything else is a second note.
async function sameNote(event, who, m) {
  if (event.logged_by !== who.id || (event.note || "") !== m.note || (event.next_step || null) !== m.nextStep || !event.interaction_id) return false;
  const had = await R.metaOf(event.org_id, event.interaction_id);
  return !!had && Object.entries(m.card).every(([k, v]) => String(had[k] ?? "") === String(v ?? ""));
}

module.exports = { saveMeetingNote, sameNote };
