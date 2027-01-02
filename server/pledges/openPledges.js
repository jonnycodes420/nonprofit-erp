// server/pledges/openPledges.js · FIX-269. WHICH OPEN PLEDGE DOES A GIFT FROM A FILE OR A FIRST READ PAY?
//
// One rule for every way in that brings gifts from the past (`history`): the amount is exactly an unpaid part's, the oldest
// part due first, the oldest gift first, and the gift was given ON OR AFTER THE PLEDGE'S DAY. That is the day it was added in
// Steward, or its first due date when that is earlier (somebody typing a late promise). So years of history never pay a new
// pledge. The preview and the write both ask choose(), so they can't disagree.
"use strict";
const SHOW = 50, HISTORY_DAYS = 30;   // a gift this close before the pledge's day is said, and she can count it
const { storedCentsOr0 } = require("../money/cents"), { sumCents } = require("../../shared/numbers/money"), CORE = () => require("../core/pledgePaid");
const back = (d, n) => new Date(Date.parse(d + "T00:00:00Z") - n * 864e5).toISOString().slice(0, 10);

async function openParts(query, orgId, donorIds, { exceptImport = null } = {}) {
  const ids = [...new Set(donorIds.filter(Boolean))];
  if (!ids.length) return [];
  const rows = await query(
    `SELECT i.id, i.pledge_id, i.seq, LEFT(i.due_date::text, 10) AS due, i.amount, p.donor_id, p.amount AS promised, ${require("../../shared/numbers/pledges").PAID_OF("p")} AS paid,
            LEAST(to_char(p.created_at AT TIME ZONE ?, 'YYYY-MM-DD'),
                  (SELECT MIN(LEFT(f.due_date::text, 10)) FROM pledge_installments f WHERE f.pledge_id = p.id AND f.org_id = p.org_id)) AS since
       FROM pledges p JOIN pledge_installments i ON i.pledge_id = p.id AND i.org_id = p.org_id
      WHERE p.org_id = ? AND p.donor_id = ANY(?::text[]) AND p.status = 'open' AND i.paid_gift_id IS NULL AND (?::text IS NULL OR p.import_id IS DISTINCT FROM ?)
      ORDER BY i.due_date ASC NULLS LAST, i.seq ASC, i.id ASC`, [await CORE().timezoneOf(query, orgId), orgId, ids, exceptImport, exceptImport]);
  return rows.map(({ amount, promised, paid, ...r }) => ({ ...r, cents: storedCentsOr0(amount), leftCents: storedCentsOr0(promised) - storedCentsOr0(paid) }));
}

// gifts: [{ key, donorId, cents, date, part }] -> { pays: Map(key -> part), near: Map(key -> part) }
// `part`: the one this gift was given when the whole file was asked about. It keeps it, whatever part of the file is being written,
// unless somebody else paid it since.
function choose(gifts, parts, { today }) {
  const pays = new Map(), near = new Map(), used = new Set(), left = new Map(parts.map(p => [p.pledge_id, p.leftCents]));
  const byDonor = new Map();
  for (const p of parts) (byDonor.get(p.donor_id) || byDonor.set(p.donor_id, []).get(p.donor_id)).push(p);
  const can = gifts.filter(g => g.donorId && g.date && g.cents > 0 && String(g.date).slice(0, 10) <= today && byDonor.has(g.donorId));
  const take = (g, ok) => {
    const p = byDonor.get(g.donorId).find(x => !used.has(x.id) && x.cents === g.cents && left.get(x.pledge_id) >= g.cents && ok(x));
    if (!p) return null;
    used.add(p.id); left.set(p.pledge_id, left.get(p.pledge_id) - g.cents); return p;
  };
  const day = g => String(g.date).slice(0, 10);
  for (const g of can) if (g.part) { const p = take(g, x => x.id === g.part); if (p) (day(g) >= p.since ? pays : near).set(g.key, p); }
  for (const g of [...can].sort((a, b) => day(a).localeCompare(day(b)))) if (!pays.has(g.key) && !near.has(g.key)) { const p = take(g, x => day(g) >= x.since); if (p) pays.set(g.key, p); }
  for (const g of [...can].sort((a, b) => day(b).localeCompare(day(a)))) if (!pays.has(g.key) && !near.has(g.key)) { const p = take(g, x => day(g) < x.since && day(g) >= back(x.since, HISTORY_DAYS)); if (p) near.set(g.key, p); }
  return { pays, near };
}

