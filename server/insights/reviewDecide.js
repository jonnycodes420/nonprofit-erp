// server/insights/reviewDecide.js · ASKS-2 item 3, FIX-209. ONE DECISION, FOR ONE ROW OR TWO THOUSAND, WHOLE OR NOT AT ALL.
//
// "Rows that may not be gifts" takes three decisions, on a row or on a group of them (server/insights/reviewGroup.js).
// Both are the same code, called with one row or with many:
//
//   decideMany(orgId, a, giftIds, opts)   Keep as gift / Not a gift / Partly a gift for every row
//   undoMany(orgId, who, which)           put back what a decision changed: { batchId } or { giftId }
//   decide / undoOne                      the same for one row, answering what its own button says
//   leaveReasons(orgId, gifts, opts)      the rows a decision would leave alone, and why (the preview reads it too)
//
// FIX-209: a group used to be saved a row at a time, and the donor roles and people's totals after the last one. A
// deploy in the middle left people showing money that had moved to Finance, with no Undo. So everything one decision
// changes (the rows, their Finance lines, the signals, the roles, the stored totals and the Undo that Recent changes
// lists) is ONE transaction, in a number of statements that doesn't grow with the rows. The caller runs the
// after-change step once it is saved. Nothing here sends.
//
// NOT A GIFT (Jonathan, 27 Oct; the INT-POS rule: a sale is never a gift row): the money stays in Finance as revenue,
// typed as what it was (a purchase, tickets or a reimbursement), on a ledger line with the person, the date, the amount
// and the memo, in Special Events Revenue (4050) or Other Revenue (4060). The gift row leaves `gifts`, so it is out of
// every giving total by construction, and is kept whole in insight_reviews.row_data with the rows that went with it
// (`_with`: its fund lines, soft credits, tribute notice and thank-you draft); Undo puts it back exactly.
//
// PARTLY A GIFT (HOME-3, a pilot equine center, 27 Oct). A logo sponsorship with two tickets, a table for ten, an
// auction item bought above its value: mostly a gift. She enters the value received; only that part leaves giving. The
// gift row stays, at the rest, its soft credits and its ledger line following it. The value received is stated on the
// gift in the columns a gala ticket already uses (quid_pro_quo_value and _desc, deductible_amount), so the receipt and
// the letter say it, and is a Finance revenue line exactly as Not a gift makes one. A raffle row is never partly a gift.
//
// A row with anything attached (a receipt, a payment, a pledge, a refund, an open thank-you) is changed from the gift.
"use strict";
const I = require("./insights");
const M = require("../money/cents");
require("./notAGift");   // FIX-113
const { query, run, withAmbientTransaction } = require("../../db");
const { SOFT_CREDIT_RESIZE_MANY } = require("../donors/donorSummary");
const { recomputeStoredTotals } = require("../../shared/numbers/donorTotals");
const { settleDonorRoles, WITHOUT_DONOR } = require("../../shared/numbers/donorType");
const { newId } = require("../shared/newId");
const GSIG = require("../donors/giftSignals");   // SIGNALS-1
const MANY = require("../donors/manyGifts");
const WE = require("../effects/writeEffects");
const MERGES = require("../shared/followMerges");
const FUNDS = require("../core/splitFunds");
const STARTS = require("../core/giftStarts");
const { unmarkInFull } = require("../../shared/numbers/refunds");

const AS_TYPE = { tickets: "ticket", ticket: "ticket", raffle: "ticket", auction: "purchase", purchase: "purchase", reimbursement: "reimbursement", refund: "reimbursement" };
const TYPE_WORD = { purchase: "a purchase", ticket: "tickets", reimbursement: "a reimbursement" };
const TYPE_LABEL = { purchase: "Purchase", ticket: "Tickets", reimbursement: "Reimbursement" };
const ACCOUNT_FOR = { purchase: "4050", ticket: "4050", reimbursement: "4060" };
const db = { query, run };
const memoOf = g => [g.memo, g.notes].filter(Boolean).join(" · ");
const kindOf = g => (I.notAGift(memoOf(g)) || {}).kind;
const typeOf = (g, as) => AS_TYPE[String(as || "").toLowerCase()] || AS_TYPE[kindOf(g)] || "purchase";
const split = g => g.quid_pro_quo_value != null && Number(g.quid_pro_quo_value) > 0;
const rowWords = n => `${n.toLocaleString("en-US")} ${n === 1 ? "row" : "rows"}`;
const HEAD = { keep: n => `Kept ${rowWords(n)} as ${n === 1 ? "a gift" : "gifts"}.`, not_gift: n => `Marked ${rowWords(n)} not a gift.`, partly: n => `Marked ${rowWords(n)} partly a gift.` };

