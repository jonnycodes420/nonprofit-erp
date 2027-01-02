// server/outreach/sequencePlaces.js · FIX-167. WHERE EACH PERSON STANDS IN A SEQUENCE MADE IN THE BUILDER.
//
// Two jobs send sequences: processTrackedSequences the builder's, processSequences the Earlier ones. Until FIX-167 the older job
// sent the builder's too, and counted through every track's emails together. So a place saved before then can mean another track's
// email. settlePlaces works each of those out once, before the builder's job sends that person anything.
//
// It is here and not in server/db/changes/, because a change there may never write to saved rows.
"use strict";
const { query, run, queryTx, runTx, withTransaction } = require("../../db");
const PERSON = require("../core/enrolledPerson");
const { noAnswer } = require("./onePerAddress");
const { orgOpenSql } = require("../core/orgOpen");   // FIX-190
const { giftCountAt } = require("../../shared/numbers/giftCount");

const NO_TRACK = "The emails in this sequence have no track. Open it, check each email's track and save.";
const CUT_OFF = "unsure: Steward stopped while this was being sent, so it may have arrived.";
// A failed row whose email may have arrived all the same: the mail company was asked and never answered (onePerAddress.js).
const MAY_HAVE_GONE = "(status = 'failed' AND COALESCE(error, '') ~ '^(unsure: |Unable to fetch data|Internal server error)')";
const NEEDS = "e.status = 'active' AND jsonb_typeof(s.tracks) = 'array' AND (e.place_known IS FALSE OR e.track_key IS NULL)";
const WAITED = "COALESCE(e.place_seen_at < NOW() - INTERVAL '1 hour', false)";

// The older job's timeline lines ("Sequence: Welcome: Step 2: Subject") against this sequence's emails. → { subject: [when, …] },
// earliest first, or null when a line written since they joined matches no email here, because a subject was changed: then nobody can
// tell what went. An older line that matches nothing is from a sequence deleted since. One that matches counts, whatever its date.
function whatWent(lines, name, otherNames, subjects, joined) {
  const went = new Map(), head = n => `Sequence: ${n}: Step `;
  for (const l of lines) {
    const mine = l.note.startsWith(head(name));
    if (!mine && otherNames.some(n => l.note.startsWith(head(n)))) continue;   // another sequence's own line
    // Under a name no sequence has now, it may be this one before it was renamed.
    const at = subjects.filter(x => (mine ? l.note.slice(head(name).length).replace(/^\d+: /, "") === x : l.note.endsWith(": " + x)));
    if (!at.length && l.created_at < joined) continue;
    if (!at.length) return null;
    for (const x of new Set(at)) went.set(x, [...(went.get(x) || []), l.created_at]);
  }
  return went;
}

// WHEN AN EMAIL IS DUE: its day counted from the day they joined, and never sooner after the one before it than the days she set
// between the two. So somebody set back, or refused for a week, isn't sent the whole series in one morning. Four hours are taken off
// the gap, so an email that went at 10:50 doesn't make the next one miss that morning.
const { dueAfter } = require("../core/nextDue");

