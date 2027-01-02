// server/connections/sourceRefunds.js · CONNECT-5 item 2. MONEY A PROVIDER GAVE BACK REVERSES ITS OWN GIFT, ONCE.
//
// Before this a refund in PayPal, Zeffy, Stripe, Givebutter or Square was counted and named, and the gift stayed whole.
// Now each one is recorded as a person's "Record a refund" would be (server/donors/refundCore.js), on the gift that
// carries the payment's id, so a typed gift somebody matched with "Same gift" is the one gift it reverses.
//
// A provider says it in one of two ways, and an adapter hands back either, in `refunds` (fetchRows or fetchRefunds):
//   { paymentId, refundId, amountCents, occurredOn }   one refund, with an id of its own
//   { paymentId, totalCents, occurredOn }              how much of a payment has been given back so far (totalCents null:
//                                                      all of it, if no refund of it is known yet)
// and a row may carry `refundedCents` (normalizeRow), which is the second way. All of one payment's are read together.
//
// ONCE. gifts.source_refunds remembers what the provider has said and how much of it has been recorded:
//   { by: { <provider>: { refunds: { <refundId>: cents }, total } }, recorded, claimed: [<refund row id>] }
// What is still to record is the most any one provider says (max of its refunds' sum and its total) less `recorded`, so
// a refund read twice, read both ways, or told by two providers about one matched gift, is one refund. A gift paid
// through Steward's own Stripe is left out: its refund comes by the webhook. A refund a person already recorded by hand for the same cents is that refund, and is claimed. A refund a
// person undid stays counted in `recorded`, so the next check does not record it again.
"use strict";
const CORE = require("../donors/refundCore");
const { onFile } = require("../donors/refundOnce");
const { centsOf } = require("../../shared/numbers/money");

// Is a gift on the books? The books are Money's, so Money hands over the answer (server/boot/steps-4.js).
const books = { giftPosted: null };
const registerBooks = b => Object.assign(books, b);

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const whole = v => (Number.isInteger(v) && v > 0 ? v : 0);
const blank = () => ({ refunds: {}, total: 0, allIfNone: false, on: null });
const parse = v => (typeof v === "string" ? JSON.parse(v) : v) || null;

// One entry into a Map of payment id -> what the provider said about it.
function addRefund(groups, r) {
  const id = String((r && r.paymentId) || "").trim();
  if (!id) return;
  const g = groups.get(id) || blank(), on = ISO.test(String(r.occurredOn || "")) ? r.occurredOn : null;
  if (r.refundId) { if (whole(r.amountCents)) g.refunds[String(r.refundId)] = { cents: r.amountCents, on }; }
  else { if (r.totalCents == null) g.allIfNone = true; else g.total = Math.max(g.total, whole(r.totalCents)); if (on) g.on = on; }
  groups.set(id, g);
}
// What a page said: its own `refunds`, and each row the provider marks as given back.
function collectRefunds(groups, page, rows) {
  for (const r of (page && page.refunds) || []) addRefund(groups, r);
  for (const row of rows || []) {
    if (row.status === "refunded") addRefund(groups, { paymentId: row.externalId, totalCents: row.refundedCents || null });
    else if (row.status === "completed" && row.refundedCents) addRefund(groups, { paymentId: row.externalId, totalCents: row.refundedCents });
  }
}
const saysAnything = g => !!g && (g.allIfNone || g.total > 0 || Object.keys(g.refunds).length > 0);
// Two groups about one payment as one (a question holds one until it is answered).
function mergeGroups(a, b) {
  const x = a || blank(), y = b || blank();
  return { refunds: { ...x.refunds, ...y.refunds }, total: Math.max(x.total || 0, y.total || 0), allIfNone: !!(x.allIfNone || y.allIfNone), on: y.on || x.on || null };
}

