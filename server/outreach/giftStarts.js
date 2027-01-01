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
//
// `db` is { query, run } of server/db. Those follow a transaction opened with withAmbientTransaction, so a caller inside one gets
// all of this in it. A transaction on a client of the caller's own is not seen here.
// Journeys staff started by hand, or that a group, a date or an event started, name no gift and are never found.
"use strict";
const { inOneStep } = require("../db/query");
const { withPersonLock } = require("../shared/personLock");
const { MAY_HAVE_GONE } = require("./sequencePlaces");
const GIFTS = require("../core/giftStarts"), { namesOf } = require("../core/orgRow");
const J = name => require("../core/takeBack").part(name);   // the journeys' own rows (server/majorGifts/takeBack.js)

let takeOutPlans = null, advance = null, sender = null;
const wire = d => { ({ takeOutPlans, advance, sender } = d); };   // server/outreach/journeys.js, at boot

const KEEP = "Stopped, because the gift that started it was taken back. Steps already done stay done.";
const WENT = "(s.status IN ('sent','claimed') OR (s.status = 'failed' AND COALESCE(s.error, '') LIKE 'unsure:%'))";   // autoSend.js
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
    WHERE org_id = ? AND plan_id = ANY(?::text[]) AND (status = 'scheduled' OR (status = 'failed' AND COALESCE(error, '') NOT LIKE 'unsure:%'))`, [orgId, ids]);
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

GIFTS.register({ find, takeOut });
module.exports = { wire, find, takeOut };