const FROM_THE_GIFT = "so it is changed from the gift itself. Open it from the person's profile.";
// `kind`: what a group's sentence counts it under (reviewGroup.js). `status`: what the row's own button answers.
const WHY = {
  raffle: { kind: "raffle", status: 400, error: "raffle", sentence: "Raffle tickets are never a gift, not even in part. Mark the row Not a gift." },
  need_value: { kind: "value", status: 400, error: "need_value", sentence: "Enter the value of what they received, in dollars." },
  split: { kind: "split", status: 409, error: "already_split", sentence: "This gift already states the goods or services received. Change it from the gift itself." },
  undated: { kind: "undated", status: 409, error: "undated", sentence: "This row has no date, and Finance needs one. Add the date from the person's profile, then decide." },
  not_gift: { kind: "attached", status: 409, error: "attached", sentence: `This gift has a receipt, a payment, a pledge or a thank-you attached, ${FROM_THE_GIFT}` },
  partly: { kind: "attached", status: 409, error: "attached", sentence: `This gift has a receipt, a payment or a pledge attached, ${FROM_THE_GIFT}` },
  pointed: { kind: "attached", status: 409, error: "attached", sentence: `Something else in Steward points at this gift, ${FROM_THE_GIFT}` },
  refunded: { kind: "attached", status: 409, error: "attached", sentence: `This gift has a refund, ${FROM_THE_GIFT}` },
  funds: { kind: "attached", status: 409, error: "attached", sentence: `This gift is split between funds, ${FROM_THE_GIFT}` },
  membership: { kind: "membership", status: 409, error: "membership_paid", sentence: "This gift paid for a membership. Change it from the gift itself." },   // FIX-272
  busy: { kind: "busy", status: 409, error: "changed", sentence: "This gift changed while you were deciding. Look at it again." },
};

// The rows of `gifts` this decision leaves alone: Map id -> why. Everything the database would refuse is found here,
// so one row can never stop the whole group.
async function leaveReasons(orgId, gifts, { decision, valueCents = null }) {
  const why = new Map();
  if (decision === "keep" || !gifts.length) return why;
  const ids = gifts.map(g => g.id), partly = decision === "partly";
  const has = (table, col, and = "") => `EXISTS (SELECT 1 FROM ${table} t WHERE t.${col} = g.id AND t.org_id = g.org_id${and})`;
  const held = new Map((await query(`SELECT g.id,
       (g.stripe_payment_id IS NOT NULL OR g.recurring_subscription_id IS NOT NULL OR g.pledge_id IS NOT NULL OR ${has("receipts", "gift_id", " AND t.voided_at IS NULL")}
         OR ${has("pledges", "fulfilled_gift_id")} OR ${has("pledge_installments", "paid_gift_id")}
         ${partly ? "" : `OR ${has("threads", "opening_gift_id", " AND t.closed_at IS NULL")} OR ${has("tasks", "source_gift_id", " AND t.voided_at IS NULL")}`}) AS attached,
       (g.refund_of IS NOT NULL OR ${has("gifts", "refund_of")}) AS refunded,
       ${partly ? "FALSE" : has("receipts", "gift_id")} AS pointed, ${partly ? has("gift_fund_lines", "gift_id") : "FALSE"} AS funds,
       ${partly ? "FALSE" : has("memberships", "gift_id", " AND t.status <> 'cancelled'")} AS membership
     FROM gifts g WHERE g.org_id = ? AND g.id = ANY(?::text[])`, [orgId, ids])).map(r => [r.id, r]));
  for (const g of gifts) {
    const h = held.get(g.id) || {}, cents = M.toCents(g.amount);
    const w = partly && kindOf(g) === "raffle" ? WHY.raffle
      : partly && valueCents == null ? WHY.need_value
      : partly && !(valueCents > 0 && valueCents < cents) ? { kind: "value", status: 400, error: "bad_value", sentence: `The value received is more than $0 and less than the row's ${I.money(cents)}.` }
      : partly && split(g) ? WHY.split
      : h.membership ? WHY.membership : h.attached ? WHY[decision] : h.refunded ? WHY.refunded : h.pointed ? WHY.pointed : h.funds ? WHY.funds
      : !g.date ? WHY.undated : null;
    if (w) why.set(g.id, w);
  }
  return why;
}

