// server/outreach/handlers/mergedThanks.js · FIX-63 item 4. ONE PERSON, ONE THANK-YOU, AFTER A MERGE.
//
// The fleet merged three copies of one person and each copy's draft waited on its own. Outreach's part of a merge
// (server/donors/mergeParts.js):
//   a copy of a gift goes   its thank-you step, task and journey go with it, as on a gift delete (giftThanks.js)
//   the two are one         the ready drafts become one, on the newest gift, naming every gift
//   its gifts go back        (FIX-249) the letters for them written since go too, and a step for one deleted since is closed
//                           (FIX-282) so do the open step, the task, the journey and the emails they started, and a letter that named
//                           gifts of both is two letters again. What was sent, skipped or done stays where it happened.
//   the merge is undone     each draft as it was, unless the one was sent meanwhile: that letter thanked for every gift on it
"use strict";
const { queryTx, runTx } = require("../../db/query");
const TB = require("../../../shared/numbers/thankBacklog"), { isThankThread } = require("../../thanks/thankPair");

async function copyGoing(client, { orgId, gift, who, snap }) {
  await runTx(client, "UPDATE threads SET closed_at = NOW(), close_kind = 'dismissed', close_reason = 'gift_deleted' WHERE org_id = ? AND opening_gift_id = ? AND closed_at IS NULL", [orgId, gift.id]);
  await runTx(client, "UPDATE tasks SET voided_at = NOW(), voided_reason = 'gift_deleted', updated_at = NOW() WHERE org_id = ? AND source_gift_id = ? AND voided_at IS NULL", [orgId, gift.id]);
  await require("../../donors/giftThanks").stopJourneysOfGift(client, orgId, gift.donor_id, gift.id, who, snap);
}

// The words of one letter for these gifts (TB.giftsToThank rows, newest first), all one person's.
async function letter(q, orgId, named) {
  const went = await require("../../shared/publicFacts").giftFunds(q, orgId, named.map(g => g.id));   // FIX-236
  const [f] = named, to = went.get(f.id), oneFund = named.every(g => g.fundId === f.fundId && (named.length < 2 || !went.get(g.id).split)), oneDay = named.every(g => g.day === f.day);
  const general = oneFund && !to.split && !!f.fundId && !to.name && f.fundId === await require("../../../shared/numbers/defaultFund").defaultFundId(q, orgId);
  const D = await import("../../../shared/draftNote.js");
  return D.thankYouDraft({ donorName: f.person.name, giftsCents: named.map(g => g.cents), giftCents: f.cents, given: named.length > 1 ? named.map(g => g.given) : f.given, fundName: oneFund ? to.name : null, generalFund: general,
    orgName: f.org.name, voice: D.voiceFrom(f.org.samples), person: f.person, date: oneDay ? f.day : null });
}

async function merged(client, { orgId, keptId, since }) {
  const q = (s, a) => queryTx(client, s, a);
  const open = (await q(`SELECT to_jsonb(t) AS row FROM thank_you_drafts t WHERE t.org_id = ? AND t.donor_id = ? AND t.sent_at IS NULL AND t.skipped_at IS NULL FOR UPDATE`, [orgId, keptId])).map(r => r.row);
  if (open.length < 2) return null;
  // newest gift first; a draft whose gift waits for no thanks, or is from before Steward, is left alone
  const gifts = await TB.giftsToThank(q, orgId, open.flatMap(t => [t.gift_id, ...(t.also_gift_ids || [])]), since);
  const at = new Map(gifts.map((g, i) => [g.id, i]));
  const before = open.filter(t => at.has(t.gift_id)).sort((a, b) => at.get(a.gift_id) - at.get(b.gift_id));
  if (before.length < 2) return null;
  const named = gifts.filter(g => before.some(t => t.gift_id === g.id || (t.also_gift_ids || []).includes(g.id)));
  const draft = await letter(q, orgId, named);
  const [keep, ...rest] = before;
  await runTx(client, "DELETE FROM thank_you_drafts WHERE org_id = ? AND id = ANY(?::text[])", [orgId, rest.map(t => t.id)]);
  await runTx(client, "UPDATE thank_you_drafts SET body = ?, voice = ?, also_gift_ids = ?::text[], opened_at = NULL WHERE id = ? AND org_id = ?",
    [draft.body, draft.voice, named.map(g => g.id).filter(id => id !== keep.gift_id), keep.id, orgId]);
  return { undo: before, words: `${before.length} thank-you drafts became one.` };
}

