// server/donors/refundDraft.js · MONEY-2 item 3. A REFUND CHANGES THE THANK-YOU THAT HASN'T GONE YET.
//
// Fleet (7 to 8 Dec): "$10 Stripe gift refunded $4: the unsent draft still thanks for $10, and the profile's
// thank-you step still says $10 received." A refund wrote its negative row, noted the task (refundThanks.js) and
// left the draft's words as they were written. Now, after a refund of part of a gift, each unsent, unskipped
// draft that thanks for it (thank_you_drafts.gift_id, or one of the day's also_gift_ids):
//   · written in Steward's own words (shared/numbers/giftText.js finds its gift clause): the clause is restated
//     to each gift's amount after refunds, and the draft carries a line saying it changed and why
//     (amount_note_kind 'restated');
//   · written by hand (no clause Steward wrote): the words stay hers, and the draft is marked "Amount changed
//     since you wrote this" with the new amount (amount_note_kind 'changed').
// A refund in full leaves the draft to the backlog's rule (a gift refunded in full is not thanked).
// With a refund header (`parent`), each change is a write_effects effect, so Undo refund puts the words back
// while the draft is unsent (writeEffects.js RESTORABLE.thank_you_drafts).
"use strict";
const WE = require("../effects/writeEffects");
const GT = require("../../shared/numbers/giftText");
const PW = require("../core/propertyWords");
const { NET_AMOUNT } = require("../../shared/numbers/refunds");

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || "")); return m ? `${MON[+m[2] - 1]} ${+m[3]}, ${m[1]}` : ""; };
const CHANGED = "Amount changed since you wrote this";

// FIX-301: for part of a gift of stock or goods. The draft names it and states no value, so there is no amount to change.
const returnedNote = day => `Part of this gift of property was returned${day ? ` on ${dayWords(day)}` : ""}. This thank-you still names the whole gift.`;

// The note a draft carries. `cents` refunded of `giftC`, on `day`, leaving `netC` (all whole cents).
function noteWords(kind, { cents, giftC, netC, day, dispute = false }) {
  const what = `${GT.usd(cents)} of the ${GT.usd(giftC)} gift was ${dispute ? "taken back by the bank" : "refunded"}${day ? ` on ${dayWords(day)}` : ""}`;
  return kind === "restated"
    ? `Changed after ${dispute ? "a lost dispute" : "a refund"}: ${what}, so this now thanks for ${GT.usd(netC)}.`
    : `${CHANGED}: ${what}. The gift is now ${GT.usd(netC)}.`;
}

// FIX-324 · WHAT HAS GONE BACK ON EACH GIFT, ALL OF IT: refund rows (typed or read from a file) and the facts kept when a
// card refund shrank the gift (refundFacts.js). → Map(gift id → { giftC, backC, netC, day, property, lost: all of it is what a bank took })
async function backOnGifts(query, orgId, giftIds) {
  const rows = await require("../../shared/numbers/refunds").refundsByGift(query, orgId, giftIds);
  const facts = giftIds.length ? await query("SELECT gift_id, SUM(cents)::bigint AS c, MAX(LEFT(refunded_on::text, 10)) AS day FROM gift_refund_facts WHERE org_id = ? AND gift_id = ANY(?::text[]) AND reversed_at IS NULL GROUP BY gift_id", [orgId, giftIds]) : [];
  const fact = new Map(facts.map(f => [f.gift_id, f]));
  return new Map(rows.map(r => {
    const f = fact.get(r.id) || { c: 0 };
    return [r.id, { giftC: Number(r.gift_c) + Number(f.c), backC: Number(r.refunded_c) + Number(f.c), netC: Number(r.net_c), property: r.property, day: [r.day, f.day].filter(Boolean).sort().pop() || null,
      lost: r.lost === true && !Number(f.c) }];
  }));
}