// The write, for gifts already saved, in a handful of statements however many they are. -> Map(giftId -> { installmentId, pledgeId }).
// The pledges are held first, so a part somebody else pays at the same moment stays theirs and no gift is put on a pledge it didn't pay.
// `which`: what she counts, for all of them or said on each gift.
function payOpen(x, o) { return require("../db/query").inOneStep(() => payHeld(x, o)); }
async function payHeld({ query, run }, { orgId, gifts, today, which = "open", exceptImport = null, putOnPledge }) {
  const out = new Map(), ids = [...new Set(gifts.map(g => g.donorId).filter(Boolean))];
  if (!ids.length) return out;
  await query("SELECT id FROM pledges WHERE org_id=? AND donor_id = ANY(?::text[]) AND status='open' ORDER BY id FOR NO KEY UPDATE", [orgId, ids]);
  const parts = await openParts(query, orgId, ids, { exceptImport });
  if (!parts.length) return out;
  const c = choose(gifts.map(g => ({ ...g, key: g.giftId })), parts, { today });
  const says = new Map(gifts.map(g => [g.giftId, g.which || which])), list = [...[...c.pays].filter(([k]) => says.get(k) !== "near"), ...[...c.near].filter(([k]) => says.get(k) !== "open")];
  if (!list.length) return out;
  const won = new Set((await query(
    `UPDATE pledge_installments i SET paid_gift_id = v.gift, paid_at = NOW() FROM unnest(?::text[], ?::text[]) AS v(gift, part)
      WHERE i.id = v.part AND i.org_id = ? AND i.paid_gift_id IS NULL RETURNING i.id`, [list.map(([g]) => g), list.map(([, p]) => p.id), orgId])).map(r => r.id));
  const put = list.filter(([, p]) => won.has(p.id));
  await putOnPledge({ run }, orgId, put.map(([g]) => g), put.map(([, p]) => p.pledge_id));
  for (const [giftId, p] of put) out.set(giftId, { installmentId: p.id, pledgeId: p.pledge_id });
  return out;
}
// Where these pledges stand once their gifts are on them: recalcPledgePayment's rule, in one statement. An open pledge that isn't
// paid in full changes nothing. -> [{ id, giftId }] of the ones that are finished now, and by which gift.
async function finished({ query }, orgId, pledgeIds) {
  if (!pledgeIds.length) return [];
  const done = (await query(
    `UPDATE pledges p SET status='fulfilled', fulfilled_at=COALESCE(p.fulfilled_at, NOW()), next_reminder_at=NULL, updated_at=NOW(), surplus_amount=GREATEST(0, ROUND((v.paid - p.amount)::numeric, 2))
       FROM (SELECT p.id, ${require("../../shared/numbers/pledges").PAID_OF("p")} AS paid FROM pledges p WHERE p.org_id=? AND p.id = ANY(?::text[])) v
      WHERE p.id=v.id AND p.org_id=? AND p.status='open' AND p.amount > 0 AND ROUND(v.paid::numeric, 2) >= ROUND(p.amount::numeric, 2) RETURNING p.id`, [orgId, pledgeIds, orgId]));
  const last = await CORE().lastGiftOn(query, orgId, done.map(d => d.id));
  for (const d of done) d.giftId = last.get(d.id) || null;
  if (done.length) await query("UPDATE pledges p SET fulfilled_gift_id = v.gift FROM unnest(?::text[], ?::text[]) AS v(id, gift) WHERE p.id = v.id AND p.org_id = ? RETURNING p.id", [done.map(d => d.id), done.map(d => d.giftId), orgId]);
  // a pledge that is paid cannot be late: what is left of its schedule closes with it, as onPledgeSettled does
  if (done.length) await query("UPDATE pledge_installments SET paid_at=COALESCE(paid_at, NOW()) WHERE org_id=? AND pledge_id = ANY(?::text[]) AND paid_gift_id IS NULL RETURNING id", [orgId, done.map(d => d.id)]);
  return done;
}