async function settleOne(id, chooseTrack) {
  await withTransaction(async client => {
    const q = (s, a) => queryTx(client, s, a), w = (s, a) => runTx(client, s, a);
    const [e] = await q(`SELECT e.*, s.tracks, s.name AS seq_name FROM sequence_enrollments e JOIN sequences s ON s.id = e.sequence_id
       WHERE e.id = ? AND ${NEEDS} AND ${WAITED} FOR UPDATE OF e SKIP LOCKED`, [id]);
    if (!e) return;   // another worker has them, or has done them
    const giving = await PERSON.givingOf(q, e.org_id, e.donor_id);
    const key = giving && (e.track_key || (chooseTrack(e.tracks, giving) || {}).key);
    if (!key) return;
    const own = await q(`SELECT step_order, subject, delay_days FROM sequence_steps WHERE sequence_id = ? AND track_key = ? ORDER BY step_order`, [e.sequence_id, key]);
    const noTrack = own.length ? [] : await q(`SELECT 1 FROM sequence_steps WHERE sequence_id = ? AND track_key IS NULL LIMIT 1`, [e.sequence_id]);
    if (noTrack.length) {   // its emails lost their tracks: nobody can say which are theirs, so the place waits until she has put them back
      await w(`UPDATE sequence_enrollments SET track_key = ?, last_error = ?, last_failed_at = NOW() WHERE id = ? AND last_error IS DISTINCT FROM ?`, [key, NO_TRACK, e.id, NO_TRACK]);
      return;
    }
    let at = e.current_step || 0;   // with one track, the older job counted the same emails: the place is right
    let due = null;                 // null: when it was due already
    if (own.length && e.tracks.length > 1) {
      const lines = (await PERSON.emailLines(q, e.org_id, e.donor_id, "Sequence: ")).filter(l => /: Step \d+: /.test(l.note));
      const others = (await q(`SELECT name FROM sequences WHERE org_id = ? AND id <> ? AND name <> ?`, [e.org_id, e.sequence_id, e.seq_name])).map(r => r.name);
      const all = (await q(`SELECT subject FROM sequence_steps WHERE sequence_id = ?`, [e.sequence_id])).map(r => r.subject || "");
      const went = whatWent(lines, e.seq_name, others, all, e.enrolled_at);
      if (!went) {   // on purpose: a missed email is better than a repeated one
        await w(`UPDATE sequence_enrollments SET track_key = ?, status = 'stopped', stop_reason = 'place_unknown', completed_at = NOW() WHERE id = ?`, [key, e.id]);
        return;
      }
      const done = new Map((await q(`SELECT step_order, COALESCE(sent_at, claimed_at) AS at FROM sequence_sends WHERE sequence_id = ? AND donor_id = ? AND (status <> 'failed' OR ${MAY_HAVE_GONE})`, [e.sequence_id, e.donor_id])).map(r => [r.step_order, r.at]));
      // With the organization's email off a step became a draft she sends herself (sendsOff.js), so it isn't sent as well.
      for (const n of await PERSON.draftedSteps(q, e.org_id, e.id)) if (!done.has(n)) done.set(n, null);
      // One line is one email: two emails with the same subject need two lines, and the earlier one is taken as sent first.
      for (const s of own) if (!done.has(s.step_order) && (went.get(s.subject || "") || []).length) {
        const when = went.get(s.subject || "").shift();
        done.set(s.step_order, when);
        await w(`INSERT INTO sequence_sends (id, org_id, sequence_id, donor_id, step_order, status, subject, attempts, sent_at) VALUES (?,?,?,?,?,'sent',?,1,?)
                 ON CONFLICT (sequence_id, donor_id, step_order) DO UPDATE SET status = 'sent', error = NULL, sent_at = EXCLUDED.sent_at`,
          [`ss_fix167_${e.id}_${s.step_order}`, e.org_id, e.sequence_id, e.donor_id, s.step_order, s.subject, when]);
      }
      at = own.findIndex(s => !done.has(s.step_order));
      if (at < 0) at = own.length;
      else due = dueAfter(e.enrolled_at, own[at], own[at - 1], at ? done.get(own[at - 1].step_order) : null);
    }
    await w(`UPDATE sequence_enrollments SET track_key = ?, current_step = ?, place_known = true, last_error = NULLIF(last_error, ?),
             next_send_at = COALESCE(?::timestamptz, next_send_at), gift_count_at_enroll = COALESCE(gift_count_at_enroll, ?::int) WHERE id = ?`,
      [key, at, NO_TRACK, due, await giftCountAt(q, e.org_id, e.donor_id, e.enrolled_at), e.id]);
  });
}

