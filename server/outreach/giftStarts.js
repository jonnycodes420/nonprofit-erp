// server/outreach/giftStarts.js · FIX-270. WHAT A GIFT STARTED IS TAKEN OUT WHEN THE GIFT GOES.
//
// A gift starts journeys (cultivation_plans.source_gift_id, or trigger_event 'gift:<id>') and email sequences
// (sequence_enrollments.source_gift_id). Undoing a bank deposit took the gift and left both running, and the next morning they
// wrote to somebody about a gift that wasn't there. Asked through server/core/giftStarts.js. The other half of the rule is where
// each is written: a start for a gift that is gone is refused (server/shared/journeyStart.js, enrollInSequences).
//
//   find      reads only. `plans` and `enrollments`: the ones running. `resumes`: the older journeys that go on again when a
//             newer one is taken out. `emailed`: one row for each automatic email that already went, whatever has become of its
//             journey or sequence since. One being handed over at this second, or never answered for, counts as gone: nobody can
//             say it didn't go.
//   takeOut   a person at a time, each whole, so one cut off is finished by the next press. What somebody did stays, and so
//             does an email that went. Somebody nothing had been sent to is out as if the gift never came, so the same gift
//             recorded again starts them afresh; somebody who had an email is stopped and kept, so nobody is welcomed twice.
//   stop, putBack   FIX-272, below: the gift was here and went, and came back
//
// For find and takeOut `db` is { query, run } of server/db. Those follow a transaction opened with withAmbientTransaction, so a caller inside one gets
// all of this in it. A transaction on a client of the caller's own is not seen by them; stop and putBack use only the `db` they are given.
// Journeys staff started by hand, or that a group, a date or an event started, name no gift and are never found.
"use strict";
const { inOneStep } = require("../db/query");
const { apart } = require("../effects/writeEffects");
const { withPersonLock } = require("../shared/personLock");
const { MAY_HAVE_GONE } = require("./sequencePlaces");
const LATE = require("./dueWhileAway"), GIFTS = require("../core/giftStarts"), { namesOf } = require("../core/orgRow");
const J = name => require("../core/takeBack").part(name);   // the journeys' own rows (server/majorGifts/takeBack.js)

let takeOutPlans = null, advance = null, sender = null;
const wire = d => { ({ takeOutPlans, advance, sender } = d); };   // server/outreach/journeys.js, at boot

const KEEP = "Stopped, because the gift that started it was taken back. Steps already done stay done.";
const SENDS = require("./sendStates"), WENT = SENDS.WENT("s");
const SEQ_WENT = `(s.status IN ('sent','claimed') OR ${MAY_HAVE_GONE.replace(/\b(status|error)\b/g, "s.$1")})`;
// A sequence these gifts started. One from before the gift was kept counts only when it starts on a first gift, it began once the
// gift was in, and the person has no other gift.
const MINE = `(e.source_gift_id = ANY(?::text[]) OR (e.source_gift_id IS NULL AND e.track_key IS NOT NULL AND e.enrolled_by = 'system:sequence'
    AND EXISTS (SELECT 1 FROM sequences q WHERE q.id = e.sequence_id AND q.trigger = 'first_gift')
    AND ${GIFTS.FIRST_ONLY("e")}))`;
const enrolled = (db, orgId, giftIds, where = "") => db.query(`SELECT e.id, e.donor_id, e.sequence_id, e.status FROM sequence_enrollments e WHERE e.org_id = ? AND ${MINE} ${where}`,
  [orgId, giftIds, giftIds, giftIds]);