// opts: { decision, as, valueCents, batchId, still }
//   batchId  a group's: its rows are undone together, and a row already decided is not decided again
//   still    (gift, person name) => does the row still belong to the group, as it reads now
// Answers { done: [gift as it was], left: [{ giftId, ...why }], gone: [id], contacts, plan, donorIds }.
async function decideMany(orgId, a, giftIds, { decision, as, valueCents = null, batchId = null, still = null }) {
  return withAmbientTransaction(async () => {
    // held with their people until the decision is saved: a second press waits here, then finds them decided
    const { people, gifts } = await MANY.holdWithPeople(query, orgId, giftIds);
    const before = new Map((await query("SELECT gift_id, decision, batch_id FROM insight_reviews WHERE org_id = ? AND gift_id = ANY(?::text[])", [orgId, giftIds])).map(r => [r.gift_id, r]));
    const open = gifts.filter(g => { const d = people.get(g.donor_id); return d && !d.erased_at && !(batchId && before.has(g.id)) && (!still || still(g, d.name)); });
    const why = await leaveReasons(orgId, open, { decision, valueCents });
    for (const g of open) if ((before.get(g.id) || {}).decision === "partly" && !why.has(g.id)) why.set(g.id, WHY.split);
    if (decision !== "keep") for (const id of await MANY.beingChanged(query, open.map(g => g.id))) if (!why.has(id)) why.set(id, WHY.busy);
    const done = open.filter(g => !why.has(g.id)), ids = done.map(g => g.id), donorIds = [...new Set(done.map(g => g.donor_id))].sort();
    const seen = new Set(open.map(g => g.id));
    const out = { done, left: open.filter(g => why.has(g.id)).map(g => ({ giftId: g.id, ...why.get(g.id) })), gone: giftIds.filter(id => !seen.has(id)), contacts: 0, stopped: null, plan: new Map(), donorIds };
    if (!done.length) return out;

    if (decision === "keep") await saveReviews(orgId, a, done.map(g => ({ gift_id: g.id })), "keep", batchId);
    else {
      const part = decision === "partly", value = part ? M.toDollars(valueCents) : null;
      const kept = await MANY.goesWith(query, orgId, ids, part ? ["gift_soft_credits"] : null);
      // FIX-272: what they started stops, while the gifts are still here, and each one's part is kept beside its letters (`_with`).
      if (!part) {
        out.stopped = await STARTS.stop(db, orgId, ids, a);
        for (const [id, s] of out.stopped.byGift) kept.set(id, { ...(kept.get(id) || {}), _starts: s });
      }
      const acct = new Map((await query("SELECT DISTINCT ON (code) code, id FROM accounts WHERE org_id = ? AND code = ANY(?::text[]) ORDER BY code, id", [orgId, ["4050", "4060"]])).map(r => [r.code, r.id]));
      const funds = await MANY.fundsOnFile(query, orgId, done.map(g => g.fund_id));
      const plan = done.map(g => {
        const memo = memoOf(g), type = typeOf(g, as), label = TYPE_LABEL[type];
        return { gift_id: g.id, type, acct: acct.get(ACCOUNT_FOR[type]) || null, new_fin: newId("ft"), kept: kept.get(g.id) || null, who: people.get(g.donor_id).name, fund: funds.has(g.fund_id) ? g.fund_id : null,
          description: `${label}, ${part ? "the part that was not a gift" : "not a gift"}${memo ? `: ${memo}` : ""}`.slice(0, 500), received: `${label}${memo ? `: ${memo}` : ""}`.slice(0, 300) };
      });
      const P = "jsonb_to_recordset(?::jsonb) AS p(gift_id text, type text, acct text, new_fin text, kept jsonb, description text, received text, who text, fund text)", pj = JSON.stringify(plan);
      const lines = new Map((await query("SELECT id, gift_id FROM fin_transactions WHERE org_id = ? AND gift_id = ANY(?::text[]) ORDER BY id FOR UPDATE", [orgId, ids])).map(f => [f.gift_id, f.id]));
      for (const p of plan) out.plan.set(p.gift_id, { type: p.type, finId: part ? p.new_fin : lines.get(p.gift_id) || p.new_fin });
      // each row as it was, for Undo, before anything changes
      await saveReviews(orgId, a, plan, decision, batchId, value);
      // the money that was not a gift, in Finance: a line of its own, or (Not a gift) the line the gift already had
      await run(`INSERT INTO fin_transactions (id,org_id,date,description,vendor_donor,amount,type,account_id,fund_id,donor_id,source,created_by,created_by_name)
                 SELECT p.new_fin, g.org_id, g.date, p.description, p.who, COALESCE(?::numeric, g.amount), 'income', p.acct, p.fund, g.donor_id, 'not_a_gift', ?, ?
                   FROM ${P} JOIN gifts g ON g.id = p.gift_id AND g.org_id = ?
                  WHERE ${part ? "TRUE" : "NOT EXISTS (SELECT 1 FROM fin_transactions f WHERE f.gift_id = g.id AND f.org_id = g.org_id)"}`, [value, a.id, a.name, pj, orgId]);
      if (part) {
        await MANY.lowerAmounts(query, orgId, value, plan.map(p => ({ id: p.gift_id, received: p.received })));
        for (const sql of SOFT_CREDIT_RESIZE_MANY) await run(sql, [ids, orgId]);   // NUMBERS-1: a soft credit follows the gift's new amount
        await run("UPDATE fin_transactions f SET amount = g.amount FROM gifts g WHERE f.gift_id = g.id AND f.org_id = g.org_id AND g.org_id = ? AND g.id = ANY(?::text[])", [orgId, ids]);   // BUILD-43
        await GSIG.changedMany(orgId, "edited", done.map(g => [g, { ...g, amount: M.toDollars(M.toCents(g.amount) - valueCents) }]), a);
      } else {
        await run(`UPDATE fin_transactions f SET gift_id = NULL, account_id = COALESCE(p.acct, f.account_id), description = p.description, donor_id = g.donor_id, source = 'not_a_gift'
                     FROM ${P} JOIN gifts g ON g.id = p.gift_id WHERE f.gift_id = p.gift_id AND f.org_id = ? AND g.org_id = f.org_id`, [pj, orgId]);
        await MANY.takeOut(query, orgId, ids);
        await GSIG.changedMany(orgId, "deleted", done.map(g => [g, null]), a);
        // a person left with no gift is no longer a donor (donorType.js), and Undo gives the role back
        out.contacts = await settleDonorRoles(query, orgId, donorIds);
        if (out.contacts) {
          const now = await query("SELECT id, person_types FROM donors WHERE org_id = ? AND id = ANY(?::text[])", [orgId, donorIds]);
          const moved = now.filter(d => JSON.stringify(people.get(d.id).person_types) !== JSON.stringify(d.person_types)).map(d => ({ id: d.id, prev: people.get(d.id).person_types || ["donor"] }));
          await run(`UPDATE insight_reviews r SET roles_prev = m.prev FROM jsonb_to_recordset(?::jsonb) AS m(id text, prev jsonb)
                      WHERE r.org_id = ? AND r.gift_id = ANY(?::text[]) AND r.donor_id = m.id`, [JSON.stringify(moved), orgId, ids]);
        }
      }
      await recomputeStoredTotals(query, orgId, donorIds);
    }
    await closeEmptied(orgId, [...before.values()].map(r => r.batch_id), a);   // decided again, one by one, out of an older group
    // Recent changes: a group's decision, and one row's that changed the money. (Keeping one row changes nothing to undo.)
    if (batchId) await WE.begin(db, { orgId, kind: "review_group", id: batchId, sentence: HEAD[decision](done.length), undo: { path: `/insights/review-group/${batchId}/undo` }, who: a });
    else if (decision !== "keep") for (const g of done) await WE.begin(db, { orgId, kind: "review_row", id: g.id, donorId: g.donor_id, sentence: HEAD[decision](1), undo: { path: `/insights/review/${encodeURIComponent(g.id)}/undo` }, who: a });
    return out;
  });
}