// Everybody whose place isn't known yet, on or off, before the builder's job reads who is due. TWO STEPS, AN HOUR APART. During a
// deploy the older worker still runs for a few minutes, and moves people on from the list it already read, with no condition. So the
// first time somebody is seen, all that happens is that nothing of theirs is due for an hour. Their place is worked out after it.
async function settlePlaces({ orgId = null } = {}) {
  const scope = orgId ? " AND s.org_id = ?" : "", args = orgId ? [orgId] : [];
  await run(`UPDATE sequence_steps st SET track_key = s.tracks->0->>'key' FROM sequences s
              WHERE s.id = st.sequence_id AND st.track_key IS NULL AND jsonb_typeof(s.tracks) = 'array' AND jsonb_array_length(s.tracks) = 1${scope}`, args);
  await run(`UPDATE sequence_enrollments e SET place_seen_at = COALESCE(e.place_seen_at, NOW()),
                    next_send_at = GREATEST(e.next_send_at, COALESCE(e.place_seen_at, NOW()) + INTERVAL '1 hour') FROM sequences s
              WHERE s.id = e.sequence_id AND ${NEEDS} AND NOT ${WAITED}${scope}`, args);
  const people = await query(`SELECT e.id FROM sequence_enrollments e JOIN sequences s ON s.id = e.sequence_id WHERE ${NEEDS} AND ${WAITED}${scope}`, args);
  if (!people.length) return;
  const { chooseTrack } = await import("../../shared/sequenceShape.js");
  for (const p of people) {
    try { await settleOne(p.id, chooseTrack); } catch (err) { console.error("[seq] place", p.id, err.message); }   // still unknown, so still sent nothing
  }
}

// The emails of this person's own track. Null when the sequence's emails have no track: nothing goes and nobody loses their place.
async function stepsOf(enr) {
  const steps = await query(`SELECT * FROM sequence_steps WHERE sequence_id = ? AND track_key = ? ORDER BY step_order ASC`, [enr.sequence_id, enr.track_key]);
  if (steps.length || !(await query(`SELECT 1 FROM sequence_steps WHERE sequence_id = ? AND track_key IS NULL LIMIT 1`, [enr.sequence_id])).length) return steps;
  console.error(`[seq] ${enr.sequence_id}: its emails have no track; enrollment ${enr.id} waits`);
  await tomorrow(enr, NO_TRACK);
  return null;
}

// It didn't go: the reason is kept, and the same email is tried a day later.
const tomorrow = (enr, why) => run(`UPDATE sequence_enrollments SET last_error = ?, last_failed_at = NOW(), next_send_at = NOW() + INTERVAL '1 day'
   WHERE id = ? AND status = 'active' AND current_step = ?`, [String(why || "unknown").slice(0, 300), enr.id, enr.current_step]);

// FIX-190: an Earlier sequence's email that may have gone. The place has moved on; this keeps why.
const mayHaveGone = (enr, why) => run("UPDATE sequence_enrollments SET last_error = ?, last_failed_at = NOW() WHERE id = ?", [("unsure: " + why).slice(0, 300), enr.id]);
const noError = enr => run("UPDATE sequence_enrollments SET last_error = NULL, last_failed_at = NULL WHERE id = ?", [enr.id]);

// An Earlier sequence keeps no row for each send, so the person's place is what is taken: a second worker with the same list leaves
// it, and a run that dies is tried again in a day.
const takePlace = async enr => (await run(`UPDATE sequence_enrollments SET next_send_at = NOW() + INTERVAL '1 day',
     late_until = CASE WHEN next_send_at <= late_until THEN NOW() + INTERVAL '1 day' ELSE late_until END   -- FIX-272: one that is late stays so until it is a draft
   WHERE id = ? AND status = 'active' AND current_step = ? AND next_send_at <= NOW() AND ${orgOpenSql("sequence_enrollments.org_id")}`, [enr.id, enr.current_step])).changes > 0;

// THE CLAIM, before the mail company is asked. One worker gets the row; a refused email's own row is taken again. Only while the
// person is still on that email and it is still due, so a worker with an older list can't take one that was just refused.
async function takeEmail(id, orgId, enr, step) {
  const key = [enr.sequence_id, enr.donor_id, step.step_order];
  const [mine] = await query(
    `INSERT INTO sequence_sends (id, org_id, sequence_id, donor_id, step_order, status, subject, attempts)
     SELECT ?::text, ?::text, ?::text, ?::text, ?::int, 'claimed', ?::text, 1
      WHERE EXISTS (SELECT 1 FROM sequence_enrollments WHERE id = ? AND status = 'active' AND current_step = ? AND next_send_at <= NOW() AND ${orgOpenSql("sequence_enrollments.org_id")} FOR KEY SHARE)
     ON CONFLICT (sequence_id, donor_id, step_order) DO UPDATE
       SET status = 'claimed', attempts = sequence_sends.attempts + 1, claimed_at = NOW(), subject = EXCLUDED.subject
       WHERE sequence_sends.status = 'failed' AND NOT ${MAY_HAVE_GONE.replace(/\b(status|error)\b/g, "sequence_sends.$1")}
     RETURNING id`, [id, orgId, ...key, step.subject, enr.id, enr.current_step]);
  if (mine) return { id: mine.id };
  // Somebody has it. It is over once it went or may have gone (twice is worse than not at all). Until then another worker is sending
  // it now, and the place is that worker's to move.
  const [held] = await query(`SELECT (status = 'sent' OR ${MAY_HAVE_GONE}) AS over
     FROM sequence_sends WHERE sequence_id = ? AND donor_id = ? AND step_order = ?`, key);
  return { id: null, over: !!(held && held.over) };
}