async function unmerged(client, { orgId, undo: [keep, ...rest] }) {
  const q = (s, a) => queryTx(client, s, a), ids = [keep, ...rest].map(t => t.id);
  const [now] = await q("SELECT gift_id, also_gift_ids FROM thank_you_drafts WHERE id = ? AND org_id = ? AND sent_at IS NULL AND skipped_at IS NULL FOR UPDATE", [keep.id, orgId]);
  if (!now) return;
  await runTx(client, "UPDATE thank_you_drafts SET body = ?, voice = ?, also_gift_ids = ?::text[], opened_at = ?::timestamptz WHERE id = ? AND org_id = ?",
    [keep.body, keep.voice, keep.also_gift_ids || [], keep.opened_at, keep.id, orgId]);
  const of = await TB.donorOfGifts(q, orgId, [keep, ...rest].map(t => t.gift_id));   // each goes back to the person its gift went back to
  for (const t of rest) if (of.has(t.gift_id)) {
    await runTx(client, "INSERT INTO thank_you_drafts SELECT * FROM jsonb_populate_record(NULL::thank_you_drafts, ?::jsonb) ON CONFLICT DO NOTHING", [JSON.stringify({ ...t, donor_id: of.get(t.gift_id) })]);
  }
  // FIX-282: a gift that joined the one letter since goes on with the letter of whoever gave it, or has its own.
  const had = new Set([keep, ...rest].flatMap(giftsOf)), since = giftsOf(now).filter(id => !had.has(id));
  if (!since.length) return;
  const open = await q("SELECT * FROM thank_you_drafts WHERE org_id = ? AND id = ANY(?::text[]) AND sent_at IS NULL AND skipped_at IS NULL ORDER BY created_at DESC", [orgId, ids]);
  for (const [who, theirs] of byOwner(since, await TB.donorOfGifts(q, orgId, since))) {
    const on = open.find(t => t.donor_id === who);
    await write(client, orgId, who, [...(on ? giftsOf(on) : []), ...theirs], on, keep);
  }
}
const giftsOf = t => [t.gift_id, ...(t.also_gift_ids || [])];
const byOwner = (ids, of) => { const m = new Map(); for (const id of ids) if (of.has(id)) m.set(of.get(id), [...(m.get(of.get(id)) || []), id]); return m; };
// One person's letter for these gifts: on the draft they have (`on`), or a new one beside `like`. A gift that waits for no thanks isn't in it.
async function write(client, orgId, donorId, ids, on, like) {
  const q = (s, a) => queryTx(client, s, a), named = await TB.giftsToThank(q, orgId, ids, await require("../../../routes/crm").reportHooks.thanksSince(orgId));
  if (!named.length) { if (on) await runTx(client, "DELETE FROM thank_you_drafts WHERE id = ? AND org_id = ?", [on.id, orgId]); return; }
  const d = await letter(q, orgId, named), gift = on && named.some(g => g.id === on.gift_id) ? on.gift_id : named[0].id, also = named.map(g => g.id).filter(id => id !== gift);
  if (on) await runTx(client, "UPDATE thank_you_drafts SET donor_id = ?, gift_id = ?, also_gift_ids = ?::text[], body = ?, voice = ?, opened_at = NULL, amount_note = NULL, amount_note_kind = NULL WHERE id = ? AND org_id = ?", [donorId, gift, also, d.body, d.voice, on.id, orgId]);
  else await runTx(client, "INSERT INTO thank_you_drafts (id, org_id, donor_id, gift_id, also_gift_ids, body, voice, created_at) VALUES (?,?,?,?,?::text[],?,?,?::timestamptz) ON CONFLICT DO NOTHING",
    [require("../../shared/newId").newId("ty"), orgId, donorId, gift, also, d.body, d.voice, like.created_at]);
}

