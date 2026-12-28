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
// A REFERENCE is the caller's own name for one payment, and belongs to the key that sent it: `paymentId` is kept as
// api:<key>:<id> and `idempotencyKey` as api:<key>:#<key>, so two tools may both have an order 1001. Both are looked for, on
// gifts and on questions, before anything is written, and whichever one was missing is added to what it found. What is
// compared is what was SENT (gifts.api_sent, the question's candidate): she may have corrected the gift since. A gift sent
// with neither is asked about under its own facts (api-none:...), so sending it again adds no second question.
// Two gifts from one key with different references are two gifts, and are never asked about against each other. A gift that
// carries no reference can't say so, and is.
// One organization's gifts from tools go in one at a time: ten copies at once are one gift or one question. They wait in
// this process, without a connection (server/shared/inLine.js). FIX-139: and it asks and writes in one turn at the gate every
// other door uses (giftGate.js). Not free in time is `refused`: the tool sends it again.
"use strict";
const { findSameGifts, sameGiftSentence } = require("./sameGift");
const { withAdvisoryLock } = require("../../db");
const { inLine } = require("../shared/inLine");
const { gate, enter } = require("./giftGate");
const { newId } = require("../shared/newId");
const { LIVE } = require("../../shared/numbers/money");
const { storedCents } = require("../money/cents");

const parse = v => (typeof v === "string" ? JSON.parse(v) : v) || {};
const ASKED = "This looks like a gift Steward already has, so nothing was added. Someone at the organization will answer in Settings, Connections.";
const USED = "That reference was already used for a different gift. Send a new one.";
const UNCHECKED = "Steward couldn't check this gift against the ones it has, so nothing was added. Send it again in a minute.";
const gone = { status: 409, body: { error: "cannot_be_the_same", message: "That gift was deleted, or it is already matched to another payment from here. Choose Two gifts to bring this one in." } };

let ctx = null;
const mount = c => { ctx = c; };   // server/org/integrations.js, at boot

const MOST_CENTS = 2147483647;   // what the question's own amount_cents can hold; the exact cents are in its candidate
const WAIT_MS = 20000;
const refused = { status: 503, body: { error: "not_checked", message: UNCHECKED } };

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
const readGift = "id, donor_id, amount, LEFT(date, 10) AS date, external_id, also_external_ids, idempotency_key, created_by, api_sent";
const again = gift => ({ status: 200, body: { data: out(gift), duplicate: true } });

// The references a gift already carries. One written before FIX-110 has the bare order number and its key as its writer.
const refsOf = (keyId, x) => [x.external_id, ...(x.also_external_ids || []), x.idempotency_key && x.created_by === actorOf({ id: keyId }).id && !x.idempotency_key.startsWith(prefixOf(keyId))
  ? `${prefixOf(keyId)}#${x.idempotency_key}` : x.idempotency_key].filter(Boolean);
const giftsWith = (orgId, keyId, g, ids) => ctx.query(
  `SELECT ${readGift} FROM gifts WHERE org_id = ? AND (idempotency_key = ANY(?::text[]) OR external_id = ANY(?::text[]) OR also_external_ids @> ANY(?::jsonb[])
      OR (idempotency_key = ? AND created_by = ?))`, [orgId, ids, ids, ids.map(i => JSON.stringify([i])), g.idempotencyKey || null, actorOf({ id: keyId }).id]);

// An organization that replaced its key sends the same order again with the new one, and the page promises that is safe. So an
// order number from another of its keys is the same gift, but only for the same person, amount and day: two tools may both have
// an order 1001.
const fromAnotherKey = async (orgId, g) => (!g.idempotencyKey || g.paymentId ? null : (await ctx.query(
  `SELECT ${readGift} FROM gifts WHERE org_id = ? AND donor_id = ? AND created_by LIKE 'system:api/%'
      AND (idempotency_key = ? OR (idempotency_key LIKE 'api:%' AND RIGHT(idempotency_key, LENGTH(?::text) + 2) = ':#' || ?::text))
      AND COALESCE((api_sent->>'cents')::bigint, ROUND(amount * 100)) = ? AND COALESCE(api_sent->>'date', LEFT(date, 10)) = ?
    ORDER BY created_at, id LIMIT 1`, [orgId, g.personId, g.idempotencyKey, g.idempotencyKey, g.idempotencyKey, g.cents, g.date]))[0]);

