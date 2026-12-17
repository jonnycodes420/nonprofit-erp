// server/dataHealth/mergeGifts.js · FIX-63 item 4. A MERGE AND THE MONEY BOTH RECORDS HOLD.
//
// The fleet merged three copies of one person and got the same $2,686.20 gift twice, two thank-yous for it, and an audit
// row that named nobody. Inside the merge's own transaction (routes/dataHealth.js mergeInTx):
//   takeCopies   the copies she said are one gift ("Same gift?" on the compare screen) come off, with everything that
//                hung from them, exactly as a gift delete takes it off (server/donors/gifts.js)
//   oneDraft     the kept person's ready thank-yous become one, naming each gift
//   putBack      the merge's Undo: both, as they were
// A merge nobody opened the pair for (bulk, a suggestion accepted, an event's list) removes nothing: it stops, says which
// gift both hold, and leaves the pair for Compare.
"use strict";
const { queryTx, runTx } = require("../db/query");
const SG = require("../../shared/numbers/sameGifts");
const GDU = require("../donors/giftDeleteUndo");
const { usd, longDay } = require("../../shared/numbers/giftText");

const db = client => ({ query: (s, a) => queryTx(client, s, a), run: (s, a) => runTx(client, s, a) });
const giftWords = g => `${usd(g.cents)} gift${longDay(g.date) ? ` of ${longDay(g.date)}` : ""}`;

// `answers`: the ids she chose to take off; null when nobody was asked. `unseen`: this merge had no compare screen.
// Answers { removed: [snapshots], cents, lifeCents, lifeCount, words }. `Refused` is the merge's own refusal.
async function takeCopies(client, { orgId, keptId, mergedId, answers, unseen, by, Refused }) {
  const out = { removed: [], cents: 0, lifeCents: 0, lifeCount: 0, words: "" };
  const want = [...new Set((answers || []).map(String))];
  if (!want.length && !unseen) return out;
  const shared = await SG.sameGifts((s, a) => queryTx(client, s, a), orgId, keptId, mergedId, { by, keptId });
  if (unseen) {
    const g = shared.find(x => x.same);
    if (g) throw new Refused(`Both records hold the same ${giftWords(g)}. Press Compare in Data health to say whether it is one gift or two.`);
    return out;
  }
  const said = [];
  for (const id of want) {
    const pair = shared.find(p => p.mayGo.includes(id));
    if (!pair || said.includes(pair)) throw new Refused("The gifts on these records have changed since you opened this. Close it and compare them again.");
    const [g] = await queryTx(client, "SELECT * FROM gifts WHERE id=? AND org_id=? FOR UPDATE", [id, orgId]);
    const snap = await GDU.snapshot(db(client), orgId, id);
    await runTx(client, "UPDATE receipts SET gift_id=NULL WHERE gift_id=? AND org_id=?", [id, orgId]);   // voided ones only: a live receipt is never on the copy that goes
    await runTx(client, "DELETE FROM fin_transactions WHERE gift_id=? AND org_id=?", [id, orgId]);
    await runTx(client, "UPDATE threads SET closed_at=NOW(), close_kind='dismissed', close_reason='gift_deleted' WHERE org_id=? AND opening_gift_id=? AND closed_at IS NULL", [orgId, id]);
    await runTx(client, "UPDATE tasks SET voided_at=NOW(), voided_reason='gift_deleted', updated_at=NOW() WHERE org_id=? AND source_gift_id=? AND voided_at IS NULL", [orgId, id]);
    await require("../donors/giftThanks").stopJourneysOfGift(client, orgId, g.donor_id, id, by, snap);
    await runTx(client, GDU.TIMELINE_SQL, [orgId, id]);
    await runTx(client, "DELETE FROM gifts WHERE id=? AND org_id=?", [id, orgId]);
    const copy = pair.gifts.find(x => x.id === id);
    out.removed.push(snap); out.cents += copy.cents; said.push(pair);
    if (copy.counts) { out.lifeCents += copy.cents; out.lifeCount++; }
  }
  out.words = said.length === 1 ? `One copy of the ${giftWords(said[0])} both records held was kept.`
    : `One copy of each of ${said.length} gifts both records held was kept.`;
  return out;
}