const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0 });
const words = d => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
// The preview's two lines: gifts that pay, ticked; and the ones given just before the pledge was added, unticked. giftOf: a chosen gift's key -> what to say of it.
function lines(c, giftOf, answers = {}) {
  const list = m => [...m].map(([k, p]) => { const g = giftOf(k); return { rowId: g.rowId, pledgeId: p.pledge_id, line: g.line, who: g.who, cents: g.cents, date: g.date, due: p.due, since: p.since,
    sentence: `${g.line ? `Row ${g.line}: ` : ""}${g.who}, ${usd(g.cents)} on ${words(String(g.date).slice(0, 10))}, for the ${usd(p.cents)} due${p.due ? ` ${words(p.due)}` : ""}` }; }).sort((a, b) => (a.line || 0) - (b.line || 0));
  const sum = rows => ({ count: rows.length, pledges: new Set(rows.map(r => r.pledgeId)).size, cents: sumCents(rows), rows });
  const p = sum(list(c.pays)), n = sum(list(c.near)), one = n.count === 1;
  const many = x => `${x.count === 1 ? "1 gift" : x.count.toLocaleString("en-US") + " gifts"} (${usd(x.cents)})`, on = x => (x.pledges === 1 ? "an open pledge" : `${x.pledges.toLocaleString("en-US")} open pledges`);
  if (p.count) p.sentence = `${many(p)} ${p.count === 1 ? "matches" : "match"} ${on(p)}.`;
  if (n.count) n.sentence = `${many(n)} ${one ? "matches" : "match"} ${on(n)}, but ${one ? "was" : "were"} given before the ${n.pledges === 1 ? "pledge was" : "pledges were"} added.`;
  for (const x of [p, n]) { x.more = Math.max(0, x.rows.length - SHOW); x.rows = x.rows.slice(0, SHOW); }
  return p.count || n.count ? { pays: { ...p, on: answers.payPledges !== false }, near: { ...n, on: answers.payOlderPledges === true } } : null;
}
// The preview of the spreadsheet reader: u.pledgePays, from the plan that will be written.
async function preview(query, { orgId, u, idOf, today, answers = {} }) {
  const c = await ofPlan(query, { orgId, u, idOf, today }), byRow = new Map(u.gifts.map(g => [g.rowId, g]));
  // a row with no name says whose pledge it is, not the email it came with
  const nameless = [...c.pays.keys(), ...c.near.keys()].map(k => byRow.get(k)).filter(g => g.onlyEmail), name = nameless.length ? await require("../core/orgRow").namesOf(query, orgId, nameless.map(g => idOf(g.personKey))) : new Map();
  u.pledgePays = lines(c, k => { const g = byRow.get(k), who = g.onlyEmail && name.get(idOf(g.personKey)); return who ? { ...g, who } : g; }, answers);
}
// The plan's gifts and the parts they pay, asked once for the whole file, by the preview and by the write. One the same file says was
// given back in full pays nothing.
async function ofPlan(query, { orgId, u, idOf, today, exceptImport = null }) {
  const back = new Set((u.refunds || []).filter(r => r.full).map(r => r.refundOf));
  const gifts = u.gifts.filter(g => plain(g) && !back.has(g.rowId)).map(g => ({ key: g.rowId, donorId: idOf(g.personKey), cents: g.cents, date: g.date }));
  return choose(gifts, await openParts(query, orgId, gifts.map(g => g.donorId), { exceptImport }), { today });
}
// What recordGifts is told of each row, from that one answer and her two boxes: row -> { applyInstallment, pledgePart }
async function forWrite(query, { answers, ...o }) {
  const c = await ofPlan(query, o);
  return rowId => told(c, rowId, answers);
}
const told = (c, key, a) => (c.pays.has(key) && a.payPledges !== false ? { applyInstallment: "open", pledgePart: c.pays.get(key).id }
  : c.near.has(key) && a.payOlderPledges === true ? { applyInstallment: "near", pledgePart: c.near.get(key).id } : { applyInstallment: false });