// The review rows of one decision: the gift as it stands, what goes with it, and its Finance line as it was.
const saveReviews = (orgId, a, plan, decision, batchId, value = null) => run(
  `INSERT INTO insight_reviews (org_id, gift_id, decision, as_type, row_data, fin_id, fin_prev, donor_id, received, batch_id, created_by, created_by_name)
   SELECT g.org_id, g.id, ?, p.type, ${decision === "keep" ? "NULL, NULL, NULL" : `to_jsonb(g) || CASE WHEN p.kept IS NULL OR p.kept = 'null'::jsonb THEN '{}'::jsonb ELSE jsonb_build_object('_with', p.kept) END,
          ${decision === "partly" ? "p.new_fin" : "COALESCE(f.id, p.new_fin)"}, to_jsonb(f)`}, g.donor_id, ?::numeric, ?, ?, ?
     FROM jsonb_to_recordset(?::jsonb) AS p(gift_id text, type text, new_fin text, kept jsonb) JOIN gifts g ON g.id = p.gift_id AND g.org_id = ?
     LEFT JOIN fin_transactions f ON f.gift_id = g.id AND f.org_id = g.org_id
   ON CONFLICT (org_id, gift_id) DO UPDATE SET decision = EXCLUDED.decision, as_type = EXCLUDED.as_type, row_data = EXCLUDED.row_data, fin_id = EXCLUDED.fin_id, fin_prev = EXCLUDED.fin_prev,
     donor_id = EXCLUDED.donor_id, received = EXCLUDED.received, batch_id = EXCLUDED.batch_id, roles_prev = NULL, created_by = EXCLUDED.created_by, created_by_name = EXCLUDED.created_by_name, created_at = NOW()`,
  [decision, value, batchId, a.id, a.name, JSON.stringify(plan), orgId]);

