// server/connections/sameGiftAnswers.js · CONNECT-5. "SAME GIFT?", ITS LIST AND ITS TWO ANSWERS, WHATEVER ASKED IT.
//
// A giving source, a file import or a donation through Steward's own pages can each ask (server/connections/sameGift.js
// is the rule, gift_duplicate_questions the list). The routes are in server/give/sources.js; this is what they do:
//   Same gift   the payment's id goes onto the gift that is here, so the question never returns, and anything the
//               provider has given back on it is recorded on that one gift.
//   Two gifts   the payment is written through recordGift, exactly as its own door would have, then the same for a refund.
// `door` is null for a giving source, 'file' for an import, 'stripe' for the giving pages (stripeSameGift.js), 'api' for a
// gift another tool sent with an API key (apiSameGift.js).
// FIX-139: "Two gifts" always writes, and writes at the gate (giftGate.js), so the next door to ask sees it.
"use strict";
const MISSED = require("../core/missedStep");
const { refundGift } = require("./sourceRefunds");
const { gate, fileTurn, GateBusy, WAIT_MS } = require("./giftGate");
const { giftsByKey } = require("../core/giftsByKey");
const { giftsNow } = require("../core/importedGift");
const { unfinished } = require("../money/finishGift");
const { BUSY } = require("../shared/requestLimits");
const { CAMPAIGN } = require("../shared/followMerges");
const { centsOf } = require("../../shared/numbers/money");

const parse = v => (typeof v === "string" ? JSON.parse(v) : v) || {};
const DOOR = { file: { name: "a file you imported", label: "the file you imported" }, stripe: { name: "your giving pages", label: "Stripe" },
  api: { name: "Zapier or an API key", label: "the tool that sent it" } };
// What the product that owns a door does itself: 'stripe' -> { same, two }; 'file' -> { stands, said, finish }, is that import still in place,
// the rest of what the row said about its gift, and the last steps of a gift that was stopped before them.
const DOORS = new Map();
const registerDoor = (door, answers) => DOORS.set(door, answers);

// `sources` is the org's giving sources (Money's table, read by the route).
async function listQuestions(query, orgId, sources) {
  const named = new Map(sources.map(s => [s.id, s.display_name || s.provider]));
  const rows = await query(
    `SELECT q.*, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name
       FROM gift_duplicate_questions q
       LEFT JOIN donors d ON d.id = q.donor_id AND d.org_id = q.org_id
      WHERE q.org_id = ? AND q.status = 'open'
      ORDER BY q.created_at ASC, q.id ASC`, [orgId]);
  return rows.map(r => ({
    id: r.id, key: r.external_key, sentence: r.sentence,
    donorId: r.donor_id, donorName: r.donor_name || null,
    amountCents: centsOf({ cents: (r.door === "api" && parse(r.candidate).cents) || r.amount_cents }), occurredAt: r.occurred_at,
    sourceId: r.source_id, door: r.door || null, importId: r.import_id || null,
    sourceName: r.door ? (DOOR[r.door] || {}).name || r.door : named.get(r.source_id) || null,
    existingGiftId: r.existing_gift_id, existingSourceId: r.existing_source_id,
    existingSourceName: named.get(r.existing_source_id) || null,
    // SQUARE-1: who the provider says paid, so the answer can be given from the screen.
    payer: (c => c.donorName || c.donorEmail || null)(parse(r.candidate)),
    createdAt: r.created_at,
  }));
}

const gone = { status: 409, body: { error: "cannot_be_the_same",
  message: "That gift was deleted, or it is already matched to another payment from here. Choose Two gifts to bring this one in." } };

