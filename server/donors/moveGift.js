// server/donors/moveGift.js · FIX-212. ONE STEP MOVES A SAVED GIFT'S DAY OR AMOUNT, AND EVERYTHING THAT REPEATS THEM MOVES TOO.
//
// "Update to the file's amount" used to change the gift and nothing else: $260 on the gift, $250 in the books. A saved gift's day or
// amount is changed here and nowhere else, always in one transaction:
//   PUT /gifts/:id (gifts.js)                      its own UPDATE, then carry(): she edits many fields of one gift
//   "Update to the file's amount", "Put them on    moveGifts(), and moveGifts({ back: true }) for the import's Undo
//    the right day" (server/imports/knownGifts.js)
// What goes with the gift: its line in the books, its soft credits, its fund lines, the pledge it pays, the giver's totals, a
// "Gift edited" line, the day its import says it saved (server/imports/savedDays.js). Afterwards, once it is all saved,
// redraft() writes an unsent thank-you again. Nothing here sends, voids or makes a receipt or a statement.
//
// LOCKS. The hand edit keeps the gift's own lock, `gift:<id>`. An import can move thousands, so it holds the rows instead, the way
// a group's decision does (manyGifts.js): a gift whose own door is open right now is left alone and named.
"use strict";
const { query, run } = require("../../db");
const SIG = require("../core/signals");
const GSIG = require("./giftSignals");
const MANY = require("./manyGifts");
const { SOFT_CREDIT_RESIZE_MANY } = require("./donorSummary");
const { linesRefusal } = require("../../shared/numbers/fundLines");
const { scheduledOn } = require("../../shared/numbers/scheduled");
const orgTime = require("../../shared/numbers/orgTime");
const { storedCents, toCents } = require("../money/cents");
const { newId } = require("../shared/newId");
const { lineMoney } = require("./timelineLine");
const FACTS = require("../core/savedGiftFacts");

let deps = null;   // { recalcPledgePayment, queueThankYouDraft }, from gifts.js at boot
const mount = d => { deps = d; };
const day = d => (d ? String(d).slice(0, 10) : null);
const PART = 500;
const LINES_MOVE_TOO = " Change the fund lines with the amount.";

// Inside the caller's transaction, after the gifts themselves are written. list: [{ before, after, fundId, amount, date }], the gift
// as it was and as it is. `amount` and `date` say which of the two its books line takes; `fundId` moves its fund (undefined: stays).
// `later`: a list the day changes wait on, for tellImports() at the end of a long import; without it they are told now.
async function carry(orgId, list, later = null) {
  if (!list.length) return;
  const ids = list.map(x => x.after.id);
  for (const sql of SOFT_CREDIT_RESIZE_MANY) await run(sql, [ids, orgId]);   // NUMBERS-1: a soft credit follows the gift's new amount
  const resized = list.filter(x => x.amount).map(x => x.after.id);
  if (resized.length) await run(require("../../shared/numbers/refunds").REMARK_MANY_SQL, [resized, orgId]);   // FIX-215: refunded in full, or not any more, by the new amount
  await require("../../shared/numbers/donorTotals").recomputeStoredTotals(run, orgId, [...new Set(list.map(x => x.after.donor_id).filter(Boolean))]);
  await run(`UPDATE fin_transactions t SET amount = COALESCE(m.amount, t.amount), date = COALESCE(m.date, t.date), fund_id = COALESCE(m.fund, t.fund_id)
      FROM jsonb_to_recordset(?::jsonb) AS m(id text, amount numeric, date text, fund text) WHERE t.gift_id = m.id AND t.org_id = ?`,
    [JSON.stringify(list.map(x => ({ id: x.after.id, amount: x.amount ? x.after.amount : null, date: x.date ? x.after.date : null, fund: x.fundId || null }))), orgId]);
  const days = list.filter(x => day(x.before.date) !== day(x.after.date)).map(x => ({ gift: x.after, was: x.before.date, now: x.after.date }));
  if (later) later.push(...days); else await tellImports(orgId, days);
}
// A gift with no ID is known again by its day, so the import it came from must say which day it carries now. That holds the import's
// row, and everybody else who changes a day from that file waits for it: an import does this as its last write.
const tellImports = (orgId, days) => FACTS.days().dayChanged(query, orgId, days);
// F-5: the pledges these gifts pay. After the fund lines, as the hand edit always did.
async function pledges(orgId, ids) { for (const id of [...new Set(ids.filter(Boolean))].sort()) await deps.recalcPledgePayment(id, orgId); }

