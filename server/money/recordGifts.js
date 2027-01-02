// recordGifts.js · IMPORT-7. THE ONE GIFT PATH, A BATCH AT A TIME.
//
// recordGift (server.js) is still the one way a gift is written. This is its
// batch form, for an import inside its own transaction: the same rules, the
// same columns, the same conflict key, the same event and timeline line and
// rollup, written as one multi-row statement each instead of fifteen round
// trips a gift. On prod (about 17 ms a statement) a 5,010-gift file took over
// an hour one gift at a time.
//
// What it does, in order, for up to a batch of gifts:
//   · each named fund is checked against the org once, a grant award's
//     restricted fund is read once, the unrestricted fund once (Rule 1);
//   · one INSERT for the gifts, ON CONFLICT on the idempotency key, so a row
//     already here is a duplicate and nothing of it is written again;
//   · the people it touched: person_types and the totals, one statement each
//     (donorSummary.js, recomputed, never added to);
//   · one timeline line per gift (Rule 2), one statement;
//   · a pledge it paid is settled, and a gift that is a membership renewal is
//     applied, as recordGift does;
//   · one gift.recorded event per gift, ready, with its facts, in one
//     statement, then relayed once (JOBS-1). The after-change step is the
//     caller's, once, at the end.
//
// It takes only what an import passes. Every gift carries its run
// (`importId`), so no gift here fires a trigger (SEND-GATE-1: an import's
// gifts start nothing), which is why the facts are read once per person after
// the batch rather than gift by gift. Anything else (a ledger post, extras, a
// fundraiser page, a ticket, a recurring gift) goes through recordGift, and
// asking for it here throws. An open pledge a gift matches is found here, for
// the whole batch at once (FIX-269, server/pledges/openPledges.js).
"use strict";
const HISTORY = require("./historyGifts");
const KEPT = require("../core/keptFund");
const OUTBOX = require("../shared/outbox");
const { newId } = require("../shared/newId");
const SIG = require("../core/signals");   // SIGNALS-1

const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
const COLS = ["id", "org_id", "donor_id", "amount", "date", "type", "campaign", "notes", "fund_id", "payment_method", "pledge_id",
  "idempotency_key", "created_by", "created_by_name", "import_id", "event_id", "gift_type",
  // ASKS-1: an auction purchase states what the item was worth, as recordGift does
  "deductible_amount", "quid_pro_quo_desc", "quid_pro_quo_value",
  "campaign_id",   // FIX-124: left out, a batch gift's campaign was only its words, and nothing said so
  "scheduled_on",   // TRUTH-6: dated after today is scheduled (shared/numbers/scheduled.js), as in recordGift
  "external_id"];   // IMPORT-13: the old system's gift ID, so the same ID resent is the same gift
const RESTRICTED = ["program_restricted", "capital", "time_restricted"];

function refuse(o) {
  if (!o.importId) return "every gift in a batch carries its import run";
  if (o.conflict !== "idempotency" || !o.idempotencyKey) return "a batch gift is keyed by its idempotency key";
  if (o.post !== false) return "a batch gift is not posted to the ledger";
  if (o.applyInstallment !== false && !["open", "both", "near"].includes(o.applyInstallment)) return "a batch gift names its instalment or none";
  if (o.extras || o.peerFundraiserId || o.recurring || o.liveRead) return "extras, fundraiser pages, recurring and live reads go through recordGift";
  if (!(o.undated === true && (o.date == null || o.date === "")) && (o.date == null || o.date === "")) return "a gift needs a date";
  return null;
}

