// server/connections/apiSameGift.js · FIX-110. A GIFT ANOTHER TOOL SENDS IS CHECKED AGAINST WHAT'S ALREADY HERE.
//
// POST /api/v1/gifts (server/org/integrations.js) wrote every gift it was sent, so one typed by hand and then sent by Zapier
// counted twice. It now asks the one rule every other door asks (sameGift.js). A match becomes a "Same gift?" question,
// door 'api', and no gift.
//
//   take     one gift from one key. One answer: the gift was added, it was added before, Steward asked, the reference is
//            another gift's, or the check failed and nothing was written.
//   same/two what the two answers do (sameGiftAnswers.js, door 'api').
//   facts    what the Connections cards and Home say: how many wait, and which one card they show on.
//
// A REFERENCE is the caller's own name for one payment. `paymentId` is kept on the gift as api:<key>:<id>; `idempotencyKey` stays
// in its own column. Both are looked for here, on gifts and on questions, before anything is written. A gift sent with neither
// is asked about under its own facts (api-none:...), so sending it again adds no second question.
// Two gifts from one key with different references are two gifts, and are never asked about against each other. A gift that
// carries no reference can't say so, and is.
// One organization's gifts from tools go in one at a time (the lock below): ten copies at once are one gift or one question.
"use strict";
const { findSameGifts, sameGiftSentence } = require("./sameGift");
const { withAdvisoryLock } = require("../../db");
const { newId } = require("../shared/newId");
const { LIVE, centsOf } = require("../../shared/numbers/money");
const { storedCents } = require("../money/cents");

const parse = v => (typeof v === "string" ? JSON.parse(v) : v) || {};
const ASKED = "This looks like a gift Steward already has, so nothing was added. Someone at the organization will answer in Settings, Connections.";
const USED = "That reference was already used for a different gift. Send a new one.";
const UNCHECKED = "Steward couldn't check this gift against the ones it has, so nothing was added. Send it again in a minute.";
const gone = { status: 409, body: { error: "cannot_be_the_same", message: "That gift was deleted, or it is already matched to another payment from here. Choose Two gifts to bring this one in." } };

let ctx = null;
const mount = c => { ctx = c; };   // server/org/integrations.js, at boot

const actorOf = key => ({ id: `system:api/${key.id}`, name: `API key: ${key.name}` });
const prefixOf = keyId => `api:${keyId}:`;
// The ids this gift goes by. The first is what its question is filed under.
function idsOf(keyId, g) {
  const ids = [g.paymentId && prefixOf(keyId) + g.paymentId, g.idempotencyKey && `${prefixOf(keyId)}#${g.idempotencyKey}`].filter(Boolean);
  return ids.length ? ids : [`api-none:${keyId}:${g.personId}:${g.cents}:${g.date}`];
}
const out = g => (g ? { id: g.id, personId: g.donor_id, amount: storedCents(g.amount) / 100, date: g.date } : null);
const used = { status: 409, body: { error: "reference_used", message: USED } };
const asked = questionId => ({ status: 202, body: { data: null, question: true, message: ASKED }, questionId });
const again = gift => ({ status: 200, body: { data: out(gift), duplicate: true } });