// A group none of whose rows is still decided by it has nothing left to undo.
async function closeEmptied(orgId, batchIds, who) {
  const ids = [...new Set(batchIds.filter(Boolean))];
  if (!ids.length) return;
  const left = new Set((await query("SELECT DISTINCT batch_id FROM insight_reviews WHERE org_id = ? AND batch_id = ANY(?::text[])", [orgId, ids])).map(r => r.batch_id));
  await WE.undone(db, orgId, "review_group", ids.filter(id => !left.has(id)), who, "Undo");
}

// Why a decided row can't go back. `later`: it could, once somebody does what the sentence says, so its Undo stays listed.
const STAYS = {
  person: { status: 409, error: "person_gone", sentence: "The person it was from was erased or removed since." },
  on_file: { status: 409, error: "on_file", sentence: "That gift is on file again already." },
  no_copy: { status: 409, error: "no_copy", sentence: "Steward has no copy of the row to put back." },
  receipt: { later: true, status: 409, error: "receipt", sentence: "A receipt was issued for the gift part since. Void that receipt first, then undo." },
  removed: { later: true, status: 409, error: "gift_removed", sentence: "The gift part was removed since. Put that gift back first, then undo." },
  edited: { later: true, status: 409, error: "changed", sentence: "The gift part was given another amount since. Change it from the gift itself." },
  busy: { later: true, status: 409, error: "changed", sentence: "Somebody is changing this gift right now. Try again in a moment." },
};