async function emailsOf(db, orgId, planIds, enrollmentIds) {
  if (!planIds.length && !enrollmentIds.length) return [];
  const rows = await db.query(`SELECT x.id, x.donor_id FROM (
        SELECT s.id, s.donor_id, COALESCE(s.sent_at, s.updated_at) AS at FROM journey_sends s WHERE s.org_id = ? AND s.plan_id = ANY(?::text[]) AND ${WENT}
        UNION ALL
        SELECT s.id, s.donor_id, COALESCE(s.sent_at, s.claimed_at) FROM sequence_sends s JOIN sequence_enrollments e ON e.sequence_id = s.sequence_id AND e.donor_id = s.donor_id
         WHERE s.org_id = ? AND e.id = ANY(?::text[]) AND ${SEQ_WENT}) x ORDER BY x.at, x.id`, [orgId, planIds, orgId, enrollmentIds]);
  const names = await namesOf(db.query, orgId, [...new Set(rows.map(r => r.donor_id))]);
  return rows.map(r => ({ id: r.id, donorId: r.donor_id, name: names.get(r.donor_id) || "somebody" }));
}

async function find(db, orgId, giftIds) {
  if (!giftIds.length) return { plans: [], enrollments: [], resumes: [], emailed: [] };
  const plans = await J("giftPlans")(db.query, orgId, giftIds), all = await enrolled(db, orgId, giftIds);
  const running = plans.filter(p => p.status === "active");
  return {
    plans: running.map(p => ({ id: p.id, donorId: p.donor_id })),
    enrollments: all.filter(e => e.status === "active").map(e => ({ id: e.id, donorId: e.donor_id })),
    resumes: await J("goesOnAgain")(db.query, orgId, running, new Set(plans.map(p => p.id)), J("batchUndone")),
    emailed: await emailsOf(db, orgId, plans.map(p => p.id), all.map(e => e.id)),
  };
}

// One person's journeys, in their turn. The person's row is held next, as a merge holds it, so the two can't each hold what the
// other waits for.
async function onePerson(db, orgId, donorId, giftIds, who) {
  await GIFTS.hold(db.query, orgId, [donorId]);
  const theirs = (await J("giftPlans")(db.query, orgId, giftIds)).filter(p => p.donor_id === donorId && (p.status === "active" || p.replaced));
  const ids = theirs.map(p => p.id), running = theirs.filter(p => p.status === "active");
  if (!running.length) return [];
  // First, so that from here an email either waits no longer or was already on its way.
  await db.run(`UPDATE journey_sends SET status = 'skipped', reason = 'gift_gone', updated_at = NOW()
    WHERE org_id = ? AND plan_id = ANY(?::text[]) AND ${SENDS.WAITS()}`, [orgId, ids]);
  const onTheWay = await db.query(`SELECT s.step_id FROM journey_sends s WHERE s.org_id = ? AND s.plan_id = ANY(?::text[]) AND ${WENT}`, [orgId, ids]);
  const steps = onTheWay.length ? await J("stepWent")(db.query, orgId, onTheWay.map(r => r.step_id), sender) : [];
  if (steps.length) await db.run("UPDATE threads SET closed_at=NOW(), close_kind='dismissed', close_reason='handled_outside' WHERE org_id=? AND id = ANY(?::text[]) AND closed_at IS NULL", [orgId, steps]);
  await takeOutPlans(orgId, theirs, { keepDone: KEEP });
  await advance(orgId, donorId, { actorId: who.id, actorName: who.name });
  return running.map(p => ({ id: p.id, donorId }));
}

async function journeysOut(db, orgId, giftIds, who, between) {
  const out = [];
  // Again for somebody who was merged into another person since they were read: their journeys are that person's now.
  for (let round = 0; round < 3; round++) {
    const people = [...new Set((await J("giftPlans")(db.query, orgId, giftIds)).filter(p => p.status === "active").map(p => p.donor_id))].sort();
    if (!people.length) break;
    for (const d of people) {
      if (between) await between();
      out.push(...await inOneStep(() => withPersonLock("journey", orgId, d, () => onePerson(db, orgId, d, giftIds, who))));
    }
  }
  return out;
}