// What was done with this reference before, as an answer, or null when it is new.
async function before(orgId, keyId, g) {
  const ids = idsOf(keyId, g), { query } = ctx;
  const gifts = await query(
    `SELECT id, donor_id, amount, LEFT(date, 10) AS date, external_id, also_external_ids FROM gifts
      WHERE org_id = ? AND (idempotency_key = ? OR external_id = ANY(?::text[]) OR also_external_ids @> ANY(?::jsonb[]))`,
    [orgId, g.idempotencyKey || null, ids, ids.map(i => JSON.stringify([i]))]);
  const questions = await query(
    `SELECT id, external_key, donor_id, amount_cents, occurred_at, status, existing_gift_id, candidate FROM gift_duplicate_questions
      WHERE org_id = ? AND door = 'api' AND external_key = ANY(?::text[])`, [orgId, ids]);
  for (const q of questions) {
    // Against what was sent, not what is on file: the gift that is here may be dated a day apart, and she may have edited it.
    if (![q.donor_id, parse(q.candidate).personId].includes(g.personId) || centsOf({ cents: q.amount_cents }) !== g.cents || q.occurred_at !== g.date) return used;
    if (q.status === "open") return asked(q.id);
  }
  if (questions.length) {
    const q = questions[0];
    const gift = q.status === "same_gift" ? (await query("SELECT id, donor_id, amount, LEFT(date, 10) AS date FROM gifts WHERE id = ? AND org_id = ?", [q.existing_gift_id, orgId]))[0] : gifts[0];
    return again(gift);
  }
  if (!gifts.length) return null;
  const has = x => [x.external_id, ...(x.also_external_ids || [])].filter(Boolean);
  const wrong = x => x.donor_id !== g.personId || storedCents(x.amount) !== g.cents || x.date !== g.date
    // the same order number on another payment of theirs is another gift
    || (g.paymentId && !has(x).includes(ids[0]) && has(x).some(i => i.startsWith(prefixOf(keyId)) && !i.startsWith(prefixOf(keyId) + "#")));
  return gifts.length > 1 || wrong(gifts[0]) ? used : again(gifts[0]);
}

// g: { personId, cents, date, paymentId, idempotencyKey, feeCents (null: nobody said), fundId, type, campaign, notes, paymentMethod }.
// `person` is the live record { id, name, email }. The caller has checked every value.
async function take({ orgId, key, person, g }) {
  return withAdvisoryLock(`api-gift:${orgId}`, async () => {
    const who = actorOf(key), ids = idsOf(key.id, g), hasRef = !!(g.paymentId || g.idempotencyKey);
    try {
      const had = await before(orgId, key.id, g);
      if (had) return had;
      const row = { donorId: person.id, donorEmail: person.email, donorName: person.name, amountCents: g.cents, occurredAt: g.date };
      const gift = (await findSameGifts(ctx.query, orgId, [row], hasRef
        ? { keyPrefix: prefixOf(key.id), ours: h => h.created_by === who.id && !!h.idempotency_key } : {})).get(0);
      if (gift) {
        const id = newId("gdq");
        await ctx.run(`INSERT INTO gift_duplicate_questions (id, org_id, source_id, door, external_key, donor_id, amount_cents, occurred_at, existing_gift_id, existing_source_id,
                                                             sentence, candidate, created_by, created_by_name)
                       VALUES (?,?,NULL,'api',?,?,?,?,?,?,?,?::jsonb,?,?)`,
          [id, orgId, ids[0], person.id, g.cents, g.date, gift.id, gift.src_id || null, sameGiftSentence(g.cents, gift, g.date),
            JSON.stringify({ ...g, donorName: person.name || null, donorEmail: person.email || null, key: { id: key.id, name: key.name } }), who.id, who.name]);
        return asked(id);
      }
    } catch (e) {
      // A gift is never added unchecked: the tool sends it again.
      console.error(`[api] same-gift check, org=${orgId}:`, e.message);
      return { status: 503, body: { error: "not_checked", message: UNCHECKED } };
    }
    const w = await write(orgId, key, g, person.id);
    return w.gift ? { status: 201, body: { data: out(w.gift) } } : (await before(orgId, key.id, g)) || used;
  });
}

// The one write, for a gift that is new and for "Two gifts": by the key, never by the person who answered.
async function write(orgId, key, g, donorId, externalId = g.paymentId ? prefixOf(key.id) + g.paymentId : null) {
  const who = actorOf(key);
  let w;
  try {
    w = await ctx.recordGift({
      orgId, donorId, amount: g.cents / 100, date: g.date, type: g.type, campaign: g.campaign, notes: g.notes, fundId: g.fundId, paymentMethod: g.paymentMethod,
      idempotencyKey: g.idempotencyKey, externalId, conflict: externalId ? "external" : g.idempotencyKey ? "idempotency" : undefined,
      // GIVE-2: no fee sent is "nobody said", never a fee of nothing
      ...(g.feeCents == null ? {} : { processorFeeAmount: g.feeCents / 100, processorFeeSource: "provider" }),
      actorId: who.id, actorName: who.name, source: "public_api",
    });
  } catch (e) {
    if (e.code !== "23505") throw e;   // the other of its two references is on file: nothing was written
    return { gift: null };
  }
  if (!w.gift) return { gift: null };
  await ctx.emitWebhook(orgId, "gift.created", { giftId: w.gift.id, personId: donorId, amount: storedCents(w.gift.amount) / 100, date: w.gift.date }).catch(() => {});
  return w;
}

