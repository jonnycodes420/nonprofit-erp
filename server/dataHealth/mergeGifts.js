// server/dataHealth/mergeGifts.js · FIX-63 item 4. A MERGE AND THE MONEY BOTH RECORDS HOLD.
//
// The fleet merged three copies of one person and got the same $2,686.20 gift twice, two thank-yous for it, and an audit
// row that named nobody. Inside the merge's own transaction (routes/dataHealth.js mergeInTx):
//   takeCopies   the copies she said are one gift ("Same gift?" on the compare screen) come off, with everything that
//                hung from them, exactly as a gift delete takes it off (server/donors/gifts.js)
//   then every product does its own part (server/donors/mergeParts.js): Outreach makes the ready thank-yous one
//   putBack      the merge's Undo: all of it, as it was
// A merge nobody opened the pair for (bulk, a suggestion accepted, an event's list) removes nothing: it stops, says which
// gift both hold, and leaves the pair for Compare.
"use strict";
const { queryTx, runTx } = require("../db/query");
const SG = require("../../shared/numbers/sameGifts");
const GDU = require("../donors/giftDeleteUndo"), PARTS = require("../donors/mergeParts"), GSIG = require("../donors/giftSignals");
const { usd, longDay } = require("../../shared/numbers/giftText");

const db = client => ({ query: (s, a) => queryTx(client, s, a), run: (s, a) => runTx(client, s, a) });
const giftWords = g => `${usd(g.cents)} gift${longDay(g.date) ? ` of ${longDay(g.date)}` : ""}`;

// The gifts both records hold, with what Money knows of each (shared/numbers/sameGifts.js).
const pairs = (query, orgId, a, b, opts) => SG.sameGifts(query, orgId, a, b, { ...opts, about: PARTS.about, sourceNames: PARTS.sourceNames });

// `answers`: the ids she chose to take off; null when nobody was asked. `unseen`: this merge had no compare screen.
// Answers { removed: [snapshots], cents, lifeCents, lifeCount, words }. `Refused` is the merge's own refusal.
async function takeCopies(client, { orgId, keptId, mergedId, answers, unseen, by, Refused }) {
  const out = { removed: [], cents: 0, lifeCents: 0, lifeCount: 0, words: "" };
  const want = [...new Set((answers || []).map(String))];
  if (!want.length && !unseen) return out;
  const shared = await pairs((s, a) => queryTx(client, s, a), orgId, keptId, mergedId, { by, keptId });
  if (unseen) {
    const g = shared.find(x => x.same);
    if (g) throw new Refused(`Both records hold the same ${giftWords(g)}. Press Compare in Data health to say whether it is one gift or two.`);
    return out;
  }
  await require("../donors/manyGifts").holdGifts(db(client).query, orgId, want);   // FIX-212: with the pledges they pay, those first
  const said = [];
  for (const id of want) {
    const pair = shared.find(p => p.mayGo.includes(id));
    if (!pair || said.includes(pair)) throw new Refused("The gifts on these records have changed since you opened this. Close it and compare them again.");
    const [g] = await queryTx(client, "SELECT * FROM gifts WHERE id=? AND org_id=? FOR UPDATE", [id, orgId]);
    const snap = await GDU.snapshot(db(client), orgId, id);
    await PARTS.copyGoing(client, { orgId, gift: g, who: by, snap, staysId: (pair.gifts.find(x => x.id !== id) || {}).id || null });
    await runTx(client, GDU.TIMELINE_SQL, [orgId, id]);
    await runTx(client, "DELETE FROM gifts WHERE id=? AND org_id=?", [id, orgId]);
    await GSIG.changed(orgId, "deleted", g, null, { id: by.id, name: by.name }, { on: client });   // SIGNALS-1: a gift taken off is told, whichever door
    const copy = pair.gifts.find(x => x.id === id);
    out.removed.push(snap); out.cents += copy.cents; said.push(pair);
    if (copy.counts) { out.lifeCents += copy.takes; out.lifeCount++; }   // FIX-236: what Lifetime drops by is sameGifts.js's to say
  }
  out.words = said.length === 1 ? `One copy of the ${giftWords(said[0])} both records held was kept.`
    : `One copy of each of ${said.length} gifts both records held was kept.`;
  return out;
}

// The merge's Undo, after both people and every moved row are back. `u` is donor_merges.gift_undo. The parts first, since
// a copy coming back may put one of its own drafts back too.
async function putBack(client, orgId, u, who) {
  if (!u) return;
  await PARTS.unmerged(client, { orgId, undo: u.parts });
  for (const s of (u.removed || []).slice().reverse()) await GDU.putBack(db(client), orgId, s, who, client);
}

// The audit row's own words for a merge (middleware/auditTrail.js writes it). The row is the kept person's, by id; the log
// fills the name in as it is read and never stores one (FIX-12), so the sentence names nobody.
function auditOf(out) {
  return { entityType: "donor", entityId: out.keptId, action: "merged",
    summary: `Merged another record into this one.${out.giftWords ? ` ${out.giftWords}` : ""}${out.partWords.map(w => ` ${w}`).join("")}`,
    after: { merged_id: out.mergedId, merge_id: out.mergeId, ...(out.giftsRemoved.length ? { gifts_removed: out.giftsRemoved } : {}) } };
}
function auditMerge(audit, out) {
  if (!audit) return;
  const a = auditOf(out);
  audit.entity(a.entityType, a.entityId); audit.action(a.action); audit.summary(a.summary); audit.after(a.after);
}

module.exports = { pairs, takeCopies, merging: PARTS.merging, merged: PARTS.merged, putBack, auditOf, auditMerge };