// Held, then asked whether an email went: takeEmail (sequencePlaces.js) holds the same row while it takes one.
async function sequencesOut(db, orgId, giftIds) {
  return inOneStep(async () => {
    const rows = await enrolled(db, orgId, giftIds, "AND e.status = 'active' ORDER BY e.id FOR UPDATE OF e"), ids = rows.map(e => e.id);
    if (!ids.length) return [];
    await J("draftsOff")(db.run, orgId, ids);
    const byHand = await J("draftsSent")(db.query, orgId, ids);
    await db.run(`UPDATE sequence_enrollments e SET status = 'stopped', stop_reason = 'gift_gone', completed_at = NOW() WHERE e.org_id = ? AND e.id = ANY(?::text[])
        AND (EXISTS (SELECT 1 FROM sequence_sends s WHERE s.org_id = e.org_id AND s.sequence_id = e.sequence_id AND s.donor_id = e.donor_id AND ${SEQ_WENT})
          OR e.id = ANY(?::text[]))`, [orgId, ids, byHand]);
    await db.run("DELETE FROM sequence_enrollments WHERE org_id = ? AND id = ANY(?::text[]) AND status = 'active'", [orgId, ids]);
    return rows.map(e => ({ id: e.id, donorId: e.donor_id }));
  });
}

// `between` runs before each person: a request that has run out of time stops there and the rest goes to the queue.
async function takeOut(db, orgId, giftIds, who = {}, { between = null } = {}) {
  const was = await find(db, orgId, giftIds);
  const plans = was.plans.length ? await journeysOut(db, orgId, giftIds, who, between) : [];
  const enrollments = was.enrollments.length ? await sequencesOut(db, orgId, giftIds) : [];
  const now = was.plans.length || was.enrollments.length ? await emailsOf(db, orgId, plans.map(p => p.id), enrollments.map(e => e.id)) : [];
  const emailed = [...new Map([...was.emailed, ...now].map(r => [r.id, r])).values()];
  return { plans, enrollments, resumes: was.resumes, emailed };
}

// ── THE GIFT WAS HERE, AND WENT ────────────────────────────────────────────
// FIX-272. stop(db, orgId, giftIds, who): called in the transaction that takes the gifts away, before their rows go. Every door calls
// it: a delete, a refund in full, Not a gift, a gift Stripe or QuickBooks took back. takeOut above is for undoing the act that brought
// the gift in. What stops is kept as it was stopped (a journey `abandoned`, a sequence `stopped` with the reason gift_gone), so
// putBack(db, orgId, kept) can let it go on. An older journey that one of these had replaced does not go on again: the gift was there.
//
// The number of statements doesn't grow with the gifts. Nobody's "journey" turn is taken: the sender, which holds it, may be waiting for
// this very gift. An email is kept from going by its own row: marked here it is never taken, and taken first it counts as sent.
//
//   stop      → { journeys: [name], sequences: [name], emailed, tasks, threads, openSteps, kept, byGift: Map gift → its part of kept }
//   kept      { plans, steps: [{ id, status }], threads, tasks, sends: [{ id, status, reason }], enrollments, drafts }, what an Undo needs
//   putBack   → { keptThreads, journeys, sequences, late, stays: [{ name, other }] }: only what still carries the reason goes on. What staff changed since stays.
//             `late`: the emails that came due while the gift was away, which wait as drafts (dueWhileAway.js). Called once the gift is back on its person.
const AWAY = "system:gift-gone";   // who put a waiting draft away
const NOTHING = () => ({ journeys: [], sequences: [], emailed: 0, tasks: 0, threads: [], openSteps: [], kept: null, byGift: new Map() });
const PARTS = ["plans", "steps", "threads", "tasks", "sends", "enrollments", "over", "drafts"];   // `over`: a place in a sequence whose last email was a draft nobody has sent
const ids = rows => rows.map(r => r.id);