// PURE: what a gift of `giftCents` still has to record, and the state it leaves. steps: [{ key, cents, on }].
function refundSteps(had, group, giftCents, paymentId, provider) {
  const state = { by: { ...((had && had.by) || {}) }, recorded: (had && had.recorded) || 0, claimed: [...((had && had.claimed) || [])] };
  const was = state.by[provider] || {}, st = { refunds: { ...(was.refunds || {}) }, total: was.total || 0 };
  state.by[provider] = st;
  const steps = [];
  let sum = 0;
  for (const c of Object.values(st.refunds)) sum += c;
  const take = (key, upTo, cents, on) => {
    const c = Math.min(cents, upTo - state.recorded, giftCents - state.recorded);
    if (c > 0) { steps.push({ key, cents: c, on }); state.recorded += c; }
  };
  const fresh = Object.entries(group.refunds || {}).filter(([id]) => st.refunds[id] == null)
    .sort((a, b) => String(a[1].on).localeCompare(String(b[1].on)) || (a[0] < b[0] ? -1 : 1));
  for (const [id, r] of fresh) { st.refunds[id] = r.cents; sum += r.cents; take(id, sum, r.cents, r.on); }
  const total = Math.max(st.total, group.total || 0, group.allIfNone && !sum && !state.recorded ? giftCents : 0);
  st.total = total;
  take(`${paymentId}:${total}`, total, total, group.on || null);
  return { steps, state };
}

async function giftsByKey(query, orgId, keys) {
  if (!keys.length) return new Map();
  const rows = await query(
    `SELECT id, external_id, also_external_ids, ROUND(amount * 100)::bigint AS cents, source_refunds FROM gifts
      WHERE org_id=? AND stripe_payment_id IS NULL AND amount > 0 AND refund_of IS NULL AND (external_id = ANY(?::text[]) OR also_external_ids @> ANY(?::jsonb[]))`,
    [orgId, keys, keys.map(k => JSON.stringify([k]))]);
  const by = new Map();
  for (const r of rows) for (const k of [r.external_id, ...(parse(r.also_external_ids) || [])]) if (k) by.set(k, r);
  return by;
}

// How many refunds a read would record, without recording any (the preview). `bringing` is the payments the read would
// add (paymentId -> cents), which are not gifts yet.
async function previewRefunds(query, orgId, provider, groups, externalKey, bringing = new Map()) {
  const out = { count: 0, cents: 0 };
  const ids = [...groups.keys()].filter(id => saysAnything(groups.get(id)));
  const gifts = await giftsByKey(query, orgId, ids.map(id => externalKey(provider, id)));
  for (const id of ids) {
    const g = gifts.get(externalKey(provider, id)), cents = g ? centsOf(g) : bringing.get(id);
    if (!cents) continue;
    for (const s of refundSteps(g ? parse(g.source_refunds) : null, groups.get(id), cents, id, provider).steps) { out.count++; out.cents += s.cents; }
  }
  return out;
}