// Answers null when nothing is decided there, else { undone: [review row], left: [{ giftId, ...why }], donorIds, before }.
async function undoMany(orgId, who, { batchId = null, giftId = null }) {
  const which = batchId ? "batch_id = ?" : "gift_id = ?", key = batchId || giftId;
  return withAmbientTransaction(async () => {
    await FUNDS.noMergeNow(query, orgId);   // FIX-264: before any person or gift is held, as a merge does
    const first = await query(`SELECT donor_id, row_data FROM insight_reviews WHERE org_id = ? AND ${which}`, [orgId, key]);
    if (!first.length) return null;
    // the givers, and whoever else the kept rows name, held as one list: a merge of any of them is before this or after it
    const named = first.flatMap(r => MANY.namedIn(r.row_data || {}));
    const people = new Map((await MANY.holdPeople(query, orgId, [...first.map(r => r.donor_id), ...(await MANY.keptPeople(query, orgId, named)).values()])).map(d => [d.id, d]));
    const rows = await query(`SELECT * FROM insight_reviews WHERE org_id = ? AND ${which} ORDER BY gift_id FOR UPDATE`, [orgId, key]);
    if (!rows.length) return null;   // somebody else's Undo was first
    const late = rows.map(r => r.donor_id).filter(id => id && !people.has(id));
    if (late.length) for (const d of await MANY.holdPeople(query, orgId, late)) people.set(d.id, d);
    const all = rows.map(r => r.gift_id);
    const gifts = new Map((await MANY.holdGifts(query, orgId, all)).map(g => [g.id, g]));
    const [again, receipted, busy] = [
      await MANY.onFileAgain(query, orgId, rows.filter(r => r.decision === "not_gift" && r.row_data).map(r => ({ ...plain(r.row_data), id: r.gift_id }))),
      new Set((await query("SELECT gift_id FROM receipts WHERE org_id = ? AND gift_id = ANY(?::text[]) AND voided_at IS NULL", [orgId, all])).map(r => r.gift_id)),
      await MANY.beingChanged(query, all)];
    const stays = r => {
      const d = people.get(r.donor_id), g = gifts.get(r.gift_id), was = r.row_data;
      if (r.decision === "keep") return null;
      if (!d || d.erased_at) return STAYS.person;
      if (!was) return STAYS.no_copy;
      if (r.decision === "not_gift") return again.has(r.gift_id) ? STAYS.on_file : null;
      return !g ? STAYS.removed : receipted.has(r.gift_id) ? STAYS.receipt : busy.has(r.gift_id) ? STAYS.busy
        : M.toCents(g.amount) !== M.toCents(was.amount) - M.toCents(r.received) ? STAYS.edited : null;
    };
    const left = [], back = [];
    for (const r of rows) { const w = stays(r); if (w) left.push({ giftId: r.gift_id, ...w }); else back.push(r); }
    const out = { rows, undone: back, left, before: gifts, donorIds: [], goesOn: null };
    if (back.length) {
      const taken = back.filter(r => r.decision === "not_gift"), parts = back.filter(r => r.decision === "partly");
      if (taken.length) await putGiftsBack(orgId, taken, who);
      const starts = taken.map(r => (r.row_data._with || {})._starts).filter(Boolean);
      if (starts.length) out.goesOn = await STARTS.putBack(db, orgId, STARTS.together(starts));   // FIX-272
      if (parts.length) await putAmountsBack(orgId, parts, gifts, who);
      out.donorIds = [...new Set([...taken, ...parts].map(r => r.donor_id))].sort();
      await run("DELETE FROM insight_reviews WHERE org_id = ? AND gift_id = ANY(?::text[])", [orgId, back.map(r => r.gift_id)]);
      if (out.donorIds.length) await recomputeStoredTotals(query, orgId, out.donorIds);
    }
    // the Undo leaves Recent changes, unless a row it left could still go back
    const listed = new Set(left.filter(l => l.later).map(l => l.giftId));
    if (batchId && !listed.size) await WE.finish(db, orgId, "review_group", batchId, who, "Undo");
    await WE.undone(db, orgId, "review_row", all.filter(id => !listed.has(id)), who, "Undo");
    if (!batchId) await closeEmptied(orgId, back.map(r => r.batch_id), who);
    return out;
  });
}