const MANY = { 2: "two", 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight", 9: "nine" };

// The note for a draft: one sentence for each gift of it that had part go back (two refunds of one gift are one, summed).
function noteFor(kind, backs) {
  // Gifts that had the same go back on the same day are said together, by how many there are.
  const alike = new Map();
  for (const b of backs.filter(b => b.backC > 0 && b.netC > 0)) {
    const key = b.property ? returnedNote(b.day) : [b.backC, b.giftC, b.netC, b.day, b.lost].join();
    alike.set(key, { ...b, n: (alike.get(key)?.n || 0) + 1 });
  }
  return [...alike.values()].map((b, i) => {
    if (b.property) return returnedNote(b.day);
    const on = b.day ? ` on ${dayWords(b.day)}` : "", was = b.lost ? "taken back by the bank" : "refunded";
    if (b.n > 1) {
      const what = `${GT.usd(b.backC)} of each of the ${MANY[b.n] || b.n} ${GT.usd(b.giftC)} gifts was ${was}${on}`;
      if (i === 0) return kind === "restated" ? `Changed after ${b.lost ? "a lost dispute" : "a refund"}: ${what}, so this now thanks for ${GT.usd(b.netC)} for each.` : `${CHANGED}: ${what}. Each is now ${GT.usd(b.netC)}.`;
      return kind === "restated" ? `${what}, so it now thanks for ${GT.usd(b.netC)} for each.` : `${what}. Each is now ${GT.usd(b.netC)}.`;
    }
    if (i === 0) return noteWords(kind, { cents: b.backC, giftC: b.giftC, netC: b.netC, day: b.day, dispute: b.lost });
    const what = `${GT.usd(b.backC)} of the ${GT.usd(b.giftC)} gift was ${was}${on}`;
    return kind === "restated" ? `${what}, so it now thanks for ${GT.usd(b.netC)}.` : `${what}. That gift is now ${GT.usd(b.netC)}.`;
  }).join(" ");
}

// After a partial refund of gift `giftId`. db { query, run }; parent: the refund's write_effects header or null.
async function onPartialRefund(db, { orgId, giftId, cents, giftC, day, parent = null, dispute = false }) {
  const drafts = await db.query(
    `SELECT t.id, t.gift_id, t.body, t.amount_note, t.amount_note_kind, t.also_gift_ids
       FROM thank_you_drafts t
      WHERE t.org_id = ? AND t.sent_at IS NULL AND t.skipped_at IS NULL
        AND (t.gift_id = ? OR ? = ANY(COALESCE(t.also_gift_ids, ARRAY[]::text[])))`, [orgId, giftId, giftId]).catch(() => []);
  let restated = 0, marked = 0, ofProperty = 0;
  for (const t of drafts) {
    const ids = [t.gift_id, ...(Array.isArray(t.also_gift_ids) ? t.also_gift_ids : [])];
    const nets = await db.query(`SELECT g.id, ROUND(${NET_AMOUNT("g")} * 100)::bigint AS c, ${PW.PROPERTY("g")} AS property FROM gifts g WHERE g.org_id = ? AND g.id = ANY(?::text[])`, [orgId, ids]);
    const byId = new Map(nets.map(r => [r.id, Number(r.c)]));
    const left = ids.filter(id => byId.get(id) > 0), centsList = left.map(id => byId.get(id));   // FIX-270: a gift refunded in full is not thanked for, so "gifts of $0 and $20" is "gift of $20"
    const what = new Map(nets.map(r => [r.id, PW.named(r.property)])), given = left.map(id => what.get(id));
    const netC = byId.get(giftId);
    if (netC == null || !centsList.length) continue;
    const next = GT.restateGift(t.body, { cents: centsList, given });
    const kind = !what.get(giftId) && next !== t.body ? "restated" : "changed";
    const back = await backOnGifts(db.query, orgId, ids);
    if (!(back.get(giftId)?.backC > 0)) back.set(giftId, { giftC, backC: cents, netC, day, property: what.get(giftId), lost: dispute });
    const note = noteFor(kind, ids.map(id => back.get(id)).filter(Boolean));
    if (parent) await WE.record(db, parent, { kind: "draft_restated", table: "thank_you_drafts", rowId: t.id,
      before: { body: t.body, amount_note: t.amount_note == null ? null : t.amount_note, amount_note_kind: t.amount_note_kind == null ? null : t.amount_note_kind } });
    await db.run("UPDATE thank_you_drafts SET body = ?, amount_note = ?, amount_note_kind = ? WHERE id = ? AND org_id = ? AND sent_at IS NULL",
      [kind === "restated" ? next : t.body, note, kind, t.id, orgId]);
    if (kind === "restated") restated++; else marked++;
    if (what.get(giftId)) ofProperty++;
  }
  const n = restated + marked;
  return { restated, marked,
    sentence: !n ? "" : restated && !marked ? `Its unsent thank-you now thanks for ${dispute ? "what is left" : "the amount after the refund"}.`
      : ofProperty ? "Its unsent thank-you still names the whole gift, so read it before you send it."
      : `Its unsent thank-you ${n === 1 ? "is" : "are"} marked "${CHANGED}".` };
}

// MONEY-3 item 2 · EVERY REFUND SAYS WHY, HOWEVER AND WHENEVER IT CAME. Fleet (9 Dec): "The explanation line exists
// ONLY for manual refunds ... Card-refund drafts (W76, W93, W17) net silently." The queue restates every draft to its
// gift's amount after refunds when it is read (server/outreach/thanks.js), so a draft with no stored note netted
// without a word: a refund made before MONEY-2 reached the server, a draft written after its gift was refunded, or a
// refund Stripe reported on a gift whose draft came later. The line is now the same function's words wherever the
// draft is read: a stored note (onPartialRefund, which can also say the words were hers) wins; otherwise it is made
// here from the refund rows, card or manual alike. `drafts`: [{ id, gift_id, also_gift_ids, body, amount_note }].
// Returns Map(draftId -> { note, kind }) for the drafts that need one.
async function linesFor(db, orgId, drafts) {
  const need = (drafts || []).filter(t => !t.amount_note);
  const ids = [...new Set(need.flatMap(t => [t.gift_id, ...(Array.isArray(t.also_gift_ids) ? t.also_gift_ids : [])]).filter(Boolean))];
  const out = new Map();
  if (!ids.length) return out;
  const byId = await backOnGifts(db.query, orgId, ids).catch(() => new Map());
  for (const t of need) {
    const own = [t.gift_id, ...(Array.isArray(t.also_gift_ids) ? t.also_gift_ids : [])].map(id => byId.get(id)).filter(Boolean);
    const r = own.find(x => x.backC > 0 && x.netC > 0);
    if (!r) continue;
    // Steward's own words carry a gift clause the queue restates; words with none are hers and stay as written.
    const kind = !r.property && GT.restateGift(t.body, { cents: own.map(() => 1), given: own.map(x => (x.property ? "property" : null)) }) !== t.body ? "restated" : "changed";
    out.set(t.id, { kind, note: noteFor(kind, own) });
  }
  return out;
}

module.exports = { onPartialRefund, linesFor, noteWords, CHANGED };