async function stop(db, orgId, giftIds, who = {}, { sequences = true } = {}) {
  if (!giftIds.length) return NOTHING();
  const out = NOTHING(), all = {}, W = [who.id || "system:gift-gone", who.name || null];
  // `of(row)`: the gift the row is there for, so that one gift of a group can be put back by itself.
  const put = (part, rows, of, as = r => r.id) => { for (const r of rows) {
    const gift = of(r), k = out.byGift.get(gift) || {}; out.byGift.set(gift, k);
    (k[part] = k[part] || []).push(as(r)); (all[part] = all[part] || []).push(as(r));
  } };
  const plans = await J("holdStarted")(db.query, orgId, giftIds);
  const places = !sequences ? [] : await db.query(`SELECT e.id, e.donor_id, e.sequence_id, e.status, q.name,
        COALESCE(e.source_gift_id, ${GIFTS.FIRST_OF("e")}) AS gift_id
      FROM sequence_enrollments e JOIN sequences q ON q.id = e.sequence_id WHERE e.org_id = ? AND ${MINE} AND e.status IN ('active','completed') ORDER BY e.id FOR UPDATE OF e`, [giftIds, orgId, giftIds, giftIds, giftIds]);
  const enrolledNow = places.filter(e => e.status === "active"), placeOf = new Map(places.map(e => [e.id, e.gift_id]));
  const waiting = places.length ? await J("draftsAside")(db.query, orgId, { enrollments: ids(places), by: AWAY }) : [], ended = new Set(ids(places.filter(e => e.status !== "active")));
  put("drafts", waiting, d => placeOf.get(d.sequence_enrollment_id));
  put("over", waiting.filter(d => ended.has(d.sequence_enrollment_id)), d => placeOf.get(d.sequence_enrollment_id), d => d.sequence_enrollment_id);
  if (!plans.length && !enrolledNow.length && !waiting.length) return out;
  out.journeys = plans.map(p => p.template_name || "a journey");
  out.sequences = enrolledNow.map(e => e.name || "an email sequence");

  if (plans.length) {
    const planIds = ids(plans), giftOf = new Map(plans.map(p => [p.id, p.gift_id]));
    put("plans", plans, p => p.gift_id);
    // First, so that from here an email either waits no longer or was already on its way.
    put("sends", await db.query(`WITH w AS (SELECT s.id, s.plan_id, s.status, s.reason FROM journey_sends s WHERE s.org_id = ? AND s.plan_id = ANY(?::text[]) AND ${SENDS.WAITS("s")} ORDER BY s.id FOR UPDATE)
      UPDATE journey_sends s SET status = 'skipped', reason = 'gift_gone', updated_at = NOW() FROM w WHERE s.id = w.id RETURNING s.id, w.plan_id, w.status, w.reason`, [orgId, planIds]),
    s => giftOf.get(s.plan_id), s => ({ id: s.id, status: s.status, reason: s.reason }));
    const went = await db.query(`SELECT s.step_id FROM journey_sends s WHERE s.org_id = ? AND s.plan_id = ANY(?::text[]) AND ${WENT}`, [orgId, planIds]);
    if (went.length) {
      const over = await J("stepWent")(db.query, orgId, went.map(r => r.step_id), sender);
      if (over.length) await db.run("UPDATE threads SET closed_at=NOW(), close_kind='dismissed', close_reason='handled_outside' WHERE org_id=? AND id = ANY(?::text[]) AND closed_at IS NULL", [orgId, over]);
    }
    const steps = await J("stepsLeft")(db.query, orgId, planIds);
    put("steps", steps, s => giftOf.get(s.plan_id), s => ({ id: s.id, status: s.status }));
    // NUMBERS-10 item 6: the open step's own words, for the timeline line that says it was cancelled.
    out.openSteps = steps.filter(s => s.status === "open").map(s => s.label);
    const stands = new Map(steps.filter(s => s.status === "open" && s.thread_id).map(s => [s.thread_id, giftOf.get(s.plan_id)]));
    out.threads = [...stands.keys()];
    if (out.threads.length) {
      // The step before its task, as "Done" on a step takes them (the threads trigger writes the task after): two orders would stand still.
      const open = await db.query("SELECT id, closed_at FROM threads WHERE org_id = ? AND id = ANY(?::text[]) ORDER BY id FOR UPDATE", [orgId, out.threads]);
      put("threads", open.filter(t => !t.closed_at), t => stands.get(t.id));
      // Void first: closing a thread marks its task done (the thread's trigger), and a voided task is
      // never "Done" on the timeline (the walk caught it reading done).
      const voided = await db.query(`UPDATE tasks SET voided_at = NOW(), voided_reason = 'gift_deleted', updated_at = NOW()
                                      WHERE org_id = ? AND thread_id = ANY(?::text[]) AND voided_at IS NULL AND COALESCE(done, 0) = 0 RETURNING id, thread_id`, [orgId, out.threads]);
      put("tasks", voided, t => stands.get(t.thread_id));
      out.tasks = voided.length;
      await db.run(`UPDATE threads SET closed_at = NOW(), close_kind = 'dismissed', close_reason = 'gift_deleted'
                     WHERE org_id = ? AND id = ANY(?::text[]) AND closed_at IS NULL`, [orgId, out.threads]);
    }
    if (steps.length) {
      await J("skipSteps")(db.run, orgId, ids(steps), W, GIFTS.SKIPPED);
      const planOf = new Map(steps.map(s => [`journey-step:${s.id}`, s.plan_id]));
      put("drafts", await J("draftsAside")(db.query, orgId, { keys: [...planOf.keys()], by: AWAY }), d => giftOf.get(planOf.get(d.milestone_key)));
    }
    await J("endForGift")(db.run, orgId, planIds);
  }
  if (enrolledNow.length) {
    put("enrollments", enrolledNow, e => e.gift_id);
    await db.run("UPDATE sequence_enrollments SET status = 'stopped', stop_reason = 'gift_gone', completed_at = NOW() WHERE org_id = ? AND id = ANY(?::text[])", [orgId, ids(enrolledNow)]);
  }
  // Every email they started, of a journey or a sequence that is over already too.
  out.emailed = (await emailsOf(db, orgId, ids(await J("giftPlans")(db.query, orgId, giftIds)).concat(ids(plans)), sequences ? ids(await enrolled(db, orgId, giftIds)) : [])).length;
  out.kept = all;
  return out;
}

