// server/connections/stripePayouts.js · WHICH STRIPE PAYOUT A CARD GIFT REACHED THE BANK IN.
//
// Stripe says what a payout was made of: its charges, its refunds and its fees. Steward reads that (refresh), keeps it
// (processor_payouts), and marks the gifts in it as deposited that day. QuickBooks' deposits are built from what is kept
// (server/qbo/payouts.js), and the deposits file names the payout.
//
// FIX-314: that ran only for an organization sending deposits to QuickBooks, so everyone else's card gifts read "not matched
// to a deposit" for ever. The hourly job readStripePayouts (routes/jobs.js) now reads for every organization with its own
// Stripe account and something whose payout it hasn't read (WAITING). Nothing waiting: Stripe isn't asked. What has waited over
// 14 days is asked about once a day.
//
// A PAYOUT THE BANK SENT BACK. Stripe can say "paid" and, within five business days, "failed". Once a day it is asked which
// (sentBack). Such a payout never reached the bank: its gifts come off it, and the later payout that carries the money again
// holds its lines too (stored), so those gifts go on that one, on its day.
"use strict";
const { query, run } = require("../../db");
const { forOrg, acrossOrgs } = require("../db/orgScope");
const { newId } = require("../shared/newId");
const { markPaidOut, takeOffPayout, stripeAccountOf } = require("../donors/refundFacts");
const { whole } = require("../../shared/numbers/booksGifts");
const { NOT_DEPOSITED } = require("../../shared/numbers/deposited");
const { REFUNDS_SQL } = require("../../shared/numbers/refundFacts");
const { fiscalYearToDate } = require("../../shared/numbers/fiscalYear");
const { addDays } = require("../../shared/numbers/orgTime");

const WHO = { id: "system:stripe/payouts", name: "Steward (Stripe payouts)" };
const PAGE = 100, MOST_LISTED = 500, MOST_PAYOUTS = 60, MOST_LINES = 2000;
const SOON_DAYS = 14;    // a payout takes days, so a younger gift is asked about every hour
const FAIL_DAYS = 14;    // Stripe says five business days; holidays and a day's slack
const BACK_DAYS = 90;    // just after a fiscal year starts, last year's final gifts are still on their way to the bank
let stripe = null;
const useStripe = s => { stripe = s; };   // server/finance/bookkeeping.js hands over the one donation client