// A gift split over funds whose new amount its lines don't add up to -> the hand edit's sentence, or null.
function splitRefusal(cents, lines) {
  if (!lines || !lines.length) return null;
  const no = linesRefusal(cents / 100, lines.map(l => ({ fundId: l.fund_id, amount: l.amount })));
  return no ? no + LINES_MOVE_TOO : null;
}
async function linesOf(orgId, ids) {
  const out = new Map();
  if (ids.length) for (const l of await query("SELECT gift_id, fund_id, amount FROM gift_fund_lines WHERE org_id=? AND gift_id = ANY(?::text[])", [orgId, ids])) out.has(l.gift_id) ? out.get(l.gift_id).push(l) : out.set(l.gift_id, [l]);
  return out;
}

// moves: [{ giftId, before: { cents, date }, after: { cents, date } }], what an import keeps on itself (summary_json.giftUpdates).
// -> { done, kept }. done: the moves made, each with what else it changed, for Undo. kept: { move, who, cents, why } for a gift that is
// no longer as the person saw it. days: for tellImports(), which the import calls last. `back`: the import's Undo, from `after` to `before`; one already back is done.
async function moveGifts(orgId, moves, { who, importId = null, back = false } = {}) {
  const out = { done: [], kept: [], days: [] };
  for (let i = 0; i < (moves || []).length; i += PART) await SIG.together(() => somePart(orgId, moves.slice(i, i + PART), { who, importId, back }, out));
  if (back) await tellImports(orgId, out.days);
  return out;
}
async function somePart(orgId, moves, { who, importId, back }, out) {
  const ids = moves.map(m => m.giftId), early = await MANY.beingChanged(query, ids);
  const { people, gifts } = await MANY.holdWithPeople(query, orgId, ids.filter(id => !early.has(id)));
  const held = new Map(gifts.map(g => [g.id, g])), busy = await MANY.beingChanged(query, ids), lines = await linesOf(orgId, ids);
  const onDeposit = new Set((await query("SELECT gift_id FROM deposit_marks WHERE org_id=? AND gift_id = ANY(?::text[]) AND undone_at IS NULL", [orgId, ids])).map(r => r.gift_id));
  const [org] = await query("SELECT timezone FROM orgs WHERE id=?", [orgId]), today = orgTime.orgToday(org || {});   // ORG_TZ_SEAM_OK
  const go = [], is = (g, x) => storedCents(g.amount) === x.cents && day(g.date) === day(x.date);
  for (const m of moves) {
    const from = back ? m.after : m.before, to = back ? m.before : m.after, g = held.get(m.giftId);
    if (!g && !early.has(m.giftId)) { out.kept.push({ move: m, who: null, cents: from.cents, why: "gone" }); continue; }
    if (back && g && !is(g, from) && is(g, to)) { out.done.push(m); continue; }
    const keep = why => out.kept.push({ move: m, who: g && people.get(g.donor_id) ? people.get(g.donor_id).name : null, cents: g ? storedCents(g.amount) : from.cents, why });
    if (!g || busy.has(g.id) || !is(g, from)) { keep("changed"); continue; }
    const split = to.cents !== from.cents && splitRefusal(to.cents, lines.get(g.id));
    if (split) { keep(split); continue; }
    // "Deposited on its own day" follows the gift. A real deposit's day never does: it has a name, or a mark (server/core/deposits.js).
    const dep = back ? (m.dep && day(g.deposited_on) === m.dep.now && !g.deposit_ref ? { was: m.dep.now, now: m.dep.was } : null)
      : day(from.date) !== day(to.date) && to.date && g.deposited_on && day(g.deposited_on) === day(from.date) && !g.deposit_ref && !onDeposit.has(g.id) ? { was: day(g.deposited_on), now: day(to.date) } : null;
    go.push({ m, g, to, from, dep });
  }
  if (!go.length) return;
  const credits = back ? [] : await query("SELECT s.id, s.gift_id, s.amount FROM gift_soft_credits s WHERE s.org_id=? AND s.gift_id = ANY(?::text[]) AND s.pct IS NULL", [orgId, go.filter(x => x.to.cents < x.from.cents).map(x => x.g.id)]);
  const now = new Map((await query(`UPDATE gifts g SET amount = m.amount, date = m.date, scheduled_on = m.scheduled, deposited_on = COALESCE(m.dep, g.deposited_on)
      FROM jsonb_to_recordset(?::jsonb) AS m(id text, amount numeric, date text, scheduled text, dep text) WHERE g.id = m.id AND g.org_id = ? RETURNING g.*`,
    [JSON.stringify(go.map(x => ({ id: x.g.id, amount: x.to.cents / 100, date: day(x.to.date), scheduled: scheduledOn(x.to.date, today), dep: x.dep ? x.dep.now : null }))), orgId])).map(g => [g.id, g]));
  await GSIG.changedMany(orgId, "edited", go.map(x => [x.g, now.get(x.g.id)]), who);
  await carry(orgId, go.map(x => ({ before: x.g, after: now.get(x.g.id), amount: x.to.cents !== x.from.cents, date: day(x.to.date) !== day(x.from.date) })), out.days);
  if (back) await MANY.creditsBack(query, orgId, go.flatMap(x => x.m.credits || []));
  await pledges(orgId, go.map(x => x.g.pledge_id));
  if (back) await run("DELETE FROM interactions WHERE org_id=? AND donor_id = ANY(?::text[]) AND metadata->>'moved_by_import' = ? AND metadata->>'gift_id' = ANY(?::text[])", [orgId, [...new Set(go.map(x => x.g.donor_id))], importId, go.map(x => x.g.id)]);
  else await sayEdited(orgId, go, now, { who, importId, today });
  for (const { m, g, dep, to } of go) {
    const cut = credits.filter(c => c.gift_id === g.id && toCents(c.amount) > to.cents).map(c => ({ id: c.id, gift_id: g.id, amount: storedCents(c.amount) / 100, capped: to.cents / 100 }));
    out.done.push(back ? m : { ...m, donorId: g.donor_id, ...(dep ? { dep } : {}), ...(cut.length ? { credits: cut } : {}) });
  }
}