// ctx: query, run, recordGift, resolveSourceDonor, orgToday, orgTz, and what refundGift needs.
async function answer(ctx, { orgId, id, how, who }) {
  return ctx.withAdvisoryLock(`same-gift:${orgId}:${id}`, async () => {
    const [q] = await ctx.query("SELECT * FROM gift_duplicate_questions WHERE id=? AND org_id=?", [id, orgId]);
    if (!q) return { status: 404, body: { error: "question not found" } };
    if (q.status !== "open") return { status: 409, body: { error: "already_answered", status: q.status } };
    const [source] = q.door ? [null] : [await ctx.loadGivingSource(orgId, q.source_id)];
    if (!q.door && !source && how === "two") return { status: 404, body: { error: "source not found" } };
    const row = parse(q.candidate), provider = String(q.external_key).split(":")[0];
    // FIX-283: somebody erased while this waited. Nothing here names them any more, so nobody is looked for or made: it is their gift.
    q.erased = !!q.donor_id && !!(await require("../erasure/erased").erasedAt(orgId, q.donor_id));
    const own = DOORS.get(q.door);
    const done = how === "same" ? await (own && own.same ? own.same(ctx, { orgId, q, row, who }) : same(ctx, { orgId, q, provider }))
      : await (own && own.two ? own.two(ctx, { orgId, q, row, who }) : q.door === "file" ? twoFromFile(ctx, { orgId, q, row, who }) : twoFromSource(ctx, { orgId, q, row, source, who }));
    if (done.status) return done;
    const status = how === "same" ? "same_gift" : "kept_both";
    await ctx.run("UPDATE gift_duplicate_questions SET status=?, resolved_at=NOW(), resolved_by=?, resolved_by_name=? WHERE id=? AND org_id=?",
      [status, who.id, who.name, q.id, orgId]);
    // What was given back while the question waited, on the one gift it turned out to be.
    let refunded = null;
    if (row.refund && done.giftId)
      refunded = await refundGift(ctx, { orgId, giftId: done.giftId, paymentId: q.external_key.slice(provider.length + 1), group: { refunds: {}, total: 0, ...row.refund }, provider,
        label: source ? source.display_name || source.provider : DOOR[q.door].label, who, day: ctx.orgToday(await ctx.orgTz(orgId)) });   // ORG_TZ_SEAM_OK
    // FIX-273: it may be the monthly gift a step says didn't arrive. Last, and the answer stands without it: the next read asks again.
    if (source && done.giftId) await planPaid(ctx, { orgId, q, row, source, giftId: done.giftId }).catch(e => console.error("[same-gift] plan:", q.id, e.message));
    return { status: 200, body: { ok: true, status, giftId: done.giftId, ...(how === "two" ? { duplicate: !!done.duplicate } : {}), ...(refunded && refunded.recorded.length ? { refundedCents: refunded.cents } : {}) } };
  });
}

async function planPaid(ctx, { orgId, q, row, source, giftId }) {
  const seen = await MISSED.tie(ctx.query, orgId, source.id, [{ giftId, ref: row.recurringRef || null, cents: q.amount_cents, on: String(q.occurred_at).slice(0, 10) }]);
  await MISSED.planPaid(ctx.query, orgId, source, seen, ctx.orgToday(await ctx.orgTz(orgId)));   // ORG_TZ_SEAM_OK
}

// SQUARE-1: the payment's id goes onto the gift she typed, which keeps its fund, note and pledge. A gift with no id of
// its own takes it as its id, so a later refund of that payment finds it. One gift is one payment of one source: a
// second payment, or a gift deleted since, is refused, or that money would be nowhere. A file's row never becomes a
// gift's own id: the next payment that really is this gift has to be able to take it.
// CONNECT-5: and the gift is that source's now (giving_source_id), unless it came in another way: a person who typed a
// year of Square payments and matched them all had a Square card saying nothing had come through it.
async function same(ctx, { orgId, q, provider }) {
  const alsoOnly = q.door === "file";
  const put = await ctx.query(
    `UPDATE gifts SET external_id = CASE WHEN ? THEN external_id ELSE COALESCE(external_id, ?) END,
                      also_external_ids = CASE WHEN external_id IS NULL AND NOT ? THEN also_external_ids ELSE COALESCE(also_external_ids, '[]'::jsonb) || ?::jsonb END,
                      giving_source_id = CASE WHEN stripe_payment_id IS NULL THEN COALESCE(giving_source_id, ?) ELSE giving_source_id END
      WHERE id=? AND org_id=? AND COALESCE(external_id, '') NOT LIKE ? AND COALESCE(also_external_ids::text, '') NOT LIKE ? RETURNING id`,
    [alsoOnly, q.external_key, alsoOnly, JSON.stringify([q.external_key]), q.source_id || null, q.existing_gift_id, orgId, `${provider}:%`, `%"${provider}:%`]);
  return put.length ? { giftId: q.existing_gift_id } : gone;
}

// SQUARE-1: the gift lands where the read would have put it: the same person rule, and a payment from a first read is
// history (it does not post, and an old one starts nothing).
async function twoFromSource(ctx, { orgId, q, row, source, who }) {
  const firstRead = row.firstRead === true;
  const person = row.firstRead !== undefined && !q.erased
    ? await ctx.resolveSourceDonor(orgId, source, row, { actorId: who.id, actorName: who.name, summary: { nameCollisions: [], donorsCreated: 0 } }) : null;
  const w = await gate(orgId, q.amount_cents, leave => ctx.recordGift({
    orgId, donorId: person ? person.id : q.donor_id, amount: centsOf({ cents: q.amount_cents }) / 100, date: q.occurred_at, type: "cash",
    notes: row.memo || "", fundId: row.fundId || (row.fundSaid ? null : source.default_fund_id) || null, defaultFund: false, campaign: row.campaign || "", campaignId: row.campaignId || null, paymentMethod: source.display_name,
    externalId: q.external_key, conflict: "external", givingSourceId: source.id, processorFeeAmount: (row.feeCents || 0) / 100,
    providerRecurringRef: row.recurringRef || null, post: !firstRead, history: firstRead, startsNothing: row.startsNothing === true, source: `giving-source:${source.provider}`,
    actorId: who.id, actorName: who.name, thankYou: true, onSaved: leave,
  }));
  return { giftId: w?.gift?.id || null, duplicate: w?.duplicate };
}