// FIX-249: these gifts went back to the person the merge had taken away. -> the gifts whose waiting thank-you went with them.
// `again` (FIX-275): the merge comes off only to be made again, so what is open stays open where it is.
async function goesBack(client, { orgId, keptId, mergedId, giftIds, m = {}, again = false }) {
  // A letter that also thanks for a gift the kept person gave stays with them, without the ones that went.
  const letters = await queryTx(client, `UPDATE thank_you_drafts SET donor_id = ? WHERE org_id = ? AND donor_id = ? AND gift_id = ANY(?::text[]) AND COALESCE(also_gift_ids, '{}') <@ ?::text[]
      RETURNING gift_id, sent_at, skipped_at`, [mergedId, orgId, keptId, giftIds, giftIds]);
  if (!again) {
    const joined = ((m.gift_undo && m.gift_undo.parts && m.gift_undo.parts.thanks) || []).map(t => t.id);   // the merge's own one letter: unmerged() takes it apart
    for (const t of await queryTx(client, `SELECT * FROM thank_you_drafts WHERE org_id = ? AND donor_id = ? AND sent_at IS NULL AND skipped_at IS NULL AND (gift_id = ANY(?::text[]) OR also_gift_ids && ?::text[]) AND id <> ALL(?::text[]) ORDER BY id FOR UPDATE`,
      [orgId, keptId, giftIds, giftIds, joined])) {
      const went = giftsOf(t).filter(id => giftIds.includes(id)), stay = giftsOf(t).filter(id => !giftIds.includes(id)), first = went.includes(t.gift_id);
      await write(client, orgId, first ? mergedId : keptId, first ? went : stay, t, t);
      await write(client, orgId, first ? keptId : mergedId, first ? stay : went, null, t);
    }
    await startedGoesBack(client, { orgId, keptId, mergedId, giftIds, m });
  }
  return letters.filter(l => !l.sent_at && !l.skipped_at).map(l => l.gift_id);
}