// ── WHAT STRIPE PAID OUT ──────────────────────────────────────────────────
// Reads only; a payout is asked about once. A payout Stripe doesn't answer about is passed over and the rest are read, and the
// gifts in every payout already kept are matched whatever Stripe says today (`ok` is false then, so it is asked again). One it
// is still listing ("in_progress") waits for a later run, because its list can't be used before it is "completed". `marked` is
// how many gifts it put on a payout; `more`, that it left payouts for a later run.
const MOST_SILENT = 3;            // that many in a row without an answer, and the rest wait for the next run
const noAnswer = new Set();       // payouts Stripe didn't answer about, tried last next time so they never hold up the others
async function refresh(orgId, since) {
  const account = stripe ? await stripeAccountOf(orgId) : null;
  if (!account) return { ok: true, read: 0, marked: 0, more: false };
  const opts = { stripeAccount: account, timeout: 30000 };
  let read = 0, marked = 0, more = false, ok = true;
  const failed = e => { ok = false; console.error("[stripe-payouts]", orgId, e && e.message); };
  try {
    // From the newest payout kept, when that is earlier: one that came between two gifts can hold only a refund, or a gift a person put on
    // a day. Two weeks before it, for one that was passed over; never more than BACK_DAYS before the gift that waits.
    const [last] = await query("SELECT MAX(arrived_on) AS day FROM processor_payouts WHERE org_id=? AND provider='stripe'", [orgId]);
    const seen = last && last.day ? addDays(last.day, -FAIL_DAYS) : since, far = addDays(since, -BACK_DAYS);
    const list = await listed(opts, [seen < far ? far : seen, since].sort()[0], failed);
    const kept = new Set((await query(`SELECT payout_ref FROM processor_payouts WHERE org_id=? AND provider='stripe'`, [orgId])).map(r => r.payout_ref));
    const fresh = list.filter(x => !kept.has(x.id) && x.automatic !== false);
    const ready = fresh.filter(x => x.reconciliation_status !== "in_progress").sort((a, b) => noAnswer.has(a.id) - noAnswer.has(b.id) || a.arrival_date - b.arrival_date);
    more = ready.length > MOST_PAYOUTS || ready.length < fresh.length;
    let silent = 0;
    for (const p of ready.slice(0, MOST_PAYOUTS)) {
      try {
        const lines = await linesOf(p, opts);
        silent = 0; noAnswer.delete(p.id);
        if (!lines) continue;   // more lines than Steward will read: never keep half a payout
        // It brings back the money of one the bank refused: know which first, or wait for a later run.
        if (lines.some(l => l.kind === "returned") && !(await sentBack(orgId, addDays(since, -FAIL_DAYS))).ok) throw new Error("a payout that was sent back could not be read yet");
        await keep(orgId, p, lines);
        if (!read) { const EM = require("./everMoved"); await EM.markMoved(run, orgId, EM.STRIPE); }   // FIX-89 item 2
        read++;
      } catch (e) {
        failed(e); noAnswer.add(p.id);
        if (++silent >= MOST_SILENT) break;
      }
    }
  } catch (e) { failed(e); }
  try {
    const paidOut = new Map();
    for (const p of (await stored(orgId)).values()) for (const l of p.lines) if (l.kind === "charge" && l.pi) paidOut.set(l.pi, { ref: p.ref, day: p.day });
    marked = await markPaidOut(orgId, paidOut);
  } catch (e) { failed(e); }
  return { ok, read, marked, more, ...(ok ? {} : { sentence: "Stripe didn't answer, so Steward may not have the latest payouts." }) };
}
// An arrival date is a calendar day Stripe writes at midnight UTC; it is not a moment in the org's zone.
const keep = (orgId, p, lines, returnedBy = null) => run(
  `INSERT INTO processor_payouts (id,org_id,provider,payout_ref,amount_cents,arrived_on,lines,returned_by,created_by,created_by_name) VALUES (?,?,'stripe',?,?,?,?::jsonb,?,?,?)
   ON CONFLICT (org_id, provider, payout_ref) DO NOTHING`,
  [newId("ppo"), orgId, p.id, p.amount, new Date(p.arrival_date * 1000).toISOString().slice(0, 10), JSON.stringify(lines), returnedBy, WHO.id, WHO.name]);