// "Same gift": the reference goes onto the gift that is here, and a fee nobody had said. What she typed stays.
async function same(_, { orgId, q, row }) {
  const ref = !q.external_key.startsWith("api-none:"), prefix = prefixOf(row.key.id), fee = row.feeCents == null ? null : row.feeCents / 100;
  const put = await ctx.query(
    `UPDATE gifts g SET external_id = CASE WHEN ? THEN COALESCE(g.external_id, ?) ELSE g.external_id END,
                        also_external_ids = CASE WHEN ? AND g.external_id IS NULL THEN g.also_external_ids ELSE COALESCE(g.also_external_ids, '[]'::jsonb) || ?::jsonb END,
                        processor_fee_amount = CASE WHEN g.processor_fee_source IS NULL AND ?::numeric IS NOT NULL THEN ?::numeric ELSE g.processor_fee_amount END,
                        processor_fee_source = CASE WHEN g.processor_fee_source IS NULL AND ?::numeric IS NOT NULL THEN 'provider' ELSE g.processor_fee_source END
      WHERE g.id = ? AND g.org_id = ? AND EXISTS (SELECT 1 FROM donors d WHERE d.id = g.donor_id AND d.org_id = g.org_id AND ${LIVE("d")})
        AND (NOT ? OR NOT (starts_with(COALESCE(g.external_id, ''), ?) OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(g.also_external_ids, '[]'::jsonb)) x WHERE starts_with(x, ?))))
      RETURNING g.id`,
    [ref, q.external_key, ref, JSON.stringify([q.external_key]), fee, fee, fee, q.existing_gift_id, orgId, ref, prefix, prefix]);
  return put.length ? { giftId: put[0].id } : gone;
}

// "Two gifts": the gift as it was sent, on the person it was sent for (or the record they were merged into since).
async function two(_, { orgId, q, row }) {
  const { live, trashed } = await require("../core/onlinePerson").planOwner(orgId, q.donor_id || row.personId);
  if (!live) return { status: 409, body: { error: "person_gone", message: trashed ? "This person is in Trash. Restore them first, then answer." : "The person this gift is for isn't in Steward any more, so it can't be added." } };
  const [fund] = row.fundId ? await ctx.query("SELECT id FROM fin_funds WHERE id = ? AND org_id = ?", [row.fundId, orgId]) : [];
  const w = await write(orgId, row.key, { ...row, fundId: fund ? fund.id : null }, live.id, row.paymentId || !row.idempotencyKey ? q.external_key : null);
  if (w.gift) return { giftId: w.gift.id };
  const [g] = await ctx.query("SELECT id FROM gifts WHERE org_id = ? AND (external_id = ? OR idempotency_key = ?)", [orgId, q.external_key, row.idempotencyKey || null]);
  return { giftId: g ? g.id : null, duplicate: true };
}

// The questions wait on ONE card: Zapier's when one of the organization's keys was ever used by Zapier, else API keys'.
async function facts(query, orgId) {
  const [r] = await query(
    `SELECT (SELECT COUNT(*)::int FROM gift_duplicate_questions WHERE org_id = ? AND door = 'api' AND status = 'open') AS n,
            (EXISTS (SELECT 1 FROM api_keys WHERE org_id = ? AND zapier_at IS NOT NULL)
              OR EXISTS (SELECT 1 FROM webhook_endpoints WHERE org_id = ? AND url ~* '^https?://([^/@]*[.])?zapier[.]com([:/]|$)')) AS zapier`, [orgId, orgId, orgId]);
  const n = r.n;
  return { questions: n, card: r.zapier ? "zapier" : "api", label: r.zapier ? "Zapier" : "API keys", words: n ? `Needs you · ${n.toLocaleString("en-US")} ${n === 1 ? "question" : "questions"}` : null };
}

module.exports = { mount, take, same, two, facts };