const R = "insight_reviews r WHERE r.org_id = ? AND r.gift_id = ANY(?::text[])";
async function putGiftsBack(orgId, rows, who) {
  const args = [orgId, rows.map(r => r.gift_id)];
  // Back on the person the review now points at (a merge since moves it, dataHealth.js MERGE_REFS), and on whatever a merge
  // since kept of the campaign and the people credited or honoured. Its funds go back as they were, then through the merges.
  const was = rows.map(r => r.row_data);
  const people = await MANY.keptPeople(query, orgId, was.flatMap(MANY.namedIn));
  const camps = await MERGES.follow(query, orgId, MERGES.CAMPAIGN, was.map(w => w.campaign_id));
  const names = new Map((await query("SELECT id, name FROM campaigns WHERE org_id = ? AND id = ANY(?::text[])", [orgId, [...camps].filter(([a, b]) => a !== b).map(([, b]) => b)])).map(c => [c.id, c.name]));
  const now = rows.map(r => {
    const w = r.row_data, v = { donor_id: r.donor_id }, c = camps.get(w.campaign_id);
    if (names.has(c)) { v.campaign_id = c; v.campaign = names.get(c); }
    for (const k of ["tribute_donor_id", "match_employer_id"]) if (w[k]) v[k] = people.get(w[k]);
    return { gift_id: r.gift_id, v };
  });
  await run(`INSERT INTO gifts SELECT (jsonb_populate_record(NULL::gifts, r.row_data || n.v)).*
               FROM jsonb_to_recordset(?::jsonb) AS n(gift_id text, v jsonb) JOIN insight_reviews r ON r.gift_id = n.gift_id WHERE r.org_id = ?`, [JSON.stringify(now), orgId]);
  await MANY.putBackWith(query, orgId, rows.filter(r => r.row_data._with).map(r => ({ giftId: r.gift_id, donorId: r.donor_id, with: r.row_data._with })), { people });
  const resize = rows.filter(r => r.row_data._resize).map(r => r.gift_id);   // FIX-249: a credit that waited on a merge, sized as the gift is now
  if (resize.length) for (const sql of SOFT_CREDIT_RESIZE_MANY) await run(sql, [resize, orgId]);
  // undoing that merge takes them back with the rest
  await MERGES.join(query, run, orgId, MERGES.CAMPAIGN, "gifts", was.map(w => [w.id, w.campaign_id]));
  const away = new Map();   // FIX-249: and the merge of two people, for a gift that came back on the one it kept
  for (const r of rows) if (r.row_data.donor_id && r.row_data.donor_id !== r.donor_id) away.set(r.row_data.donor_id, [...(away.get(r.row_data.donor_id) || []), r.gift_id]);
  for (const [from, ids] of [...away].sort()) await require("../dataHealth/mergeGiftRows").join(query, run, orgId, from, "gifts", ids);
  await GSIG.changedMany(orgId, "restored", rows.map((r, i) => [null, { ...r.row_data, ...now[i].v }]), who);
  await run(`UPDATE fin_transactions f SET gift_id = r.fin_prev->>'gift_id', fund_id = r.fin_prev->>'fund_id', account_id = r.fin_prev->>'account_id', description = r.fin_prev->>'description', donor_id = r.donor_id, source = r.fin_prev->>'source'
               FROM ${R} AND jsonb_typeof(r.fin_prev) = 'object' AND f.id = r.fin_prev->>'id' AND f.org_id = r.org_id`, args);
  await run(`DELETE FROM fin_transactions f USING ${R} AND jsonb_typeof(r.fin_prev) IS DISTINCT FROM 'object' AND f.id = r.fin_id AND f.org_id = r.org_id AND f.source = 'not_a_gift'`, args);
  // FIX-264: a fund merged since joins its parts, moves it with its books line, and takes it back when the merge is undone
  await FUNDS.throughMerges(query, run, orgId, rows.map(r => ({ gift: r.gift_id, book: (r.fin_prev || {}).id || null })));
  // their gifts are back, so is the role the decision took away (or a later decision on another of their gifts did)
  await run(`UPDATE donors d SET updated_at = NOW(), person_types = CASE WHEN ${WITHOUT_DONOR("w")} = d.person_types THEN w.person_types ELSE d.person_types || '["donor"]'::jsonb END
               FROM (SELECT DISTINCT ON (o.donor_id) o.org_id, o.donor_id, o.roles_prev AS person_types FROM insight_reviews o
                      WHERE o.org_id = ? AND o.roles_prev IS NOT NULL AND o.donor_id = ANY(?::text[]) ORDER BY o.donor_id, o.created_at DESC) w
              WHERE d.id = w.donor_id AND d.org_id = w.org_id AND NOT (d.person_types @> '["donor"]'::jsonb)`, [orgId, [...new Set(rows.map(r => r.donor_id))]]);
}
async function putAmountsBack(orgId, rows, gifts, who) {
  const args = [orgId, rows.map(r => r.gift_id)];
  // read back from the stored row in SQL, so each number keeps its own scale
  await run(`UPDATE gifts t SET amount = (r.row_data->>'amount')::numeric, deductible_amount = (r.row_data->>'deductible_amount')::numeric,
                    quid_pro_quo_value = (r.row_data->>'quid_pro_quo_value')::numeric, quid_pro_quo_desc = r.row_data->>'quid_pro_quo_desc'
               FROM ${R} AND t.id = r.gift_id AND t.org_id = r.org_id`, args);
  await unmarkInFull(query, orgId, args[1]);   // refunded in full while it was smaller: some of it stands again
  await GSIG.changedMany(orgId, "edited", rows.map(r => [gifts.get(r.gift_id), { ...gifts.get(r.gift_id), amount: r.row_data.amount }]), who);
  for (const sql of SOFT_CREDIT_RESIZE_MANY) await run(sql, [args[1], orgId]);
  // a fixed soft credit the smaller gift had capped, back to what it was, unless somebody changed it since
  const kept = r => (r.row_data._with || {}).gift_soft_credits || [], rest = r => M.toCents(r.row_data.amount) - M.toCents(r.received);
  await MANY.creditsBack(query, orgId, rows.flatMap(r => kept(r).map(c =>
    ({ id: c.id, gift_id: r.gift_id, amount: c.amount, capped: Math.min(M.toCents(c.amount), rest(r)) / 100 }))));
  // a share so small of the smaller gift that it came to nothing was taken off, and comes back too
  const gone = rows.map(r => ({ giftId: r.gift_id, donorId: r.donor_id, with: { gift_soft_credits: kept(r).filter(c => c.pct != null && Math.round(rest(r) * Number(c.pct) / 100) <= 0) } })).filter(g => g.with.gift_soft_credits.length);
  if (gone.length) await MANY.putBackWith(query, orgId, gone, { people: await MANY.keptPeople(query, orgId, gone.flatMap(g => g.with.gift_soft_credits.map(c => c.donor_id))) });
  await run(`UPDATE fin_transactions f SET amount = (r.fin_prev->>'amount')::numeric FROM ${R} AND jsonb_typeof(r.fin_prev) = 'object' AND f.id = r.fin_prev->>'id' AND f.org_id = r.org_id`, args);
  await run(`DELETE FROM fin_transactions f USING ${R} AND f.id = r.fin_id AND f.org_id = r.org_id AND f.source = 'not_a_gift'`, args);
}