// What was done with this reference before, as an answer, or null when it is new.
async function before(orgId, keyId, g) {
  const ids = idsOf(keyId, g), { query, run } = ctx, prefix = prefixOf(keyId);
  // The questions first: an answer writes the gift and then closes its question, so a closed one's gift is always seen.
  const questions = await query(
    `SELECT id, external_key, donor_id, status, existing_gift_id, candidate FROM gift_duplicate_questions
      WHERE org_id = ? AND door = 'api' AND (external_key = ANY(?::text[]) OR (candidate->'key'->>'id' = ? AND (candidate->>'paymentId' = ? OR candidate->>'idempotencyKey' = ?)))`,
    [orgId, ids, keyId, g.paymentId || null, g.idempotencyKey || null]);
  const gifts = await giftsWith(orgId, keyId, g, ids);
  if (!questions.length && !gifts.length) { const first = await fromAnotherKey(orgId, g); return first ? again(first) : null; }
  if (questions.length > 1 || gifts.length > 1) return used;
  const [q] = questions, sent = q ? parse(q.candidate) : null;
  let [gift] = gifts;
  if (q) {
    // the same order number on another payment of theirs is another gift
    if (![q.donor_id, sent.personId].includes(g.personId) || sent.cents !== g.cents || sent.date !== g.date || (g.paymentId && sent.paymentId && g.paymentId !== sent.paymentId)) return used;
    if (q.status === "open") {
      // She answered a moment ago and the question isn't closed yet: Same gift put the reference on hers, Two gifts wrote the key's.
      if (gift) return gift.id === q.existing_gift_id || gift.created_by === actorOf({ id: keyId }).id ? again(gift) : used;
      if ((g.paymentId && !sent.paymentId) || (g.idempotencyKey && !sent.idempotencyKey))
        await run("UPDATE gift_duplicate_questions SET candidate = candidate || ?::jsonb WHERE id = ? AND org_id = ? AND status = 'open'",
          [JSON.stringify({ paymentId: sent.paymentId || g.paymentId || null, idempotencyKey: sent.idempotencyKey || g.idempotencyKey || null }), q.id, orgId]);
      return asked(q.id);
    }
    if (q.status === "same_gift") {
      if (gift && gift.id !== q.existing_gift_id) return used;
      gift = gift || (await query(`SELECT ${readGift} FROM gifts WHERE id = ? AND org_id = ?`, [q.existing_gift_id, orgId]))[0];
    }
  } else {
    const was = parse(gift.api_sent), known = was.cents != null;
    // Written before what was sent was kept: she may have corrected it, so the same person is the same gift, as it always was.
    if (![gift.donor_id, was.personId].includes(g.personId) || (known && (was.cents !== g.cents || was.date !== g.date))) return used;
    if (g.paymentId && !refsOf(keyId, gift).includes(ids[0]) && refsOf(keyId, gift).some(i => i.startsWith(prefix) && !i.startsWith(prefix + "#"))) return used;
  }
  // A name for this payment that the gift didn't carry yet: sent alone next time, it still finds it.
  const missing = gift && (g.paymentId || g.idempotencyKey) ? ids.filter(i => !refsOf(keyId, gift).includes(i)) : [];
  if (missing.length) await run("UPDATE gifts SET also_external_ids = COALESCE(also_external_ids, '[]'::jsonb) || ?::jsonb WHERE id = ? AND org_id = ?", [JSON.stringify(missing), gift.id, orgId]);
  return again(gift);
}

// g: { personId, cents, date, paymentId, idempotencyKey, feeCents (null: nobody said), fundId, type, campaign, notes, paymentMethod }.
// `person` is the live record { id, name, email }. The caller has checked every value.
async function take(sent) {
  const r = await inLine(`api-gift:${sent.orgId}`, () => withAdvisoryLock(`api-gift:${sent.orgId}`, () => takeOne(sent)), { waitMs: WAIT_MS });
  return r.ran ? r.value : refused;
}
async function takeOne({ orgId, key, person, g }) {
  const who = actorOf(key), ids = idsOf(key.id, g), hasRef = !!(g.paymentId || g.idempotencyKey);
  let leave = null;
  try {
  try {
    const had = await before(orgId, key.id, g);
    if (had) return had;
    leave = await enter(orgId, g.cents, { must: true });
    const row = { donorId: person.id, donorEmail: person.email, donorName: person.name, amountCents: g.cents, occurredAt: g.date };
    const gift = (await findSameGifts(ctx.query, orgId, [row], hasRef
      ? { keyPrefix: prefixOf(key.id), ours: h => h.created_by === who.id && !!h.idempotency_key } : {})).get(0);
    if (gift) {
      const id = newId("gdq");
      await ctx.run(`INSERT INTO gift_duplicate_questions (id, org_id, source_id, door, external_key, donor_id, amount_cents, occurred_at, existing_gift_id, existing_source_id,
                                                           sentence, candidate, created_by, created_by_name)
                     VALUES (?,?,NULL,'api',?,?,?,?,?,?,?,?::jsonb,?,?)`,
        [id, orgId, ids[0], person.id, Math.min(g.cents, MOST_CENTS), g.date, gift.id, gift.src_id || null, sameGiftSentence(g.cents, gift, g.date),
          JSON.stringify({ ...g, donorName: person.name || null, donorEmail: person.email || null, key: { id: key.id, name: key.name } }), who.id, who.name]);
      return asked(id);
    }
  } catch (e) {
    // A gift is never added unchecked: the tool sends it again.
    console.error(`[api] same-gift check, org=${orgId}:`, e.message);
    return refused;
  }
  await require("../shared/raceHold").at(`gift-gap:api:${orgId}`);
  const w = await write(orgId, key, g, person.id, { onSaved: leave });
  return w.gift ? { status: 201, body: { data: out(w.gift) } } : (await before(orgId, key.id, g)) || used;
  } finally { if (leave) leave(); }
}