// The row as the import would have written it, in that import, so undoing the import takes it too.
// FIX-163: under a key, so a press that Steward stopped partway through and that is pressed again finishes the same gift. The
// spreadsheet reader's rows carry their own (sheet:<row>), which knownGifts.js looks for when the file comes in again.
// Then everything else the row said, by the import's own writers. If one of them fails the question stays open, for another press.
// A row can name somebody new, or start its event's auction, and so can the next question or a running import: one at a time, under
// the import's lock (import, then gate: giftGate.js). If an import keeps it, nothing is written, and Steward says it's busy.
async function twoFromFile(ctx, { orgId, q, row, who }) {
  const facts = row.facts || {}, names = row.credit || (facts.softCredits || []).length || facts.match || facts.auction || row.tribute;
  if (!names) return addFromFile(ctx, { orgId, q, row, who });
  try { return await fileTurn(orgId, () => addFromFile(ctx, { orgId, q, row, who }), { waitMs: WAIT_MS, must: true }); }
  catch (e) { if (e instanceof GateBusy) return { status: 503, body: { error: BUSY } }; throw e; }
}
async function addFromFile(ctx, { orgId, q, row, who }) {
  const [p] = await ctx.query("SELECT id FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL", [(row.args || {}).donorId || "", orgId]);
  const { stands, said, finish, received } = DOORS.get("file") || {};   // the import's own (server/imports/helpers.js)
  const args = { ...(row.args || {}) };
  if (args.campaignId && !(await ctx.query(`SELECT 1 FROM ${CAMPAIGN.things} WHERE id=? AND org_id=?`, [args.campaignId, orgId])).length) delete args.campaignId;   // FIX-124: deleted since; its words are looked up
  const key = args.idempotencyKey || `same-gift:${q.id}`, importId = stands && await stands(ctx.query, orgId, q.import_id) ? q.import_id : null;
  const w = await gate(orgId, q.amount_cents, async leave => ctx.recordGift({ ...args, idempotencyKey: key, conflict: args.conflict || "idempotency", onSaved: leave, orgId, donorId: p ? p.id : q.donor_id, importId,
    afterChange: undefined, actorId: who.id, actorName: who.name, ...(row.anonymous ? { anonymous: true } : {}) }));
  const giftId = w?.gift?.id || w?.giftId || (w?.duplicate && (await giftsByKey(ctx.query, orgId, [key])).get(key)) || null;
  // It was in already: the press before this one stopped, maybe before the gift's own last step (its pledge payment, its timeline line).
  if (giftId && w.duplicate) {
    const at = (await giftsNow(ctx.query, orgId, [giftId])).get(giftId) || {};
    const ev = (await unfinished(ctx.query, orgId, at.import_id, [giftId])).get(giftId), wrong = ev ? await finish(orgId, ev, { applyInstallment: args.applyInstallment !== false }) : [];
    if (wrong.length) throw new Error(wrong.join(" "));
  }
  if (giftId) await said(ctx, { orgId, q, row, giftId, importId, who });
  if (giftId && importId && received) await received({ orgId, importId, existingGiftId: q.existing_gift_id, cents: q.amount_cents, giftId, late: !!row.workId });
  if (giftId) await ctx.recalcDonorSummary(p ? p.id : q.donor_id, orgId);
  return { giftId, duplicate: w?.duplicate };
}

// "MATCH THEM ALL" (the preview of a first read, and the list on the card). One press answers many questions, each through
// answer() above, so the set matched is exactly what answering them one at a time would match. Only the payments the
// person was shown (`keys`) are touched: one that turns up later is still asked about. `two` are the ones set to Two gifts.
// Two at once: each holds its question's lock (a connection) while it works, and a request may hold five (POOL-2).
const MATCH_AT_ONCE = 2;
async function matchAll(ctx, { orgId, sourceId, keys, two = [], who }) {
  const open = await ctx.query(`SELECT id, external_key, amount_cents FROM gift_duplicate_questions WHERE org_id=? AND source_id=? AND status='open' AND external_key = ANY(?::text[])
    ORDER BY created_at, id`, [orgId, sourceId, keys]);
  const out = { matched: 0, added: 0, addedCents: 0, left: 0 }, apart = new Set(two);
  for (let i = 0; i < open.length; i += MATCH_AT_ONCE)
    await Promise.all(open.slice(i, i + MATCH_AT_ONCE).map(async q => {
      const how = apart.has(q.external_key) ? "two" : "same";
      const r = await answer(ctx, { orgId, id: q.id, how, who }).catch(e => { console.error(`[same-gift] org=${orgId}:`, e.message); return { status: 500 }; });
      if (r.status !== 200) out.left++; else if (how === "two") { if (!r.body.duplicate) { out.added++; out.addedCents += centsOf({ cents: q.amount_cents }); } } else out.matched++;
    }));
  return out;
}

module.exports = { listQuestions, answer, matchAll, registerDoor };
