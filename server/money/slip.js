// server/money/slip.js · FIX-255. THE GIFTS OF ONE BANK SLIP, SAVED TOGETHER.
//
// Every gift of a deposit goes through recordGift (server/boot/helpers-1.js), inside the deposit's one transaction
// (server/imports/gifts.js). Handed `slip`, recordGift changes two things and nothing else:
//
//   NOTHING IS SWALLOWED   A failed statement spoils every later one in the same transaction, so a step that logged its own
//                          error and went on now stops the deposit, and nothing of it is saved.
//   ONCE FOR THE SLIP      What is the same for every line (the books' accounts, the funds, who has a membership) is read once,
//                          by open(). What is worked out of all a person's gifts (their role, their totals, the facts their gift's
//                          event is decided on) is done once, by close(), last. A gift typed meanwhile for somebody on the slip
//                          waits until the slip is saved, so every statement less is a shorter wait: 40 checks took 16 seconds
//                          with these done gift by gift, and the typed gift was refused; now they take under 5.
//
//   open(deps, orgId, { funds, today })       before the transaction. Builds the chart of accounts if there is none.
//   people(deps, slip, orgId, ids)            inside it, before anything of theirs. Holds their rows, in the order every other
//                                             door takes them. false: one of them is gone (merged, or in the Trash)
//   added(slip, id, name)                     a person the slip itself has just added
//   apart(what, fn)                           a step that may say no without stopping the deposit
//   close(query, run, slip, orgId)            inside it, after the last gift. Gives back the gifts' events, to relay after the save.
"use strict";
const OUTBOX = require("../shared/outbox");

async function open({ query, ensureOrgLedger }, orgId, { today }) {
  const books = await ensureOrgLedger(orgId, { heal: true });
  const [[org], funds] = await Promise.all([
    query("SELECT ledger_posting_enabled FROM orgs WHERE id=?", [orgId]),
    query("SELECT id FROM fin_funds WHERE org_id=?", [orgId]),
  ]);
  return { today, books, posts: !org || org.ledger_posting_enabled !== false, funds: new Set(funds.map(f => f.id)), names: new Map(), members: new Set(), gifts: [] };
}

async function people({ query, membersAmong }, slip, orgId, ids) {
  const rows = await query(`SELECT d.id, d.name, d.gift_count, d.erased_at FROM donors d WHERE d.org_id=? AND d.id = ANY(?::text[]) AND d.deleted_at IS NULL ORDER BY d.id FOR NO KEY UPDATE OF d`, [orgId, ids]);
  slip.names = new Map(rows.map(r => [r.id, r.name]));
  slip.before = new Map(rows.map(r => [r.id, Number(r.gift_count) || 0]));
  slip.erased = new Set(rows.filter(r => r.erased_at).map(r => r.id));   // FIX-283: an erasure under way was waited for
  if (rows.length !== new Set(ids).size) return false;
  slip.members = await membersAmong(orgId, ids);
  return true;
}
const added = (slip, id, name) => { slip.names.set(id, name); slip.before.set(id, 0); };

// A step that may rightly say no (somebody else renewed that membership first) is apart: its no is taken back and logged, and the
// gift stands, as at every other door. Anything else that goes wrong stops the deposit.
async function apart(what, fn) {
  const client = require("../db/query").ambientClient();
  await client.query("SAVEPOINT slip_step");
  try { const made = await fn(); await client.query("RELEASE SAVEPOINT slip_step"); return made; } catch (e) {
    if (!(Number(e.status) >= 400 && Number(e.status) < 500)) throw e;
    await client.query("ROLLBACK TO SAVEPOINT slip_step; RELEASE SAVEPOINT slip_step");
    console.error(`${what}:`, e.message);
    return null;
  }
}

async function close(query, run, slip, orgId) {
  const g = slip.gifts, ids = [...new Set(g.map(x => x.donorId))].sort();
  if (!g.length) return [];
  await require("./finishGift").donorToo(run, orgId, ids);
  await require("../../shared/numbers/donorTotals").recomputeStoredTotals(run, orgId, ids);
  // Each gift's facts as they stood when it landed (giftFactsNow, helpers-1.js): the gifts after it on the slip weren't here yet.
  const rows = await query(
    `WITH s AS (SELECT * FROM unnest(?::text[], ?::text[], ?::int[]) AS s(gift_id, donor_id, n)),
          o AS (SELECT x.id, x.donor_id, s.n, x.notes, x.type, x.recurring_subscription_id, x.amount FROM gifts x LEFT JOIN s ON s.gift_id = x.id
                 WHERE x.org_id = ? AND x.donor_id = ANY(?::text[]) AND (x.notes ILIKE '%recurring%' OR x.type = 'recurring' OR x.recurring_subscription_id IS NOT NULL))
     SELECT s.gift_id, d.gift_count, d.stage, d.status, d.stripe_subscription_status,
            (SELECT COUNT(*)::int FROM s l WHERE l.donor_id = s.donor_id AND l.n > s.n) AS later,
            (SELECT COUNT(*)::int FROM o WHERE o.donor_id = s.donor_id AND COALESCE(o.n, -1) < s.n AND (o.notes ILIKE '%recurring%' OR o.type = 'recurring')) AS noted,
            (SELECT COUNT(*)::int FROM o WHERE o.donor_id = s.donor_id AND COALESCE(o.n, -1) < s.n AND o.amount > 0 AND (o.recurring_subscription_id IS NOT NULL OR o.type = 'recurring')) AS prior
       FROM s JOIN donors d ON d.id = s.donor_id AND d.org_id = ?`,
    [g.map(x => x.giftId), g.map(x => x.donorId), g.map((_, i) => i), orgId, ids, orgId]);
  const by = new Map(rows.map(r => [r.gift_id, r]));
  await OUTBOX.markAllReady(g.map(x => {
    const r = by.get(x.giftId);
    if (!r) throw new Error(`the person of gift ${x.giftId} is gone`);
    // A gift an imported total already covers adds nothing to the count (NUMBERS-2), so it is never below what was there.
    const giftCount = Math.max(slip.before.get(x.donorId) || 0, Number(r.gift_count) - r.later);
    return { id: x.eventId, facts: { giftCount, status: r.status, stage: r.stage, subscriptionStatus: r.stripe_subscription_status || null,
      priorRecurringNoted: r.noted, priorRecurring: r.prior, appliedInstallment: false, appliedMembership: x.appliedMembership } };
  }));
  return g.map(x => x.eventId);
}

module.exports = { open, people, added, apart, close };