// The one write, for a gift that is new and for "Two gifts": by the key, never by the person who answered.
async function write(orgId, key, g, donorId, { externalId = g.paymentId ? prefixOf(key.id) + g.paymentId : null, onSaved } = {}) {
  const who = actorOf(key);
  let w;
  try {
    w = await ctx.recordGift({
      orgId, donorId, amount: g.cents / 100, date: g.date, type: g.type, campaign: g.campaign, notes: g.notes, fundId: g.fundId, paymentMethod: g.paymentMethod,
      idempotencyKey: g.idempotencyKey ? `${prefixOf(key.id)}#${g.idempotencyKey}` : null, externalId, conflict: externalId ? "external" : g.idempotencyKey ? "idempotency" : undefined,
      // GIVE-2: no fee sent is "nobody said", never a fee of nothing
      ...(g.feeCents == null ? {} : { processorFeeAmount: g.feeCents / 100, processorFeeSource: "provider" }),
      actorId: who.id, actorName: who.name, source: "public_api", onSaved,
    });
  } catch (e) {
    if (e.code !== "23505") throw e;   // the other of its two references is on file: nothing was written
    return { gift: null };
  }
  if (!w.gift) return { gift: null };
  await ctx.run("UPDATE gifts SET api_sent = ?::jsonb WHERE id = ? AND org_id = ?", [JSON.stringify({ personId: g.personId, cents: g.cents, date: g.date }), w.gift.id, orgId]);
  await ctx.emitWebhook(orgId, "gift.created", { giftId: w.gift.id, personId: donorId, amount: storedCents(w.gift.amount) / 100, date: w.gift.date }).catch(() => {});
  return w;
}

// "Same gift": every reference it was sent with goes onto the gift that is here, and a fee nobody had said. What she typed stays.
async function same(_, { orgId, q, row }) {
  const ids = idsOf(row.key.id, row), ref = !!(row.paymentId || row.idempotencyKey), prefix = prefixOf(row.key.id), fee = row.feeCents == null ? null : row.feeCents / 100;
  const put = await ctx.query(
    `UPDATE gifts g SET external_id = CASE WHEN ? THEN COALESCE(g.external_id, ?) ELSE g.external_id END,
                        also_external_ids = COALESCE(g.also_external_ids, '[]'::jsonb) || CASE WHEN ? AND g.external_id IS NULL THEN ?::jsonb ELSE ?::jsonb END,
                        processor_fee_amount = CASE WHEN g.processor_fee_source IS NULL AND ?::numeric IS NOT NULL THEN ?::numeric ELSE g.processor_fee_amount END,
                        processor_fee_source = CASE WHEN g.processor_fee_source IS NULL AND ?::numeric IS NOT NULL THEN 'provider' ELSE g.processor_fee_source END
      WHERE g.id = ? AND g.org_id = ? AND EXISTS (SELECT 1 FROM donors d WHERE d.id = g.donor_id AND d.org_id = g.org_id AND ${LIVE("d")})
        AND (NOT ? OR NOT (starts_with(COALESCE(g.external_id, ''), ?) OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(g.also_external_ids, '[]'::jsonb)) x WHERE starts_with(x, ?))))
      RETURNING g.id`,
    [ref, ids[0], ref, JSON.stringify(ids.slice(1)), JSON.stringify(ids), fee, fee, fee, q.existing_gift_id, orgId, ref, prefix, prefix]);
  return put.length ? { giftId: put[0].id } : gone;
}

// "Two gifts": the gift as it was sent, on the person it was sent for (or the record they were merged into since).
async function two(_, { orgId, q, row }) {
  const { live, trashed } = await require("../core/onlinePerson").planOwner(orgId, q.donor_id || row.personId);
  if (!live) return { status: 409, body: { error: "person_gone", message: trashed ? "This person is in Trash. Restore them first, then answer." : "The person this gift is for isn't in Steward any more, so it can't be added." } };
  const [fund] = row.fundId ? await ctx.query("SELECT id FROM fin_funds WHERE id = ? AND org_id = ?", [row.fundId, orgId]) : [];
  const w = await gate(orgId, row.cents, leave => write(orgId, row.key, { ...row, fundId: fund ? fund.id : null }, live.id, { externalId: row.paymentId || !row.idempotencyKey ? q.external_key : null, onSaved: leave }));
  if (w.gift) return { giftId: w.gift.id };
  // Not written: this payment is a gift already (an answer that stopped half way), or something is wrong. Another gift is never
  // the answer: she would think the money was in.
  const [mine] = await giftsWith(orgId, row.key.id, row, idsOf(row.key.id, row));
  return mine && mine.created_by === actorOf(row.key).id && [live.id, row.personId].includes(mine.donor_id) ? { giftId: mine.id, duplicate: true }
    : { status: 409, body: { error: "not_added", message: "Steward couldn't add this gift, so nothing changed. Try again in a minute." } };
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
