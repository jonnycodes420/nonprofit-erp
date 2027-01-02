// server/connections/stripePayouts.js · WHICH STRIPE PAYOUT A CARD GIFT REACHED THE BANK IN.
//
// Stripe says what a payout was made of: its charges, its refunds and its fees. Steward reads that (refresh), keeps it
// (processor_payouts), and marks the gifts in it as deposited that day. QuickBooks' deposits are built from what is kept
// (server/qbo/payouts.js), and the deposits file names the payout.
//
// FIX-314: that ran only for an organization sending deposits to QuickBooks, so everyone else's card gifts read "not matched
// to a deposit" for ever. The hourly job readStripePayouts (routes/jobs.js) now reads for every organization with its own
// Stripe account and a card gift on no deposit. Nothing waiting: Stripe isn't asked. A gift that has waited over 14 days is
// asked about once a day.
"use strict";
const { query, run } = require("../../db");
const { forOrg, acrossOrgs } = require("../db/orgScope");
const { newId } = require("../shared/newId");
const { markPaidOut, stripeAccountOf } = require("../donors/refundFacts");
const { whole } = require("../../shared/numbers/booksGifts");
const { NOT_DEPOSITED } = require("../../shared/numbers/deposited");
const { fiscalYearToDate } = require("../../shared/numbers/fiscalYear");
const { addDays } = require("../../shared/numbers/orgTime");

const WHO = { id: "system:stripe/payouts", name: "Steward (Stripe payouts)" };
const PAGE = 100, MOST_LISTED = 500, MOST_PAYOUTS = 60, MOST_LINES = 2000;
const SOON_DAYS = 14;    // a payout takes days, so a younger gift is asked about every hour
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
    const list = await listed(opts, since, failed);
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
        // An arrival date is a calendar day Stripe writes at midnight UTC; it is not a moment in the org's zone.
        const day = new Date(p.arrival_date * 1000).toISOString().slice(0, 10);
        await run(`INSERT INTO processor_payouts (id,org_id,provider,payout_ref,amount_cents,arrived_on,lines,created_by,created_by_name) VALUES (?,?,'stripe',?,?,?,?::jsonb,?,?)
                   ON CONFLICT (org_id, provider, payout_ref) DO NOTHING`, [newId("ppo"), orgId, p.id, p.amount, day, JSON.stringify(lines), WHO.id, WHO.name]);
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
// The payouts that arrived since. Stripe stopping half way: the ones it did list.
async function listed(opts, since, failed) {
  const from = Math.floor(new Date(`${since}T00:00:00Z`).getTime() / 1000) - 86400, list = [];
  try {
    for (let after; list.length < MOST_LISTED;) {
      const page = await stripe.payouts.list({ limit: PAGE, status: "paid", arrival_date: { gte: from }, ...(after ? { starting_after: after } : {}) }, opts);
      list.push(...(page.data || []));
      if (!page.has_more || !(page.data || []).length) break;
      after = page.data[page.data.length - 1].id;
    }
  } catch (e) { failed(e); }
  return list;
}
// What one payout was made of, or null when it has more lines than Steward will read.
async function linesOf(p, opts) {
  const PR = await import("../../shared/payoutReconcile.js"), txns = [];
  for (let after; txns.length < MOST_LINES;) {
    const page = await stripe.balanceTransactions.list({ payout: p.id, limit: PAGE, expand: ["data.source"], ...(after ? { starting_after: after } : {}) }, opts);
    txns.push(...(page.data || []));
    if (!page.has_more || !(page.data || []).length) return PR.reconcilePayout(p, txns).rows.map(r => ({ id: r.id, kind: r.kind, type: r.type, gross: r.grossCents, fee: r.feeCents, net: r.netCents, pi: r.paymentIntent }));
    after = page.data[page.data.length - 1].id;
  }
  return null;
}
const stored = async orgId => new Map((await query(`SELECT payout_ref, amount_cents, arrived_on, lines FROM processor_payouts WHERE org_id=?`, [orgId]))
  .map(r => [r.payout_ref, { ref: r.payout_ref, bankCents: whole(r.amount_cents), day: r.arrived_on, lines: typeof r.lines === "string" ? JSON.parse(r.lines) : r.lines }]));

// ── EVERY HOUR, FOR WHOEVER IS WAITING ────────────────────────────────────
// The day a waiting gift could first have been paid out: the day given, or the day it was written down when somebody has
// since moved its date later. The same gifts markPaidOut may mark: never one from a file, never one a person put on a deposit.
const GIVEN = "LEAST(LEFT(g.date, 10), to_char(g.created_at - INTERVAL '1 day', 'YYYY-MM-DD'))";
const WAITING = `SELECT MIN(d) AS oldest, MIN(d) FILTER (WHERE d >= ?) AS recent FROM (SELECT ${GIVEN} AS d FROM gifts g
   WHERE g.org_id = ? AND g.stripe_payment_id IS NOT NULL AND g.import_id IS NULL AND g.refund_of IS NULL AND COALESCE(g.is_sample, false) = false
     AND COALESCE(g.deposit_ref, '') = '' AND ${NOT_DEPOSITED("g")}) w WHERE d >= ?`;
const ASKED = "payoutsAskedOn";   // kept in orgs.stripe_money, beside what the hourly Stripe check keeps there (stripeMoney.js)

/** Returns { orgs, detail, summaryByOrg }: the organizations whose gifts it put on a payout, for the job's audit rows. */
async function readWaiting({ now = new Date(), onlyOrgId = null } = {}) {
  const orgs = await acrossOrgs("whose card gifts may be waiting on a payout", () => query(`SELECT id, timezone, vocabulary_json, stripe_money->>'${ASKED}' AS asked FROM orgs
    WHERE stripe_account_id IS NOT NULL AND archived_at IS NULL AND (?::text IS NULL OR id = ?) ORDER BY id`, [onlyOrgId, onlyOrgId]));
  const out = { orgs: [], summaryByOrg: {}, detail: "" };
  let asked = 0, silent = 0;
  if (!stripe) return out;
  for (const org of orgs) await forOrg(org.id, async () => {
    try {
      const { start, today } = fiscalYearToDate(org, 0, now), back = addDays(today, -BACK_DAYS), soon = addDays(today, -SOON_DAYS);
      const [w] = await query(WAITING, [soon, org.id, start < back ? start : back]);
      const old = w && w.oldest && w.oldest < soon && org.asked !== today, since = w && (old ? w.oldest : w.recent);
      if (!since) return;
      asked++;
      const r = await refresh(org.id, since);
      if (!r.ok) silent++;
      // Stripe didn't answer about all of it, or left payouts for a later run: today's look isn't done yet.
      if (old && r.ok && !r.more) await run(`UPDATE orgs SET stripe_money = COALESCE(stripe_money, '{}'::jsonb) || jsonb_build_object('${ASKED}', ?::text) WHERE id = ?`, [today, org.id]);
      if (!r.marked) return;
      out.orgs.push(org.id);
      out.summaryByOrg[org.id] = `Matched ${r.marked.toLocaleString("en-US")} card ${r.marked === 1 ? "gift" : "gifts"} to the Stripe ${r.marked === 1 ? "payout it" : "payouts they"} reached the bank in.`;
    } catch (e) { console.error("[stripe-payouts]", org.id, e && e.message); }
  });
  out.detail = `asked about ${asked}, matched gifts for ${out.orgs.length}, no answer for ${silent}`;
  return out;
}

module.exports = { useStripe, refresh, stored, readWaiting, ASKED, SOON_DAYS };