// A merge keeps one of two copies of a gift: what the copy started in an email sequence is the other's now (and goes back with the merge's Undo).
async function nowFor(db, orgId, from, to, snap) {
  if (!to) return;
  const rows = await db.query("UPDATE sequence_enrollments SET source_gift_id = ? WHERE org_id = ? AND source_gift_id = ? RETURNING id", [to, orgId, from]);
  if (rows.length && snap) snap.nowFor = { ids: ids(rows), from, to };
}

// SQL, for the statement that writes a start: a journey / sequence place stopped because its gift went, and nothing came of it. No
// email went (sent by hand from its draft counts) and nobody did a step. The same gift typed again starts afresh, so this one goes.
const PLAN_WENT = `EXISTS (SELECT 1 FROM journey_sends s WHERE s.org_id = p.org_id AND s.plan_id = p.id AND ${WENT})`;
const emptyPlan = () => J("emptyPlan")(PLAN_WENT), clearPlan = () => J("clearPlan")(PLAN_WENT);
const clearPlace = () => `DELETE FROM sequence_enrollments e WHERE e.org_id = ?::text AND e.sequence_id = ?::text AND e.donor_id = ?::text AND ?::text IS NOT NULL AND ${GIFTS.GIFT_HERE}
    AND e.status = 'stopped' AND e.stop_reason = 'gift_gone'
    AND NOT EXISTS (SELECT 1 FROM sequence_sends s WHERE s.org_id = e.org_id AND s.sequence_id = e.sequence_id AND s.donor_id = e.donor_id AND ${SEQ_WENT})
    AND NOT (${J("draftSent")("e")}) RETURNING e.id`;