// One gift, under its own lock. Answers { recorded: [{ refundId, cents }], cents, donorId }.
// ctx { query, run, recordGift, recalcPledgePayment, recalcDonorSummary, issueGiftReceipt, withAdvisoryLock }
async function refundGift(ctx, { orgId, giftId, paymentId, group, provider, label, who, day }) {
  return ctx.withAdvisoryLock(`gift:${giftId}`, async () => {
    const [g] = await ctx.query(
      `SELECT g.*, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
        WHERE g.id=? AND g.org_id=? AND g.refund_of IS NULL AND g.stripe_payment_id IS NULL FOR UPDATE OF g`, [giftId, orgId]);   // FIX-209: as a group's decision left it
    const out = { recorded: [], cents: 0, donorId: g ? g.donor_id : null };
    const giftCents = g ? CORE.toC(g.amount) : 0;
    if (!(giftCents > 0)) return out;
    const had = parse(g.source_refunds);
    const { steps, state } = refundSteps(had, group, giftCents, paymentId, provider);
    const onBooks = await books.giftPosted(ctx.query, orgId, giftId);
    for (let i = 0, again = 0; i < steps.length; i++) {
      const s = steps[i];
      // FIX-205: the gift as it is now. If it changes before the save nothing is written, and this one is looked at again.
      const was = await onFile(ctx.query, orgId, giftId);
      const rows = await ctx.query("SELECT id, amount, external_id FROM gifts WHERE org_id=? AND refund_of=?", [orgId, giftId]);
      const hers = rows.find(r => !r.external_id && !state.claimed.includes(r.id) && -CORE.toC(r.amount) === s.cents);
      if (hers) { state.claimed.push(hers.id); continue; }
      const cents = Math.min(s.cents, was.left);
      if (cents <= 0) continue;
      const w = await CORE.writeRefund(ctx, { orgId, g, cents, was, day: s.on || day, today: day, reason: `Given back in ${label}`, who,
        externalId: `${provider}:refund:${s.key}`, post: onBooks });
      if (w.moved) {
        if (++again > 5) throw new Error("the gift kept changing");   // tried again at the next read, and never counted as recorded
        i--; continue;
      }
      if (!w.duplicate) { out.recorded.push({ refundId: w.refundId, cents }); out.cents += cents; }
    }
    if (JSON.stringify(state) !== JSON.stringify(had)) await ctx.run("UPDATE gifts SET source_refunds=?::jsonb WHERE id=? AND org_id=?", [JSON.stringify(state), giftId, orgId]);
    return out;
  });
}

// Every refund one read of a source heard about. A payment with no gift is either waiting on a "Same gift?" question,
// which keeps the refund until it is answered, or was never brought in, and there is nothing to reverse.
async function applySourceRefunds(ctx, { orgId, source, groups, externalKey, who, day }) {
  const out = { recorded: 0, cents: 0, gifts: [], held: 0, donorIds: [], failed: [] };
  const ids = [...groups.keys()].filter(id => saysAnything(groups.get(id)));
  if (!ids.length) return out;
  const keyOf = id => externalKey(source.provider, id);
  const gifts = await giftsByKey(ctx.query, orgId, ids.map(keyOf));
  const asked = new Map((await ctx.query("SELECT id, external_key, candidate FROM gift_duplicate_questions WHERE org_id=? AND status='open' AND external_key = ANY(?::text[])",
    [orgId, ids.filter(id => !gifts.has(keyOf(id))).map(keyOf)])).map(q => [q.external_key, q]));
  for (const id of ids) {
    const gift = gifts.get(keyOf(id)), group = groups.get(id), q = asked.get(keyOf(id));
    if (q) {
      const c = parse(q.candidate) || {};
      await ctx.run("UPDATE gift_duplicate_questions SET candidate=?::jsonb WHERE id=? AND org_id=? AND status='open'", [JSON.stringify({ ...c, refund: mergeGroups(c.refund, group) }), q.id, orgId]);
      out.held++;
      continue;
    }
    if (!gift || !refundSteps(parse(gift.source_refunds), group, centsOf(gift), id, source.provider).steps.length) continue;
    // One refund the database refuses never stops the read: it is listed, and tried again at the next one.
    try {
      const r = await refundGift(ctx, { orgId, giftId: gift.id, paymentId: id, group, provider: source.provider, label: source.display_name || source.provider, who, day });
      if (!r.recorded.length) continue;
      out.recorded += r.recorded.length; out.cents += r.cents; out.donorIds.push(r.donorId); out.gifts.push({ giftId: gift.id, cents: r.cents });
    } catch (e) {
      console.error(`[giving-source] ${source.provider} org=${orgId} refund not recorded: ${e.code || e.message}`);
      out.failed.push({ externalId: id });
    }
  }
  return out;
}

module.exports = { registerBooks, addRefund, collectRefunds, mergeGroups, saysAnything, refundSteps, previewRefunds, refundGift, applySourceRefunds };