// "Gift edited" on each giver's timeline, as giftEdit.js says it for a hand edit.
async function sayEdited(orgId, go, now, { who, importId, today }) {
  const { humanDates } = await import("../../shared/displayDate.js");
  const rows = go.map(({ g, from, to }) => {
    const n = now.get(g.id), words = [from.cents !== to.cents && "amount", day(from.date) !== day(to.date) && "date"].filter(Boolean), said = words.join(", ") + " changed";
    const note = `Gift edited: the ${lineMoney(n.amount)} gift${n.date ? ` of ${day(n.date)}` : ""}. ${said.charAt(0).toUpperCase() + said.slice(1)}.`;
    return [newId("i"), orgId, g.donor_id, "activity", humanDates(note, today), today, who.id, who.name, JSON.stringify({ via: "gift_edit", gift_id: g.id, changed: words, ...(importId ? { moved_by_import: importId } : {}) })];
  });
  await run(`INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name,metadata) VALUES ${rows.map(() => "(?,?,?,?,?,?,?,?,?::jsonb)").join(",")}`, rows.flat());
}

// LEDGER-1: a thank-you still waiting was written about the old amount and day, so it is written again. A sent one is never touched.
// One kept on another gift of that day counts too: it names this one (the letter for a finished pledge names the pledge, and keeps its words).
async function redraft(orgId, giftIds) {
  if (!giftIds.length || !deps.queueThankYouDraft) return;
  const rows = await query(`SELECT DISTINCT g.id, g.donor_id, g.amount, g.fund_id, g.type FROM thank_you_drafts t JOIN gifts g ON g.id = t.gift_id AND g.org_id = t.org_id
      WHERE t.org_id=? AND (t.gift_id = ANY(?::text[]) OR (t.also_gift_ids && ?::text[] AND t.body NOT LIKE ?)) AND t.sent_at IS NULL AND t.skipped_at IS NULL`, [orgId, giftIds, giftIds, `%${require("../../shared/numbers/thanks").FINISHING}%`]);
  for (const g of rows) await deps.queueThankYouDraft(orgId, { giftId: g.id, donorId: g.donor_id, cents: toCents(g.amount) ?? 0, fundId: g.fund_id || null, type: g.type || "cash", force: true, replace: true })
    .catch(e => console.error("[gift-moved] redraft:", e.message));
}

module.exports = { mount, carry, tellImports, pledges, moveGifts, redraft, splitRefusal, linesOf };