async function putBack(db, orgId, kept) {
  const k = { ...Object.fromEntries(PARTS.map(p => [p, []])), ...(kept || {}) }, out = { keptThreads: 0, journeys: 0, sequences: 0, late: 0, stays: [] };
  if (k.nowFor) await db.run("UPDATE sequence_enrollments SET source_gift_id = ? WHERE org_id = ? AND id = ANY(?::text[]) AND source_gift_id = ?", [k.nowFor.from, orgId, k.nowFor.ids, k.nowFor.to]);
  await toGiver(db, orgId, k);
  if (k.plans.length || k.enrollments.length) await LATE.mark(db, orgId, k.plans, k.enrollments);
  // A journey they were put in again since goes on instead of this one.
  const back = await J("goOnForGift")(db.query, orgId, k.plans);
  out.journeys = back.length;
  if (back.length < k.plans.length) out.stays = await J("inAnother")(db.query, orgId, k.plans);
  // The steps of a journey that stays stopped stay as they are, and so do their threads and tasks.
  const steps = await J("stepsSkipped")(db.query, orgId, ids(k.steps), ids(back), GIFTS.SKIPPED);
  const stays = new Set(steps.filter(s => !s.goes).map(s => s.thread_id).filter(Boolean)), threads = k.threads.filter(t => !stays.has(t));
  const shut = await threadsAgain(db, orgId, threads);
  out.keptThreads = shut.length;
  if (k.tasks.length) await db.run(`UPDATE tasks SET voided_at = NULL, voided_reason = NULL, updated_at = NOW()
      WHERE org_id = ? AND id = ANY(?::text[]) AND voided_reason = 'gift_deleted' AND (thread_id IS NULL OR thread_id <> ALL(?::text[]))`, [orgId, k.tasks, [...stays, ...shut]]);
  // A step whose place is taken by a newer one waits for it, as a journey's next step does.
  const was = new Map(k.steps.map(s => [s.id, s.status])), waits = s => was.get(s.id) === "open" && shut.includes(s.thread_id), goes = steps.filter(s => s.goes);
  if (goes.length) await J("stepsAgain")(db.run, orgId, goes.map(s => ({ id: s.id, status: waits(s) ? "pending" : was.get(s.id), waits: waits(s) })));
  if (k.sends.length && back.length) await db.run(`UPDATE journey_sends s SET status = x.status, reason = x.reason, updated_at = NOW() FROM jsonb_to_recordset(?::jsonb) AS x(id text, status text, reason text)
      WHERE s.org_id = ? AND s.id = x.id AND s.status = 'skipped' AND s.reason = 'gift_gone' AND s.plan_id = ANY(?::text[])`, [JSON.stringify(k.sends), orgId, ids(back)]);
  // The email of a step that waits: it is made again when the step opens, and a row that says skipped would stop that.
  const waiting = ids(goes.filter(waits));
  if (waiting.length) await db.run("DELETE FROM journey_sends WHERE org_id = ? AND step_id = ANY(?::text[]) AND status IN ('scheduled','failed') AND sent_at IS NULL AND attempts = 0", [orgId, waiting]);
  const places = k.enrollments.length ? await db.query("UPDATE sequence_enrollments SET status = 'active', stop_reason = NULL, completed_at = NULL WHERE org_id = ? AND id = ANY(?::text[]) AND status = 'stopped' AND stop_reason = 'gift_gone' RETURNING id", [orgId, k.enrollments]) : [];
  out.sequences = places.length;
  if (k.drafts.length) await J("draftsAgain")(db.run, orgId, k.drafts, { by: AWAY, enrollments: [...ids(places), ...k.over], keys: goes.map(s => `journey-step:${s.id}`) });
  if (back.length || places.length) out.late = await LATE.count(db, orgId, ids(back), ids(places));
  return out;
}
// A merge was undone while the gift was away, so the gift came back on whoever gave it and what it had started is still on the person
// who was kept. It goes on for whoever gave it, or stays stopped: never for the other one. The rules are the merge's own Undo's
// (handlers/mergedThanks.js startedGoesBack). A draft written to the other person goes; the step is theirs to write again.
const OWN = { threads: GIFTS.GIVER_BACK("t", "t.opening_gift_id"), tasks: GIFTS.GIVER_BACK("t", "COALESCE(t.source_gift_id, t.thanks_gift_id)") };
// A refund puts the gift's own thank-you away itself (server/donors/refundThanks.js), so its Undo asks this before it brings that back.
async function thanksToGiver(db, orgId, giftId) {
  const moved = await db.query(`UPDATE threads t SET donor_id = ${OWN.threads} WHERE t.org_id = ? AND t.opening_gift_id = ? AND t.close_reason = 'gift_refunded' AND ${OWN.threads} IS NOT NULL RETURNING t.id, t.donor_id`, [orgId, giftId]);
  for (const t of moved) await db.run("UPDATE tasks SET donor_id = ?, updated_at = NOW() WHERE org_id = ? AND thread_id = ? AND voided_reason = 'gift_refunded'", [t.donor_id, orgId, t.id]);
  await db.run(`UPDATE tasks t SET donor_id = ${OWN.tasks}, updated_at = NOW() WHERE t.org_id = ? AND (t.source_gift_id = ? OR t.thanks_gift_id = ?) AND t.voided_reason = 'gift_refunded' AND ${OWN.tasks} IS NOT NULL`, [orgId, giftId, giftId]);
}
async function toGiver(db, orgId, k) {
  // The gift's own thank-you step and task too, but not one that was always for somebody else, as a notice to a family is.
  if (k.threads.length) await db.run(`UPDATE threads t SET donor_id = ${OWN.threads} WHERE t.org_id = ? AND t.id = ANY(?::text[]) AND t.close_reason = 'gift_deleted' AND ${OWN.threads} IS NOT NULL`, [orgId, k.threads]);
  if (k.tasks.length) await db.run(`UPDATE tasks t SET donor_id = ${OWN.tasks}, updated_at = NOW() WHERE t.org_id = ? AND t.id = ANY(?::text[]) AND t.voided_reason = 'gift_deleted' AND ${OWN.tasks} IS NOT NULL`, [orgId, k.tasks]);
  if (k.over.length) {   // written to the other person, and their sequence is over: nobody sends it
    const other = ids(await db.query(`SELECT e.id FROM sequence_enrollments e WHERE e.org_id = ? AND e.id = ANY(?::text[]) AND ${GIFTS.GIVER("e", "e.source_gift_id")} IS NOT NULL`, [orgId, k.over]));
    k.over = k.over.filter(id => !other.includes(id));
    await J("draftsGone")(db.run, orgId, k.drafts, { by: AWAY, enrollments: other });
  }
  const plans = k.plans.length ? await J("plansElsewhere")(db.query, orgId, k.plans) : [];
  const places = k.enrollments.length ? await db.query(`SELECT e.id, e."to", (e.current_step > 0 OR ${J("draftSent")("e")}
        OR EXISTS (SELECT 1 FROM sequence_sends s WHERE s.org_id = e.org_id AND s.sequence_id = e.sequence_id AND s.donor_id = e.donor_id AND ${SEQ_WENT})
        OR EXISTS (SELECT 1 FROM sequence_enrollments x WHERE x.sequence_id = e.sequence_id AND x.donor_id = e."to")) AS over
      FROM (SELECT w.*, ${GIFTS.GIVER("w", "w.source_gift_id")} AS "to" FROM sequence_enrollments w WHERE w.org_id = ? AND w.id = ANY(?::text[]) AND w.status = 'stopped' AND w.stop_reason = 'gift_gone' ORDER BY w.id FOR UPDATE OF w) e
     WHERE e."to" IS NOT NULL`, [orgId, k.enrollments]) : [];
  if (!plans.length && !places.length) return;
  const not = new Set([...plans.filter(p => p.on_it), ...places.filter(e => e.over)].map(x => x.id));
  k.plans = k.plans.filter(id => !not.has(id)); k.enrollments = k.enrollments.filter(id => !not.has(id));
  for (const to of new Set([...plans, ...places].map(x => x.to))) {
    const go = plans.filter(p => p.to === to && !p.on_it), threads = go.flatMap(p => p.threads).filter(t => k.threads.includes(t)), mine = places.filter(e => e.to === to && !e.over);
    if (go.length) {
      await J("plansMove")(db.run, orgId, ids(go), to);
      await db.run("UPDATE journey_sends SET donor_id = ?, updated_at = NOW() WHERE org_id = ? AND plan_id = ANY(?::text[]) AND status = 'skipped' AND reason = 'gift_gone'", [to, orgId, ids(go)]);
      await db.run("UPDATE threads SET donor_id = ? WHERE org_id = ? AND id = ANY(?::text[]) AND close_reason = 'gift_deleted'", [to, orgId, threads]);
      await db.run("UPDATE tasks SET donor_id = ?, updated_at = NOW() WHERE org_id = ? AND id = ANY(?::text[]) AND thread_id = ANY(?::text[]) AND voided_reason = 'gift_deleted'", [to, orgId, k.tasks, threads]);
    }
    if (mine.length) await db.run("UPDATE sequence_enrollments SET donor_id = ? WHERE org_id = ? AND id = ANY(?::text[])", [to, orgId, ids(mine)]);
  }
  if (k.drafts.length) await J("draftsGone")(db.run, orgId, k.drafts, { by: AWAY, enrollments: ids(places), keys: plans.flatMap(p => p.steps).map(s => `journey-step:${s}`) });
}
// A person has one open step at a time, and the database refuses a second (threads_one_open). So each goes back only where there is
// none, all of them in one statement; if one opens in that same moment, one by one, each on a savepoint, because the refusal ends the
// whole transaction otherwise (FIX-231: a gift with a newer step open could not be put back at all).
async function threadsAgain(db, orgId, threads) {
  const again = list => db.query(`UPDATE threads t SET closed_at = NULL, close_kind = NULL, close_reason = NULL
      WHERE t.org_id = ? AND t.close_reason = 'gift_deleted' AND t.id IN (SELECT DISTINCT ON (x.donor_id) x.id FROM threads x WHERE x.org_id = ? AND x.id = ANY(?::text[]) AND x.close_reason = 'gift_deleted'
        AND NOT EXISTS (SELECT 1 FROM threads o WHERE o.org_id = x.org_id AND o.donor_id = x.donor_id AND o.closed_at IS NULL) ORDER BY x.donor_id, x.created_at DESC, x.id) RETURNING t.id`, [orgId, orgId, list]);
  if (!threads.length) return [];
  const tried = async list => { try { return ids(await apart(db, () => again(list))); } catch (e) { if (e.code === "23505") return null; throw e; } };
  if (!await tried(threads)) for (const t of threads) await tried([t]);
  return ids(await db.query("SELECT id FROM threads WHERE org_id = ? AND id = ANY(?::text[]) AND close_reason = 'gift_deleted' AND closed_at IS NOT NULL", [orgId, threads]));
}

GIFTS.register({ find, takeOut, stop, putBack, thanksToGiver, emptyPlan, clearPlan, clearPlace });
module.exports = { wire, find, takeOut, stop, putBack, nowFor };