// What the write is told for a row: which of the two groups she counts.
const modeOf = (g, a) => (plain(g) ? counts(a) : false);
const counts = a => (a.payPledges !== false ? (a.payOlderPledges === true ? "both" : "open") : a.payOlderPledges === true ? "near" : false);
// A row that can pay a pledge nobody named: a dated gift, not a pledge payment of this file's own pledge, a company's match, a refund, an auction buy or goods.
const plain = g => g.kind === "gift" && !g.alreadyHere && !!g.date && !g.pledgeOf && !g.match && !g.companyMatch && !g.inKind && g.method !== "In-kind" && !(g.auction && g.auction.fmvCents != null) && g.cents > 0;

// What an import's gifts paid on pledges that aren't its own: said on its receipt and by Undo, from the rows as they stand.
async function paidByImport(query, orgId, importId) {
  const on = await CORE().importedPayments(query, orgId, importId);
  const stands = on.length ? await query("SELECT id, status FROM pledges WHERE org_id = ? AND id = ANY(?::text[]) AND import_id IS DISTINCT FROM ?", [orgId, [...new Set(on.map(g => g.pledgeId))], importId]) : [], others = new Set(stands.map(p => p.id));
  // owed again if the gifts go: what was kept of them, on the pledges nobody wrote off or called off
  const live = new Set(stands.filter(p => p.status === "open" || p.status === "fulfilled").map(p => p.id)), again = on.filter(g => live.has(g.pledgeId));
  const paid = on.filter(g => others.has(g.pledgeId)), shown = paid.slice(0, 51);
  const due = new Map(shown.length ? (await query("SELECT paid_gift_id, LEFT(due_date::text, 10) AS due FROM pledge_installments WHERE org_id = ? AND paid_gift_id = ANY(?::text[])", [orgId, shown.map(g => g.id)])).map(i => [i.paid_gift_id, i.due]) : []);
  return { ids: [...others], gifts: paid.length, pledges: others.size, cents: sumCents(paid), owed: { pledges: live.size, cents: sumCents(again.map(g => ({ cents: g.keptCents }))) },
    rows: shown.map(g => ({ donorId: g.donorId, sentence: `${g.name}, ${usd(g.cents)} on ${words(g.date)}${due.get(g.id) ? `, for the ${usd(g.cents)} due ${words(due.get(g.id))}` : ""}` })) };
}
const paidWords = r => (r && r.pledges ? `${r.gifts === 1 ? "1 gift" : r.gifts.toLocaleString("en-US") + " gifts"} (${usd(r.cents)}) paid ${r.pledges === 1 ? "an open pledge" : r.pledges.toLocaleString("en-US") + " open pledges"}.` : null);
const owedWords = said => { const r = said && (said.owed || said); return r && r.pledges ? ` The ${usd(r.cents)} it paid on ${r.pledges === 1 ? "1 pledge" : r.pledges.toLocaleString("en-US") + " pledges"} is owed again. Steward sends no reminder about ${r.pledges === 1 ? "it" : "them"} for 7 days.` : ""; };

// After an undo: an overdue pledge that is owed again waits a week before Steward writes to the donor by itself, so the file can come in again.
const waitAWeek = (run, orgId, r) => (r && r.ids && r.ids.length ? run(`UPDATE pledges p SET first_overdue_at = COALESCE(first_overdue_at, NOW()), next_reminder_at = NOW() + INTERVAL '7 days'
    WHERE org_id = ? AND id = ANY(?::text[]) AND status = 'open' AND COALESCE(reminder_step, 0) < 4 AND (first_overdue_at IS NOT NULL OR EXISTS (SELECT 1 FROM pledge_installments i WHERE i.pledge_id = p.id AND i.paid_gift_id IS NULL AND LEFT(i.due_date::text, 10) < to_char(NOW(), 'YYYY-MM-DD')))`, [orgId, r.ids]) : null);

module.exports = { told, counts, forWrite, lines, finished, waitAWeek, modeOf, openParts, choose, payOpen, preview, plain, paidByImport, paidWords, owedWords };