const PART = name => require("../../core/takeBack").part(name);   // the journeys' own rows (server/majorGifts/takeBack.js)
// FIX-282: what these gifts started on the kept person since the merge, still open, goes with them.
async function startedGoesBack(client, { orgId, keptId, mergedId, giftIds, m }) {
  const q = (s, a) => queryTx(client, s, a), run = (s, a) => runTx(client, s, a);
  const { go, end, steps: ofPlans } = await PART("mergedPlans")(q, orgId, { keptId, mergedId, giftIds });   // `end`: already on that journey, and one is enough
  const steps = await q("SELECT * FROM threads WHERE org_id = ? AND donor_id = ? AND closed_at IS NULL AND (opening_gift_id = ANY(?::text[]) OR id = ANY(?::text[])) ORDER BY id FOR UPDATE", [orgId, keptId, giftIds, ofPlans.map(s => s.thread_id)]);
  if (go.length) {
    await PART("plansMove")(run, orgId, go, mergedId);
    await run("UPDATE journey_sends SET donor_id = ?, updated_at = NOW() WHERE org_id = ? AND plan_id = ANY(?::text[]) AND status IN ('scheduled','held')", [mergedId, orgId, go]);
  }
  if (end.length) {
    await run("UPDATE journey_sends SET status = 'skipped', reason = 'gift_gone', updated_at = NOW() WHERE org_id = ? AND plan_id = ANY(?::text[]) AND status IN ('scheduled','held')", [orgId, end]);
    await PART("plansEnd")(run, orgId, end);
  }
  // One person, one open step. Theirs is open already, or comes back with the rows the merge set aside: it stays, and the gift's becomes a
  // task (a journey's waits its turn, as it does whenever somebody has a step open).
  const has = (m.set_aside || []).some(x => x.table === "threads" && !x.row.closed_at) || (await q("SELECT 1 AS n FROM threads WHERE org_id = ? AND donor_id = ? AND closed_at IS NULL LIMIT 1", [orgId, mergedId])).length > 0;
  for (const th of steps) {
    const of = ofPlans.find(s => s.thread_id === th.id), ends = of && end.includes(of.plan_id);
    if (!has && !ends) {
      await run("UPDATE threads SET donor_id = ? WHERE id = ? AND org_id = ?", [mergedId, th.id, orgId]);
      await run("UPDATE tasks SET donor_id = ?, updated_at = NOW() WHERE org_id = ? AND thread_id = ?", [mergedId, orgId, th.id]);
    } else {
      await closeUnsaid(client, orgId, [th.id]);
      if (of && !ends) await PART("stepWaits")(run, orgId, of.id);
      if (!of) await run(`INSERT INTO tasks (id, org_id, title, priority, done, due, donor_id, type, thanks_gift_id, source_gift_id, assigned_to, assigned_to_name, created_at, updated_at, created_by, created_by_name)
          SELECT ?, ?, ?, 'medium', 0, ?, ?, 'donor', ?, ?, t.assigned_to, t.assigned_to_name, NOW(), NOW(), ?, ? FROM (SELECT 1) one LEFT JOIN tasks t ON t.thread_id = ? AND t.org_id = ? ON CONFLICT DO NOTHING`,
        [require("../../shared/newId").newId("t"), orgId, th.next_step_label, th.due_date, mergedId, isThankThread(th) ? th.opening_gift_id : null, th.opening_gift_id, th.created_by || "system:thread", th.created_by_name || "Steward", th.id, orgId]);
    }
    // The step may have stood for a gift of the kept person's own, which came in while it was open.
    if (isThankThread(th)) await require("../../donors/giftThanks").standsForAnother(client, orgId, { donorId: keptId, step: th });
  }
  await run("UPDATE tasks SET donor_id = ?, updated_at = NOW() WHERE org_id = ? AND donor_id = ? AND thread_id IS NULL AND COALESCE(done, 0) = 0 AND voided_at IS NULL AND (source_gift_id = ANY(?::text[]) OR thanks_gift_id = ANY(?::text[]))", [mergedId, orgId, keptId, giftIds, giftIds]);
  // Emails a sequence sends: none has gone, so they are for the person who gave. One has: it stops, and doesn't begin again for somebody else.
  for (const e of await q("SELECT id, sequence_id, current_step FROM sequence_enrollments WHERE org_id = ? AND donor_id = ? AND status = 'active' AND source_gift_id = ANY(?::text[]) ORDER BY id FOR UPDATE", [orgId, keptId, giftIds])) {
    const went = Number(e.current_step) > 0 || (await q("SELECT 1 AS n FROM sequence_sends WHERE org_id = ? AND sequence_id = ? AND donor_id = ? AND status IN ('claimed','sent') LIMIT 1", [orgId, e.sequence_id, keptId])).length > 0;
    const on = (await q("SELECT 1 AS n FROM sequence_enrollments WHERE sequence_id = ? AND donor_id = ? LIMIT 1", [e.sequence_id, mergedId])).length > 0;
    if (went) await run("UPDATE sequence_enrollments SET status = 'stopped', stop_reason = 'gift_gone', completed_at = NOW() WHERE id = ? AND org_id = ?", [e.id, orgId]);
    else if (on) await run("DELETE FROM sequence_enrollments WHERE id = ? AND org_id = ?", [e.id, orgId]);
    else await run("UPDATE sequence_enrollments SET donor_id = ? WHERE id = ? AND org_id = ?", [mergedId, e.id, orgId]);
  }
}
// The task first: closing a step marks its task done (the threads trigger), and nobody did this one.
async function closeUnsaid(client, orgId, ids) {
  if (!ids.length) return;
  await runTx(client, "UPDATE tasks SET voided_at = NOW(), voided_reason = 'merge_undone', updated_at = NOW() WHERE org_id = ? AND thread_id = ANY(?::text[]) AND voided_at IS NULL AND COALESCE(done, 0) = 0", [orgId, ids]);
  await runTx(client, "UPDATE threads SET closed_at = NOW(), close_kind = 'dismissed', close_reason = 'merge_undone' WHERE org_id = ? AND id = ANY(?::text[]) AND closed_at IS NULL", [orgId, ids]);
}
// FIX-275: a step one of Steward's jobs opened on the record that was away, when that record's own open step is coming back.
async function lateSteps(client, { orgId, m }) {
  const ids = (m.moved || []).filter(x => x.table === "threads").flatMap(x => x.ids || []);
  const own = (m.set_aside || []).some(x => x.table === "threads" && !x.row.closed_at)
    || (ids.length > 0 && (await queryTx(client, "SELECT 1 AS n FROM threads WHERE org_id = ? AND donor_id = ? AND id = ANY(?::text[]) AND closed_at IS NULL LIMIT 1", [orgId, m.kept_id, ids])).length > 0);
  if (own) await closeUnsaid(client, orgId, (await queryTx(client, "SELECT id FROM threads WHERE org_id = ? AND donor_id = ? AND closed_at IS NULL FOR UPDATE", [orgId, m.merged_id])).map(r => r.id));
}
// FIX-275: newer merges come off and are made again in one press, and their letters are written again with them. One that still thanks for
// the same gifts is the letter it was, with whatever somebody had changed in it.
const wordsNow = (client, { orgId, keptId }) => queryTx(client, "SELECT to_jsonb(t) AS row FROM thank_you_drafts t WHERE t.org_id = ? AND t.donor_id = ? AND t.sent_at IS NULL AND t.skipped_at IS NULL", [orgId, keptId]).then(l => l.map(r => r.row));
async function wordsBack(client, { orgId, keptId, was }) {
  const key = t => giftsOf(t).slice().sort().join(" "), now = new Map((await wordsNow(client, { orgId, keptId })).map(t => [key(t), t]));
  for (const t of was || []) {
    const n = now.get(key(t));
    if (!n || (n.id === t.id && n.body === t.body && n.opened_at === t.opened_at)) continue;
    await runTx(client, "DELETE FROM thank_you_drafts WHERE id = ? AND org_id = ?", [n.id, orgId]);
    await runTx(client, "INSERT INTO thank_you_drafts SELECT * FROM jsonb_populate_record(NULL::thank_you_drafts, ?::jsonb) ON CONFLICT DO NOTHING", [JSON.stringify(t)]);
  }
}
async function stepsBack(client, { orgId, mergedId, goneIds }) {
  await runTx(client, `UPDATE tasks t SET voided_at = NOW(), voided_reason = 'gift_deleted', updated_at = NOW() WHERE t.org_id = ? AND t.donor_id = ? AND t.voided_at IS NULL AND COALESCE(t.done, 0) = 0 AND t.source_gift_id = ANY(?::text[])`, [orgId, mergedId, goneIds]);
  await runTx(client, `UPDATE threads t SET closed_at = NOW(), close_kind = 'dismissed', close_reason = 'gift_deleted' WHERE t.org_id = ? AND t.donor_id = ? AND t.closed_at IS NULL AND t.opening_gift_id = ANY(?::text[])`, [orgId, mergedId, goneIds]);
}

require("../../donors/mergeParts").on("thanks", { copyGoing, merged, goesBack, stepsBack, unmerged, lateSteps, wordsNow, wordsBack });