// ── One row, as its own button asks and answers ─────────────────────────────
const answer = (status, body, donorId = null, audit = null) => ({ status, body, donorId, audit });
const plain = row => { const { _with, ...g } = row || {}; return row ? g : null; };   // the audit keeps the gift, never the letters that went with it

async function decide(orgId, a, giftId, b = {}) {
  const valueCents = b.decision === "partly" ? M.toCents(b.value) : null;
  const r = await decideMany(orgId, a, [giftId], { decision: b.decision, as: b.as, valueCents });
  const [no] = r.left, [g] = r.done;
  if (no) return answer(no.status, { error: no.error, sentence: no.sentence });
  if (!g) return answer(404, { error: "Not found" });
  if (b.decision === "keep") return answer(200, { ok: true, decision: "keep" });
  const { type, finId } = r.plan.get(giftId), cents = M.toCents(g.amount);
  const body = { ok: true, decision: b.decision, as: type, finId, undo: `/insights/review/${giftId}/undo`, undoSeconds: 60 };
  if (b.decision === "not_gift") {
    return answer(200, { ...body, sentence: `Marked as ${TYPE_WORD[type]}: ${I.money(cents)} is no longer anyone's giving, and stays in Finance as revenue.${[STARTS.stoppedWords(r.stopped || {})].filter(Boolean).map(w => ` ${w}`).join("")}` },
      g.donor_id, { before: g, after: { finance_line: finId, as: type } });
  }
  const rest = M.toDollars(cents - valueCents), value = M.toDollars(valueCents);
  return answer(200, { ...body, rest, value,
    sentence: `Partly a gift: ${I.money(valueCents)} was ${TYPE_WORD[type]} and is in Finance as revenue; ${I.money(cents - valueCents)} stays a gift. Its receipt will say what they received.` },
    g.donor_id, { before: g, after: { amount: rest, value_received: value, as: type, finance_line: finId } });
}

async function undoOne(orgId, giftId, who) {
  const r = await undoMany(orgId, who, { giftId });
  if (!r) return answer(404, { error: "Not found" });
  const [no] = r.left, [row] = r.undone;
  if (no) return answer(no.status, { error: no.error, sentence: no.sentence });
  return answer(200, { ok: true, sentence: ["Put back as it was.", STARTS.goOnWords(r.goesOn || {}), r.goesOn && r.goesOn.keptThreads ? STARTS.KEPT_STEP : ""].filter(Boolean).join(" ") }, r.donorIds[0] || null,
    { before: row.decision === "partly" ? r.before.get(giftId) || null : null, after: plain(row.row_data) });
}

// ERASE: what a decision kept of a gift, for Undo, holds the words on it. An erased person's rows never go back, so the
// words go; the amount, the date and the import they came from stay, as they do on the money record.
require("../erasure/alsoErase").on("review-rows", ({ step, orgId, donorId }) => step(
  `UPDATE insight_reviews SET row_data = (row_data - ARRAY['_with','memo','notes','tribute_name','quid_pro_quo_desc','cheque_asset_id','custom_fields']),
          fin_prev = (fin_prev - ARRAY['description','vendor_donor','notes']) WHERE org_id = $1 AND donor_id = $2 AND jsonb_typeof(row_data) = 'object'`, [orgId, donorId]));

module.exports = { decideMany, undoMany, decide, undoOne, leaveReasons, TYPE_LABEL };