// The kept person's ready thank-yous as one, on their newest gift, naming every gift. Answers the drafts as they were, or [].
async function oneDraft(client, { orgId, keptId, since }) {
  const { READY } = require("../../shared/numbers/thankBacklog");
  const rows = await queryTx(client, `SELECT to_jsonb(t) AS row, LEFT(g.date, 10) AS day FROM thank_you_drafts t JOIN gifts g ON g.id = t.gift_id AND g.org_id = t.org_id JOIN donors d ON d.id = t.donor_id
      WHERE t.org_id = ? AND t.donor_id = ? AND ${READY("t", "g", "d")} ORDER BY g.date DESC, t.created_at DESC, t.id FOR UPDATE OF t`, [orgId, keptId, since]);
  if (rows.length < 2) return [];
  const before = rows.map(r => r.row), ids = [...new Set(before.flatMap(t => [t.gift_id, ...(t.also_gift_ids || [])]))];
  const { NET_AMOUNT } = require("../../shared/numbers/refunds");
  const gifts = await queryTx(client, `SELECT g.id, ROUND(${NET_AMOUNT("g")} * 100)::bigint AS cents, LEFT(g.date, 10) AS day, g.fund_id, f.name AS fund, f.public_name AS pub
      FROM gifts g LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id WHERE g.org_id = ? AND g.id = ANY(?::text[]) ORDER BY g.date, g.created_at, g.id`, [orgId, ids]);
  const [who] = await queryTx(client, `SELECT d.name, d.kind, d.salutation, d.spouse_name, o.name AS org, o.voice_samples FROM donors d JOIN orgs o ON o.id = d.org_id WHERE d.id = ? AND d.org_id = ?`, [keptId, orgId]);
  const M = await import("../../shared/draftNote.js");
  const samples = typeof who.voice_samples === "string" ? JSON.parse(who.voice_samples || "[]") : who.voice_samples || [];
  const oneFund = gifts.every(g => g.fund_id === gifts[0].fund_id), oneDay = gifts.every(g => g.day === gifts[0].day), f = gifts[0], pub = String(f.pub || "").trim() || null;
  const general = oneFund && !!f.fund_id && !pub && f.fund_id === await require("../../shared/numbers/defaultFund").defaultFundId((s, a) => queryTx(client, s, a), orgId);
  const draft = M.thankYouDraft({ donorName: who.name, giftsCents: gifts.map(g => Number(g.cents)), fundName: oneFund ? pub || f.fund || null : null, generalFund: general,
    orgName: who.org, voice: M.voiceFrom(samples), person: { salutation: who.salutation, spouseName: who.spouse_name, kind: who.kind }, date: oneDay ? f.day : null });
  const [keep, ...rest] = before;
  await runTx(client, "DELETE FROM thank_you_drafts WHERE org_id = ? AND id = ANY(?::text[])", [orgId, rest.map(t => t.id)]);
  await runTx(client, "UPDATE thank_you_drafts SET body = ?, voice = ?, also_gift_ids = ?::text[], opened_at = NULL WHERE id = ? AND org_id = ?",
    [draft.body, draft.voice, ids.filter(id => id !== keep.gift_id), keep.id, orgId]);
  return before;
}

// The merge's Undo, after both people and every moved row are back. `u` is donor_merges.gift_undo.
async function putBack(client, orgId, u) {
  if (!u) return;
  const d = db(client);
  // The drafts first, since a removed copy's own Undo may change one of them. A draft sent since thanked for every gift on it, so none comes back.
  const [keep, ...rest] = u.drafts || [];
  if (keep) {
    const r = await d.run("UPDATE thank_you_drafts SET body = ?, voice = ?, also_gift_ids = ?::text[], opened_at = ?::timestamptz WHERE id = ? AND org_id = ? AND sent_at IS NULL AND skipped_at IS NULL",
      [keep.body, keep.voice, keep.also_gift_ids || [], keep.opened_at, keep.id, orgId]);
    if (r && r.changes) for (const t of rest) {
      await d.run(`INSERT INTO thank_you_drafts SELECT * FROM jsonb_populate_record(NULL::thank_you_drafts, ?::jsonb || jsonb_build_object('donor_id', (SELECT donor_id FROM gifts WHERE id = ? AND org_id = ?)))
                    WHERE EXISTS (SELECT 1 FROM gifts WHERE id = ? AND org_id = ?) ON CONFLICT DO NOTHING`, [JSON.stringify(t), t.gift_id, orgId, t.gift_id, orgId]);
    }
  }
  for (const s of (u.removed || []).slice().reverse()) await GDU.putBack(d, orgId, s);
}

// The audit row's own words for a merge (middleware/auditTrail.js writes it). The row is the kept person's, by id; the log
// fills the name in as it is read and never stores one (FIX-12), so the sentence names nobody.
function auditOf(out) {
  return { entityType: "donor", entityId: out.keptId, action: "merged",
    summary: `Merged another record into this one.${out.giftWords ? ` ${out.giftWords}` : ""}${out.draftsFolded ? ` ${out.draftsFolded} thank-you drafts became one.` : ""}`,
    after: { merged_id: out.mergedId, merge_id: out.mergeId, ...(out.giftsRemoved.length ? { gifts_removed: out.giftsRemoved } : {}) } };
}
function auditMerge(audit, out) {
  if (!audit) return;
  const a = auditOf(out);
  audit.entity(a.entityType, a.entityId); audit.action(a.action); audit.summary(a.summary); audit.after(a.after);
}

module.exports = { takeCopies, oneDraft, putBack, auditOf, auditMerge };