// ── PAID, THEN SENT BACK ──────────────────────────────────────────────────
// Payouts since a day that Stripe now says failed. One already kept is marked; one that isn't is read and kept, so the payout
// that carries its money again can be told what was in it. Safe to run twice. Returns how many gifts came off.
async function sentBack(orgId, since) {
  const account = stripe ? await stripeAccountOf(orgId) : null, out = { ok: true, taken: 0 };
  if (!account) return out;
  const opts = { stripeAccount: account, timeout: 30000 }, failed = e => { out.ok = false; console.error("[stripe-payouts]", orgId, e && e.message); };
  for (const p of (await listed(opts, since, failed, "failed")).filter(x => x.automatic !== false)) {
    try {
      const back = p.failure_balance_transaction, by = (back && back.id) || back || p.id;
      const [was] = await query("SELECT returned_by, arrived_on FROM processor_payouts WHERE org_id=? AND provider='stripe' AND payout_ref=?", [orgId, p.id]);
      if (!was) {
        if (p.reconciliation_status === "in_progress") { out.ok = false; continue; }
        const lines = await linesOf(p, opts);
        if (lines) await keep(orgId, p, lines, by);
      } else if (was.returned_by !== by) await run("UPDATE processor_payouts SET returned_by=? WHERE org_id=? AND provider='stripe' AND payout_ref=?", [by, orgId, p.id]);
      if (was) out.taken += await takeOffPayout(orgId, p.id, was.arrived_on);
    } catch (e) { failed(e); }
  }
  return out;
}
// The payouts that arrived since. Stripe stopping half way: the ones it did list.
async function listed(opts, since, failed, status = "paid") {
  const from = Math.floor(new Date(`${since}T00:00:00Z`).getTime() / 1000) - 86400, list = [];
  try {
    for (let after; list.length < MOST_LISTED;) {
      const page = await stripe.payouts.list({ limit: PAGE, status, arrival_date: { gte: from }, ...(after ? { starting_after: after } : {}) }, opts);
      list.push(...(page.data || []).filter(p => (p.status || status) === status));
      if (!page.has_more || !(page.data || []).length) break;
      after = page.data[page.data.length - 1].id;
    }
  } catch (e) { failed(e); }
  return list;
}
// What one payout was made of, or null when it has more lines than Steward will read. The entry that put a failed payout's
// money back is kept as its own line (kind "returned"), under the id the failed payout names (returned_by).
async function linesOf(p, opts) {
  const PR = await import("../../shared/payoutReconcile.js"), txns = [];
  for (let after; txns.length < MOST_LINES;) {
    const page = await stripe.balanceTransactions.list({ payout: p.id, limit: PAGE, expand: ["data.source"], ...(after ? { starting_after: after } : {}) }, opts);
    txns.push(...(page.data || []));
    if (!page.has_more || !(page.data || []).length) {
      return [...PR.reconcilePayout(p, txns).rows.map(r => ({ id: r.id, kind: r.kind, type: r.type, gross: r.grossCents, fee: r.feeCents, net: r.netCents, pi: r.paymentIntent })),
        ...txns.filter(t => t.type === "payout_failure").map(t => ({ id: t.id, kind: "returned", type: t.type, gross: whole(t.amount), fee: whole(t.fee), net: whole(t.net), pi: null }))];
    }
    after = page.data[page.data.length - 1].id;
  }
  return null;
}
// Every payout that reached the bank: ref → { ref, bankCents, day, lines }. One the bank sent back isn't here; the payout
// that carried its money again has its lines, in place of the one entry that put the money back.
async function stored(orgId) {
  const rows = (await query(`SELECT payout_ref, amount_cents, arrived_on, lines, returned_by FROM processor_payouts WHERE org_id=?`, [orgId]))
    .map(r => ({ ref: r.payout_ref, bankCents: whole(r.amount_cents), day: r.arrived_on, by: r.returned_by, lines: typeof r.lines === "string" ? JSON.parse(r.lines) : r.lines }));
  const failed = rows.filter(r => r.by), back = new Map(failed.map(r => [r.by, r]));
  // Stripe names the entry that put the money back. Where it didn't (`by` is the payout itself), the one payout of those cents.
  const unnamed = l => { const same = failed.filter(r => r.by === r.ref && r.bankCents === l.gross); return same.length === 1 ? same[0] : null; };
  const linesIn = (r, seen) => r.lines.flatMap(l => { const was = l.kind === "returned" && (back.get(l.id) || unnamed(l));
    return was && !seen.includes(was.ref) ? linesIn(was, [...seen, was.ref]) : [l]; });
  return new Map(rows.filter(r => !r.by).map(r => [r.ref, { ref: r.ref, bankCents: r.bankCents, day: r.day, lines: failed.length ? linesIn(r, [r.ref]) : r.lines }]));
}

// ── EVERY HOUR, FOR WHOEVER IS WAITING ────────────────────────────────────
// What waits: a card gift on no deposit, the same ones markPaidOut may mark (never one from a file); one a person put on a day or a
// deposit, until a kept payout has its charge; and a refund of a card gift, until the kept payouts have taken out as much. The
// last two change nothing on a gift, but the deposits file needs their payout (FIX-314). The day is when it could first have been
// paid out: the day given, or the day it was written down when somebody has since moved its date later.
// Args: org, org, the first day that is "recent", org, org, org, the first day for any.
const GIVEN = "LEAST(LEFT(g.date, 10), to_char(g.created_at - INTERVAL '1 day', 'YYYY-MM-DD'))";
const WAITING = `WITH kept AS MATERIALIZED (SELECT l->>'pi' AS pi, l->>'kind' AS kind, (l->>'gross')::bigint AS gross
     FROM processor_payouts p CROSS JOIN LATERAL jsonb_array_elements(p.lines) l
    WHERE p.org_id = ? AND l->>'pi' IS NOT NULL AND (p.returned_by IS NULL OR EXISTS (
      SELECT 1 FROM processor_payouts n CROSS JOIN LATERAL jsonb_array_elements(n.lines) k WHERE n.org_id = ? AND k->>'kind' = 'returned'
         AND (k->>'id' = p.returned_by OR (p.returned_by = p.payout_ref AND (k->>'gross')::bigint = p.amount_cents)))))
  SELECT MIN(d) AS oldest, MIN(d) FILTER (WHERE d >= ?) AS recent FROM (
    SELECT ${GIVEN} AS d FROM gifts g
     WHERE g.org_id = ? AND g.stripe_payment_id IS NOT NULL AND g.import_id IS NULL AND g.refund_of IS NULL AND COALESCE(g.is_sample, false) = false
       AND ((COALESCE(g.deposit_ref, '') = '' AND ${NOT_DEPOSITED("g")}) OR NOT EXISTS (SELECT 1 FROM kept WHERE kept.kind = 'charge' AND kept.pi = g.stripe_payment_id))
    UNION ALL SELECT r.d FROM (SELECT b.stripe_payment_id AS pi, MAX(b.day) AS d, SUM(b.cents) AS cents FROM (${REFUNDS_SQL}) b WHERE b.stripe_payment_id IS NOT NULL GROUP BY 1) r
     WHERE r.cents > COALESCE((SELECT -SUM(kept.gross) FROM kept WHERE kept.kind = 'refund' AND kept.pi = r.pi), 0)) w
   WHERE d >= ?`;
