// shared/numbers/suggestFacts.js · FIX-85. WHAT IS TRUE OF EACH PERSON, FOR THE CHECK OF WHAT STEWARD SUGGESTS.
//
// server/insights/suggestCheck.js holds every suggestion to eight rules (suggestRules.js). These are the facts it holds
// them to, read from the rows and not from the engine that made the suggestion, so the engine can't vouch for itself.
"use strict";
const ASK = require("./ask"), NM = require("./nextMove");
const { addDays } = require("./orgTime");
const { waysOf, COLUMNS } = require("../../server/insights/channel");
const cents = v => Math.round(Number(v) || 0);

// Everyone in an org a suggestion could be about: not deleted, not erased, not sample.
const everyoneIn = (query, orgId) => query(`SELECT id, name, created_at, deceased, do_not_contact FROM donors
  WHERE org_id = ? AND deleted_at IS NULL AND erased_at IS NULL AND COALESCE(is_sample, false) = false ORDER BY id`, [orgId]);

// id -> one person's facts. Amounts are net of refunds; a gift nobody confirmed is in none of them. waiting, newGiver,
// askedOn and the amounts are the giving unit's (a household is asked together, HONEST-15); the rest are the person's own.
async function factsFor(query, orgId, today, askDays) {
  const { MONEY } = require("./money"), { NET_AMOUNT } = require("./refunds");
  const { CONFIRMED } = require("./giftCheck"), { THANKED } = require("./thanks");
  const { PLANS } = require("./recurringPlans"), MA = require("./mayAsk");
  const [people, gifts, plans, asked, talked, pledges, waiting, coming] = await Promise.all([
    query(`SELECT id, household_id, deceased, do_not_contact, erased_at, ${COLUMNS},
                  imported_import_id, ROUND(COALESCE(imported_total, 0) * 100)::float8 AS stated, imported_gift_count, ROUND(COALESCE(imported_last_gift_amount, 0) * 100)::float8 AS stated_last,
                  LEFT(imported_first_gift_date::text, 10) AS stated_first, LEFT(imported_last_gift_date::text, 10) AS stated_to
             FROM donors WHERE org_id = ? AND deleted_at IS NULL AND COALESCE(is_sample, false) = false`, [orgId]),
    query(`SELECT g.id, g.donor_id, LEFT(g.date, 10) AS date, ROUND(${NET_AMOUNT("g")} * 100)::float8 AS cents, ${THANKED("g")} AS thanked
             FROM gifts g WHERE g.org_id = ? AND ${MONEY("g")} AND ${CONFIRMED("g")} AND COALESCE(g.is_sample, false) = false ORDER BY g.date DESC, g.created_at DESC, g.id DESC`, [orgId]),
    query(`SELECT DISTINCT p.donor_id AS id FROM ${PLANS("?")} p WHERE p.org_id = ? AND p.running AND p.standing <> 'past due'`, [today, today, orgId]),
    query(`SELECT i.donor_id AS id, MAX(LEFT(i.date, 10)) AS on_day FROM interactions i WHERE i.org_id = ? AND i.is_sample IS NOT TRUE AND LEFT(i.date, 10) <= ?
              AND (i.type IN ('ask','solicitation') OR (i.type = 'proposal' AND (i.note LIKE 'Proposal opened:%, Asked' OR i.note LIKE 'Proposal % → Asked:%'))) GROUP BY 1
           UNION ALL ${require("./pipeline").ASKED_PROPOSALS}`, [orgId, today, orgId]),
    require("../../server/donors/meetings").talkedWith(query, orgId),
    require("./pledges").leftByPerson(query, orgId),
    MA.waitingGifts(query, orgId),
    MA.comingGifts(query, orgId),
  ]);
  await ASK.ready;
  const from = addDays(today, -(askDays - 1));
  const set = (rows, f) => { const m = new Map(); for (const r of rows) m.set(r.id, f(r, m.get(r.id))); return m; };
  const askedOn = set(asked, (r, had) => (had && had > r.on_day ? had : r.on_day)), pledgeOf = pledges, monthly = new Set(plans.map(r => r.id));
  const giftsOf = new Map();
  for (const g of gifts) (giftsOf.get(g.donor_id) || giftsOf.set(g.donor_id, []).get(g.donor_id)).push(g);
  const unitOf = new Map(), members = new Map();
  for (const p of people) { const k = p.household_id || p.id; unitOf.set(p.id, k); (members.get(k) || members.set(k, []).get(k)).push(p); }
  const rising = [...members.values()].flatMap(ms => ms.map(p => p.id));
  const known = await ASK.roomKnown(query, orgId, rising.filter(id => giftsOf.has(id)));
  const SA = await ASK.ready, ST = require("./statedAsk");
  const units = new Map();
  // the one rule over some people's gifts, with nextMove.js's floor
  const ruleOf = ps => {
    const gs = ps.flatMap(p => giftsOf.get(p.id) || []).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const st = ps.filter(p => p.imported_import_id && Number(p.stated) > 0), days = f => st.map(p => p[f]).filter(Boolean).sort();
    const mine = ASK.askFor(gs.map(g => ({ date: g.date, amount_cents: cents(g.cents) })), { roomKnown: ps.some(p => known.has(p.id)) });
    const based = st.length ? ST.withStated(mine, { cents: st.reduce((n, p) => n + cents(p.stated), 0), count: st.every(p => Number(p.imported_gift_count) > 0) ? st.reduce((n, p) => n + Number(p.imported_gift_count), 0) : 0,
      lastCents: Math.max(0, ...st.map(p => cents(p.stated_last))), firstDate: days("stated_first")[0] || null, lastDate: days("stated_to").pop() || null }, c => SA.naturalAskCents(c)) : mine;
    const l12 = gs.filter(g => g.date && g.date <= today && g.date > addDays(today, -365)).reduce((n, g) => n + cents(g.cents), 0);
    return based ? NM.floorAsk(based.askCents, l12) : null;
  };
  for (const [k, ms] of members) {
    const alive = ms.filter(p => !p.erased_at);
    const gs = alive.flatMap(p => giftsOf.get(p.id) || []).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const past = gs.filter(g => g.date && g.date <= today);
    const st = alive.filter(p => p.imported_import_id && Number(p.stated) > 0);
    const lastDay = past.length ? past.filter(g => g.date === past[0].date).reduce((n, g) => n + cents(g.cents), 0) : 0;
    units.set(k, { waiting: gs.filter(g => waiting.cents.has(g.id) && !(ms.find(p => p.id === g.donor_id) || {}).deceased).length,
      coming: alive.some(p => coming.has(p.id)),
      newGiver: gs.length === 1 && !st.length && !!gs[0].date && gs[0].date >= from,
      askedOn: alive.map(p => askedOn.get(p.id)).filter(d => d && d >= from).sort().pop() || null,
      ruleCents: ruleOf(alive), lastDayCents: lastDay, giftCents: new Set(gs.map(g => cents(g.cents))),
      pledgeCents: alive.reduce((n, p) => n + (pledgeOf.get(p.id) || 0), 0), lastThanked: !!(past[0] && past[0].thanked) });
  }
  const has = v => !!String(v || "").trim();
  const out = new Map();
  for (const p of people) out.set(p.id, { ...units.get(unitOf.get(p.id)), id: p.id, ownCents: ruleOf([p]), deceased: p.deceased === true, erased: !!p.erased_at, noContact: p.do_not_contact === true,
    canCall: waysOf([p]).phone, canWrite: waysOf([p]).write,
    monthly: monthly.has(p.id), talked: talked.has(p.id) });
  return out;
}

module.exports = { factsFor, everyoneIn };
