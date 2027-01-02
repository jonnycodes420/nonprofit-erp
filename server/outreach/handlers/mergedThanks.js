// server/outreach/handlers/mergedThanks.js · FIX-63 item 4. ONE PERSON, ONE THANK-YOU, AFTER A MERGE.
//
// The fleet merged three copies of one person and each copy's draft waited on its own. Outreach's part of a merge
// (server/donors/mergeParts.js):
//   a copy of a gift goes   its thank-you step, task and journey go with it, as on a gift delete (giftThanks.js)
//   the two are one         the ready drafts become one, on the newest gift, naming every gift
//   its gifts go back        (FIX-249) the letters for them written since go too, and a step for one deleted since is closed
//   the merge is undone     each draft as it was, unless the one was sent meanwhile: that letter thanked for every gift on it
"use strict";
const { queryTx, runTx } = require("../../db/query");
const TB = require("../../../shared/numbers/thankBacklog");

async function copyGoing(client, { orgId, gift, who, snap, staysId = null }) {
  await runTx(client, "UPDATE threads SET closed_at = NOW(), close_kind = 'dismissed', close_reason = 'gift_deleted' WHERE org_id = ? AND opening_gift_id = ? AND closed_at IS NULL", [orgId, gift.id]);
  await runTx(client, "UPDATE tasks SET voided_at = NOW(), voided_reason = 'gift_deleted', updated_at = NOW() WHERE org_id = ? AND source_gift_id = ? AND voided_at IS NULL", [orgId, gift.id]);
  // FIX-272: the gift itself stays, as the other copy, so the email sequence this one started goes on for that one.
  await require("../giftStarts").nowFor({ query: (s, a) => queryTx(client, s, a) }, orgId, gift.id, staysId, snap);
  await require("../../donors/giftThanks").stopJourneysOfGift(client, orgId, gift.donor_id, gift.id, who, snap, { sequences: false });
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
  const went = await require("../../shared/publicFacts").giftFunds(q, orgId, named.map(g => g.id));   // FIX-236
  const [f] = named, to = went.get(f.id), oneFund = named.every(g => g.fundId === f.fundId && (named.length < 2 || !went.get(g.id).split)), oneDay = named.every(g => g.day === f.day);
  const general = oneFund && !to.split && !!f.fundId && !to.name && f.fundId === await require("../../../shared/numbers/defaultFund").defaultFundId(q, orgId);
  const D = await import("../../../shared/draftNote.js");
  const draft = D.thankYouDraft({ donorName: f.person.name, giftsCents: named.map(g => g.cents), given: named.length > 1 ? named.map(g => g.given) : f.given, fundName: oneFund ? to.name : null, generalFund: general,
    orgName: f.org.name, voice: D.voiceFrom(f.org.samples), person: f.person, date: oneDay ? f.day : null });
  const [keep, ...rest] = before;
  await runTx(client, "DELETE FROM thank_you_drafts WHERE org_id = ? AND id = ANY(?::text[])", [orgId, rest.map(t => t.id)]);
  await runTx(client, "UPDATE thank_you_drafts SET body = ?, voice = ?, also_gift_ids = ?::text[], opened_at = NULL WHERE id = ? AND org_id = ?",
    [draft.body, draft.voice, named.map(g => g.id).filter(id => id !== keep.gift_id), keep.id, orgId]);
  return { undo: before, words: `${before.length} thank-you drafts became one.` };
}

async function unmerged(client, { orgId, undo: [keep, ...rest] }) {
  const r = await runTx(client, "UPDATE thank_you_drafts SET body = ?, voice = ?, also_gift_ids = ?::text[], opened_at = ?::timestamptz WHERE id = ? AND org_id = ? AND sent_at IS NULL AND skipped_at IS NULL",
    [keep.body, keep.voice, keep.also_gift_ids || [], keep.opened_at, keep.id, orgId]);
  if (!r || !r.changes) return;
  const of = await TB.donorOfGifts((s, a) => queryTx(client, s, a), orgId, rest.map(t => t.gift_id));   // each goes back to the person its gift went back to
  for (const t of rest) if (of.has(t.gift_id)) {
    await runTx(client, "INSERT INTO thank_you_drafts SELECT * FROM jsonb_populate_record(NULL::thank_you_drafts, ?::jsonb) ON CONFLICT DO NOTHING", [JSON.stringify({ ...t, donor_id: of.get(t.gift_id) })]);
  }
}

// FIX-249: these gifts went back to the person the merge had taken away. -> the gifts whose waiting thank-you went with them.
async function goesBack(client, { orgId, keptId, mergedId, giftIds }) {
  // A letter that also thanks for a gift the kept person gave stays with them.
  const letters = await queryTx(client, `UPDATE thank_you_drafts SET donor_id = ? WHERE org_id = ? AND donor_id = ? AND gift_id = ANY(?::text[]) AND COALESCE(also_gift_ids, '{}') <@ ?::text[]
      RETURNING gift_id, sent_at, skipped_at`, [mergedId, orgId, keptId, giftIds, giftIds]);
  return letters.filter(l => !l.sent_at && !l.skipped_at).map(l => l.gift_id);
}
async function stepsBack(client, { orgId, mergedId, goneIds }) {
  await runTx(client, `UPDATE tasks t SET voided_at = NOW(), voided_reason = 'gift_deleted', updated_at = NOW() WHERE t.org_id = ? AND t.donor_id = ? AND t.voided_at IS NULL AND COALESCE(t.done, 0) = 0 AND t.source_gift_id = ANY(?::text[])`, [orgId, mergedId, goneIds]);
  await runTx(client, `UPDATE threads t SET closed_at = NOW(), close_kind = 'dismissed', close_reason = 'gift_deleted' WHERE t.org_id = ? AND t.donor_id = ? AND t.closed_at IS NULL AND t.opening_gift_id = ANY(?::text[])`, [orgId, mergedId, goneIds]);
}

require("../../donors/mergeParts").on("thanks", { copyGoing, merged, goesBack, stepsBack, unmerged });