const ASKED = "payoutsAskedOn", CHECKED = "payoutsCheckedOn";   // kept in orgs.stripe_money, beside what the hourly Stripe check keeps there (stripeMoney.js)

/** Returns { orgs, detail, summaryByOrg }: the organizations whose gifts it put on a payout, for the job's audit rows. */
async function readWaiting({ now = new Date(), onlyOrgId = null } = {}) {
  const orgs = await acrossOrgs("whose card gifts may be waiting on a payout", () => query(`SELECT id, timezone, vocabulary_json, stripe_money->>'${ASKED}' AS asked, stripe_money->>'${CHECKED}' AS checked FROM orgs
    WHERE stripe_account_id IS NOT NULL AND archived_at IS NULL AND (?::text IS NULL OR id = ?) ORDER BY id`, [onlyOrgId, onlyOrgId]));
  const out = { orgs: [], summaryByOrg: {}, detail: "" };
  let asked = 0, silent = 0;
  const note = (key, day, id) => run(`UPDATE orgs SET stripe_money = COALESCE(stripe_money, '{}'::jsonb) || jsonb_build_object(?::text, ?::text) WHERE id = ?`, [key, day, id]);
  if (!stripe) return out;
  for (const org of orgs) await forOrg(org.id, async () => {
    try {
      const { start, today } = fiscalYearToDate(org, 0, now), back = addDays(today, -BACK_DAYS), soon = addDays(today, -SOON_DAYS);
      const counted = (n, rest) => `${n.toLocaleString("en-US")} card ${n === 1 ? "gift" : "gifts"} ${rest}`, said = [];
      if (org.checked !== today) {
        // Once a day: did the bank send back a payout it was said to have taken? Nothing paid out lately, nothing asked.
        const [late] = await query("SELECT 1 FROM processor_payouts WHERE org_id = ? AND arrived_on >= ? LIMIT 1", [org.id, addDays(today, -FAIL_DAYS)]);
        if (late) {
          const b = await sentBack(org.id, addDays(today, -FAIL_DAYS));
          if (b.ok) await note(CHECKED, today, org.id);
          if (b.taken) { out.orgs.push(org.id); said.push(`Took ${counted(b.taken, `off a Stripe payout the bank sent back. ${b.taken === 1 ? "It goes" : "They go"} on the payout that brings the money.`)}`); out.summaryByOrg[org.id] = said[0]; }
        }
      }
      const [w] = await query(WAITING, [org.id, org.id, soon, org.id, org.id, org.id, start < back ? start : back]);
      const old = w && w.oldest && w.oldest < soon && org.asked !== today, since = w && (old ? w.oldest : w.recent);
      if (!since) return;
      asked++;
      const r = await refresh(org.id, since);
      if (!r.ok) silent++;
      // Stripe didn't answer about all of it, or left payouts for a later run: today's look isn't done yet.
      if (old && r.ok && !r.more) await note(ASKED, today, org.id);
      if (!r.marked) return;
      if (!out.orgs.includes(org.id)) out.orgs.push(org.id);
      said.push(`Matched ${counted(r.marked, `to the Stripe ${r.marked === 1 ? "payout it" : "payouts they"} reached the bank in.`)}`);
      out.summaryByOrg[org.id] = said.join(" ");
    } catch (e) { console.error("[stripe-payouts]", org.id, e && e.message); }
  });
  out.detail = `asked about ${asked}, matched gifts for ${out.orgs.length}, no answer for ${silent}`;
  return out;
}

module.exports = { useStripe, refresh, stored, sentBack, readWaiting, ASKED, SOON_DAYS };