// recordGifts(list, deps) → [{ giftId, duplicate, fundId }] in the order given.
async function recordGifts(list, deps) {
  const { query, run, ensureOrgLedger, onPledgeSettled, applyGiftAsMembershipRenewal, orgToday, orgTz, GIFT_METHOD_UNKNOWN } = deps;
  if (!list.length) return [];
  const orgId = list[0].orgId;
  for (const o of list) {
    const why = o.orgId !== orgId ? "one org a batch" : refuse(o);
    if (why) throw new Error(`recordGifts: ${why}`);
  }
  const today = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK
  const asleepOn = await require("../orgs/asleep").asleepOn(query, orgId);   // FIX-203, as recordGift

  // Rule 1 — a fund and a method, always (recordGift's two cases, read once)
  // FIX-170: a fund that was merged away is the one it was merged into, and none is merged until this batch is saved
  if (require("../db/query").inAmbientTransaction()) await KEPT.holdFor(query, orgId);
  const away = list.some(o => o.fundId || o.campaignId) ? await KEPT.awayMap(query, orgId) : new Map();
  if (away.size) list = list.map(o => (away.has(o.fundId) ? { ...o, fundId: away.get(o.fundId) } : o));
  // FIX-124: a gift that only says its campaign's name is given its ID, by the lookup every door uses. Its words stay as the file had them.
  const named = list.some(o => o.campaign && !o.campaignId) ? await require("./campaignByName").resolver(query, orgId) : null;
  const campaignOf = o => (o.campaignId ? away.get(o.campaignId) || o.campaignId : (named && o.campaign && named(o.campaign)) || null);
  const asked = [...new Set(list.map(o => o.fundId).filter(Boolean))];
  const okFunds = new Set(asked.length ? (await query("SELECT id FROM fin_funds WHERE org_id=? AND id = ANY(?)", [orgId, asked])).map(r => r.id) : []);
  for (const f of asked) if (!okFunds.has(f)) console.error(`[gift] refused a fund id that is not this org's: ${f}`);
  const pledged = [...new Set(list.filter(o => o.pledgeId && !o.fundId).map(o => o.pledgeId))];
  const awardFund = new Map(pledged.length ? (await query(
    `SELECT award_pledge_id, fund_id FROM grants WHERE org_id=? AND award_pledge_id = ANY(?) AND fund_id IS NOT NULL AND restriction = ANY(?)`,
    [orgId, pledged, RESTRICTED])).map(r => [r.award_pledge_id, r.fund_id]) : []);
  let general;
  const unrestricted = async () => (general !== undefined ? general : (general = (await ensureOrgLedger(orgId, { heal: true })).genFundId || null));

  const rows = [];
  for (const o of list) {
    const undated = o.undated === true && (o.date == null || o.date === "");
    const date = undated ? null : o.date;
    let fundId = o.fundId || null;
    const fundRefused = !!fundId && !okFunds.has(fundId);
    if (fundRefused) fundId = null;
    if (!fundId && !fundRefused && o.pledgeId) fundId = awardFund.get(o.pledgeId) || null;
    if (!fundId && !fundRefused && o.defaultFund !== false) fundId = await unrestricted();
    const amount = round2(o.amount);
    const paymentMethod = String(o.paymentMethod || "").trim() || GIFT_METHOD_UNKNOWN;
    rows.push({ o, id: o.giftId || newId("g"), amount, date, undated, fundId, paymentMethod, campaignId: campaignOf(o),
      type: require("./giftTypeStored").storedGiftType(o.type, paymentMethod),   // FIX-130: recordGift's own rule
      asleep: asleepOn(date), oldHistory: undated || ((o.history === true || asleepOn(date)) && HISTORY.isOldHistory(date, o.today || today)) });
  }

  // the gifts, one statement; a key already here is a duplicate, written once only
  const vals = rows.flatMap(r => [r.id, orgId, r.o.donorId, r.amount, r.date, r.type, r.o.campaign || "", r.o.notes || "", r.fundId,
    r.paymentMethod, r.o.pledgeId || null, r.o.idempotencyKey, r.o.actorId || null, r.o.actorName || null, r.o.importId, r.o.eventId || null,
    r.o.giftType || null,
    // recordGift's own rule: deductible is what was paid over the value received, never below zero
    r.o.quidProQuoValue != null ? round2(Math.max(0, r.amount - Number(r.o.quidProQuoValue))) : null,
    r.o.quidProQuoValue != null ? String(r.o.quidProQuoDesc || "").slice(0, 300) : null,
    r.o.quidProQuoValue != null ? round2(Number(r.o.quidProQuoValue)) : null,
    r.campaignId,
    r.date ? require("../../shared/numbers/scheduled").scheduledOn(r.date, r.o.today || today) : null,
    r.o.externalId ? String(r.o.externalId).slice(0, 200) : null]);
  const made = new Set((await SIG.together(async () => { const ins = await query(
    `INSERT INTO gifts (${COLS.join(",")}) VALUES ${rows.map(() => "(" + COLS.map(() => "?").join(",") + ")").join(",")}
     ON CONFLICT DO NOTHING RETURNING id`, vals);
    const by = new Map();   // each gift's signal names who recorded it
    const of = new Map(rows.map(r => [r.id, r.o]));
    for (const { id } of ins) { const o = of.get(id), k = o.actorId || "system:gifts"; (by.get(k) || by.set(k, { who: { id: k, name: o.actorName || null }, ids: [] }).get(k)).ids.push(id); }
    for (const { who, ids } of by.values()) await SIG.tell(orgId, "gift.recorded", ids, who);
    return ins; })).map(r => r.id));   // IMPORT-13: the same key, or a gift ID already here, is a duplicate
  const kept = rows.filter(r => made.has(r.id));
  if (kept.length) {
    const people = [...new Set(kept.map(r => r.o.donorId))];
    // the rollup, once per person (recordGift's person_types rule and donorSummary.js)
    await run(
      `UPDATE donors
          SET person_types = CASE
                WHEN person_types IS NULL THEN '["donor"]'::jsonb
                WHEN person_types @> '["donor"]'::jsonb THEN person_types
                ELSE (person_types - 'other') || '["donor"]'::jsonb
              END,
              updated_at = NOW()
        WHERE org_id = ? AND id = ANY(?)`, [orgId, people]);
    await require("../../shared/numbers/donorTotals").recomputeStoredTotals(run, orgId, people);   // NUMBERS-6: the one writer
    // Rule 2 — one timeline line a gift, linked, with no copy of the amount
    const lines = kept.filter(r => r.o.timeline !== false);
    if (lines.length) {
      await run(`INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name,gift_id,metadata)
                 VALUES ${lines.map(() => "(?,?,?,?,?,?,?,?,?,?)").join(",")}`,
        lines.flatMap(r => [newId("int"), orgId, r.o.donorId, "gift", String(r.o.timelineNote || r.o.notes || "").slice(0, 2000), r.date,
          r.o.actorId || null, r.o.actorName || null, r.id, r.o.source ? JSON.stringify({ via: r.o.source }) : null]));
    }
    // a pledge it paid toward, settled once each (recordGift's `else if (o.pledgeId)`)
    for (const pid of new Set(kept.map(r => r.o.pledgeId).filter(Boolean))) {
      await onPledgeSettled(orgId, pid).catch(e => console.error("[pledge] settle:", e.message));
    }
    // FIX-269: a gift that names no pledge pays the open one it matches, before it can renew a membership
    const paying = kept.filter(r => r.o.applyInstallment && !r.o.pledgeId && !r.undated);
    const finishes = new Map();   // the gift that finished a pledge -> that pledge
    const paidOn = paying.length ? await require("../core/pledgePaid").payOpen({ query, run }, { orgId, today: paying[0].o.today || today, which: paying[0].o.applyInstallment,
      exceptImport: paying[0].o.importId, gifts: paying.map(r => ({ part: r.o.pledgePart || null, which: r.o.applyInstallment, giftId: r.id, donorId: r.o.donorId, cents: Math.round(r.amount * 100), date: r.date })) }) : new Map();
    if (paidOn.size) {
      const done = await require("../core/pledgePaid").finished({ query }, orgId, [...new Set([...paidOn.values()].map(p => p.pledgeId))]);
      const thank = new Set(kept.filter(r => paidOn.has(r.id) && !r.oldHistory && r.o.alreadyThanked !== true).map(r => paidOn.get(r.id).pledgeId));
      // its letter says the whole pledge: one draft each, written with the thank-yous (outreach/handlers/thankYouDraft.js), and none for an old gift or when she said they were thanked
      for (const p of done) if (thank.has(p.id)) finishes.set(p.giftId, p.id);
    }
    // BUILD-101: a dated gift from someone whose membership is due may be the renewal;
    // asked only of the people who hold a membership at all
    const members = new Set(await query(
      `SELECT DISTINCT donor_id FROM memberships WHERE org_id=? AND donor_id = ANY(?) AND status IN ('active','grace')`, [orgId, people])
      .then(rs => rs.map(r => r.donor_id)).catch(() => []));
    const renewed = new Set();
    for (const r of kept) {
      if (r.undated || !members.has(r.o.donorId) || paidOn.has(r.id) || r.o.membershipRenewal === false) continue;
      const m = await applyGiftAsMembershipRenewal({ orgId, donorId: r.o.donorId, giftId: r.id, amount: r.amount, actorId: r.o.actorId || null, actorName: r.o.actorName || null })
        .catch(e => { console.error("[membership] renewal auto-apply:", e.message); return null; });
      if (m) renewed.add(r.id);
    }
    // JOBS-1 — each gift's event, with the facts read once per person, ready, then relayed
    const facts = new Map((await query(
      `SELECT d.id, d.gift_count, d.stage, d.status, d.stripe_subscription_status,
              (SELECT COUNT(*)::int FROM gifts x WHERE x.org_id = d.org_id AND x.donor_id = d.id AND NOT (x.id = ANY(?))
                  AND (x.notes ILIKE '%recurring%' OR x.type = 'recurring')) AS prior_recurring_noted,
              (SELECT COUNT(*)::int FROM gifts x WHERE x.org_id = d.org_id AND x.donor_id = d.id AND NOT (x.id = ANY(?)) AND x.amount > 0
                  AND (x.recurring_subscription_id IS NOT NULL OR x.type = 'recurring')) AS prior_recurring
         FROM donors d WHERE d.org_id = ? AND d.id = ANY(?)`, [kept.map(r => r.id), kept.map(r => r.id), orgId, people])).map(f => [f.id, f]));
    const evs = kept.map(r => {
      const f = facts.get(r.o.donorId) || {};
      return OUTBOX.rowFor(orgId, "gift.recorded", {
        giftId: r.id, donorId: r.o.donorId, amount: r.amount, cents: Math.round(r.amount * 100), fundId: r.fundId, campaignId: r.campaignId,
        importId: r.o.importId, type: r.type, recurring: false, recurringSubscriptionId: null, fundName: r.o.fundName || null,
        source: r.o.source || null, door: r.o.door || "gift_form", history: r.o.history === true, oldHistory: r.oldHistory, asleep: r.asleep,
        thankedElsewhere: r.o.alreadyThanked === true, fromImport: true, thankYou: r.o.thankYou !== false, afterChange: r.o.afterChange !== false,
        thread: null, tribute: null, armedSequences: null, armedJourneys: null,
        giftCount: f.gift_count != null ? Number(f.gift_count) : null, status: f.status || null, stage: f.stage || null,
        subscriptionStatus: f.stripe_subscription_status || null, priorRecurringNoted: f.prior_recurring_noted ?? null,
        priorRecurring: f.prior_recurring ?? null, appliedInstallment: paidOn.has(r.id), ...(finishes.has(r.id) ? { finishesPledge: finishes.get(r.id) } : {}), appliedMembership: renewed.has(r.id),
      }, { donorIds: [r.o.donorId], ready: true, actor: r.o.actorId ? { id: r.o.actorId, name: r.o.actorName } : null });
    });
    await run(`INSERT INTO events_outbox (id, org_id, type, payload, donor_ids, ready, created_by, created_by_name)
               SELECT e.id, e.org, e.type, e.payload::jsonb, ARRAY[e.donor], TRUE, e.by, e.by_name
                 FROM unnest(?::text[], ?::text[], ?::text[], ?::text[], ?::text[], ?::text[], ?::text[]) AS e(id, org, type, payload, donor, by, by_name)`,
      [evs.map(e => e.id), evs.map(e => e.orgId), evs.map(e => e.type), evs.map(e => e.payload), evs.map(e => e.donorIds[0]), evs.map(e => e.by), evs.map(e => e.byName)]);
    await OUTBOX.relay(evs.map(e => e.id)).catch(e => console.error("[gift] relay (the sweep will):", e.message));
  }
  return rows.map(r => ({ giftId: made.has(r.id) ? r.id : null, duplicate: !made.has(r.id), fundId: r.fundId }));
}

module.exports = { recordGifts };