// A worker that was stopped in the middle of a send leaves its claim with no word. After an hour it is saved as not known to have
// arrived, so it isn't sent again and Home counts it with the emails that didn't go.
const cutOff = ({ orgId = null } = {}) => run(`UPDATE sequence_sends SET status = 'failed', error = ?
   WHERE status = 'claimed' AND claimed_at < NOW() - INTERVAL '1 hour'${orgId ? " AND org_id = ?" : ""}`, orgId ? [CUT_OFF, orgId] : [CUT_OFF]);

// The send gate held this email the last time (Going out, Held) and somebody has let that copy go since. Then it went.
async function letGoByHand(enr, orgId, subject) {
  if (!enr.last_error || !enr.last_failed_at) return false;
  const [r] = await query(`SELECT 1 AS yes FROM mail_blocked WHERE org_id = ? AND donor_id = ? AND kind = 'sequence' AND subject = ? AND sent_at >= ? LIMIT 1`,
    [orgId, enr.donor_id, String(subject || "").slice(0, 300), enr.last_failed_at]);
  return !!r;
}

// FIX-272 · An email that came due while the gift that started the sequence was deleted (dueWhileAway.js) is a draft a person sends.
// isLate: this email of a builder's sequence. nowLate: the one an older sequence is at, until it moves on (helpers-5.js clears it).
const isLate = (enr, step) => !!enr.late_until && new Date(enr.enrolled_at).getTime() + (parseInt(step.delay_days, 10) || 0) * 86400000 <= new Date(enr.late_until).getTime();
const nowLate = enr => !!enr.late_until && new Date(enr.next_send_at) <= new Date(enr.late_until);

// All of a person's late ones at once. One the sequence would not write to them at all is left to the sender, which says why and never
// sends a late one itself. `stopFor`, `draft` and `advance` are the sequence job's own (server/boot/helpers-6.js).
async function lateDrafts(orgId, list, { stopFor, draft, advance }) {
  const rest = list.filter(e => !e.late_until);
  let n = 0;
  for (const enr of list.filter(e => e.late_until)) {
    try {
      for (let e = enr; e; [e] = await query("SELECT se.*, s.name AS seq_name, s.trigger AS seq_trigger FROM sequence_enrollments se JOIN sequences s ON s.id = se.sequence_id WHERE se.id = ? AND se.org_id = ? AND se.status = 'active'", [enr.id, orgId])) {
        const steps = await stepsOf(e), step = steps && steps[e.current_step];
        if (!step || !isLate(e, step)) { if (e === enr) rest.push(e); break; }
        const donor = await PERSON.onFile(query, orgId, e.donor_id);
        if (await stopFor(e, donor, step)) { if (e === enr) rest.push(e); break; }
        const went = await query(`SELECT 1 FROM sequence_sends WHERE sequence_id = ? AND donor_id = ? AND step_order = ? AND (status IN ('sent','claimed') OR ${MAY_HAVE_GONE})`, [e.sequence_id, e.donor_id, step.step_order]);
        if (!went.length && await draft(orgId, e, step, donor, { away: true })) n++;
        await advance(e, steps);
      }
    } catch (err) { console.error("[seq] due while its gift was away", enr.id, err.message); }   // still late, so the next run does it
  }
  return { rest, n };
}


module.exports = { isLate, nowLate, lateDrafts, MAY_HAVE_GONE, mayHaveGone, settlePlaces, cutOff, dueAfter, stepsOf, tomorrow, noError, takePlace, takeEmail, letGoByHand, noAnswer };
