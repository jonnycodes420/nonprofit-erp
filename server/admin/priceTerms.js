// server/admin/priceTerms.js · PRICING-2 item 4. PER-ORG PRICE TERMS, SET BY JONATHAN ON /ops.
//
// A term is one row in org_price_terms: a negotiated rate, setup waived, free
// until a date, or a quote for an org over 10,000 records. Each carries the
// reason Jonathan typed and the actor stamp. One open term of each kind per
// org: a new one ends the old (ended_at, ended_by), nothing is deleted.
// shared/pricing.js priceFor reads the open terms, so Billing, the band check
// and /ops all say the same price. No org is named in code: the terms are data.
"use strict";
const { newId } = require("../shared/newId");
const P = require("../../shared/pricing.js");

const KINDS = ["rate", "setup_waived", "free_until", "quote"];
const KIND_WORDS = { rate: "Negotiated rate", setup_waived: "Setup waived", free_until: "Free until", quote: "Quote" };
const COLS = "id, org_id, kind, monthly_cents, annual_cents, until_on::text AS until_on, reason, stripe_price_monthly, stripe_price_annual, created_at, created_by, created_by_name";

const openTermsFor = async (query, orgId) =>
  query(`SELECT ${COLS} FROM org_price_terms WHERE org_id = ? AND ended_at IS NULL ORDER BY created_at`, [orgId]);

async function openTermsByOrg(query, orgIds) {
  const ids = [...new Set((orgIds || []).filter(Boolean))];
  const out = Object.fromEntries(ids.map(id => [id, []]));
  if (!ids.length) return out;
  for (const t of await query(`SELECT ${COLS} FROM org_price_terms WHERE org_id = ANY(?) AND ended_at IS NULL ORDER BY created_at`, [ids]))
    out[t.org_id].push(t);
  return out;
}

const cents = v => (v === "" || v == null ? null : Math.round(Number(v) * 100));
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// The body a person sends → the row, or { error, message } in words.
function readTerm(body = {}) {
  const kind = String(body.kind || "");
  if (!KINDS.includes(kind)) return { error: "bad_kind", message: "Pick a term: a negotiated rate, setup waived, free until a date, or a quote." };
  const reason = String(body.reason || "").trim();
  if (reason.length < 3) return { error: "no_reason", message: "Say why, in a few words. Every term carries its reason." };
  const monthly = cents(body.monthlyUsd), annual = cents(body.annualUsd);
  const until = body.untilOn ? String(body.untilOn).slice(0, 10) : null;
  if ((kind === "rate" || kind === "quote") && !(Number.isInteger(monthly) && monthly >= 0))
    return { error: "bad_amount", message: "Enter the monthly price in dollars (0 is allowed for a rate)." };
  if (kind === "quote" && monthly === 0) return { error: "bad_amount", message: "A quote needs a monthly price above $0. For free, use Free until." };
  if (annual != null && !(Number.isInteger(annual) && annual >= 0)) return { error: "bad_amount", message: "Enter the annual price in dollars, or leave it empty for ten times the monthly." };
  if (kind === "free_until" && !(until && DAY.test(until))) return { error: "bad_date", message: "Pick the last free day." };
  return {
    kind, reason: reason.slice(0, 500),
    monthly_cents: kind === "rate" || kind === "quote" ? monthly : null,
    annual_cents: kind === "rate" || kind === "quote" ? (annual != null ? annual : P.annualUsd(monthly)) : null,
    until_on: kind === "free_until" ? until : null,
  };
}

async function endTerm(run, id, actor) {
  await run(`UPDATE org_price_terms SET ended_at = NOW(), ended_by = ?, ended_by_name = ? WHERE id = ? AND ended_at IS NULL`,
    [actor.id, actor.name, id]);
}

// Set one term: the open term of the same kind ends first, in the same transaction.
async function setTerm({ query, withTransaction, runTx }, orgId, term, actor) {
  const id = newId("opt");
  await withTransaction(async client => {
    const tx = (sql, args) => runTx(client, sql, args);
    await tx(`UPDATE org_price_terms SET ended_at = NOW(), ended_by = ?, ended_by_name = ? WHERE org_id = ? AND kind = ? AND ended_at IS NULL`,
      [actor.id, actor.name, orgId, term.kind]);
    await tx(`INSERT INTO org_price_terms (id, org_id, kind, monthly_cents, annual_cents, until_on, reason, created_by, created_by_name)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, orgId, term.kind, term.monthly_cents, term.annual_cents, term.until_on, term.reason, actor.id, actor.name]);
  });
  const [row] = await query(`SELECT ${COLS} FROM org_price_terms WHERE id = ?`, [id]);
  return row;
}

// One sentence for a term, as /ops lists it.
function termSentence(t) {
  const usd = c => "$" + (c / 100).toLocaleString("en-US");
  if (t.kind === "rate") return `${usd(t.monthly_cents)} a month, or ${usd(t.annual_cents)} a year.`;
  if (t.kind === "quote") return `Quoted at ${usd(t.monthly_cents)} a month, or ${usd(t.annual_cents)} a year.`;
  if (t.kind === "free_until") return `Free through ${t.until_on}.`;
  return "No setup fee.";
}

// AN ORG'S SIGNED ORDERS, one rule for the price below and for what may move one (FIX-293): an order (order_json) that is
// signed or completed, by card or by check. ON_ORDER is a condition on a statement whose FROM is orgs.
const SIGNED_ORDERS = org => `FROM start_links l WHERE l.org_id = ${org} AND l.order_json IS NOT NULL AND l.status IN ('signed', 'completed')`;
const ON_ORDER = `EXISTS (SELECT 1 ${SIGNED_ORDERS("orgs.id")})`;

// THE ONE PRICE, for many orgs in three statements: each org's row, its
// record count (shared/numbers/records.js) and its open terms, through
// shared/pricing.js priceFor. Billing, the band check and /ops read this.
async function priceOfOrgs(query, orgIds, { at = new Date() } = {}) {
  const ids = [...new Set((orgIds || []).filter(Boolean))];
  if (!ids.length) return {};
  const R = require("../../shared/numbers/records");
  const { orgToday } = require("../../shared/numbers/orgTime");
  const [orgs, counts, terms] = await Promise.all([
    // ORDER-2: the org's newest signed order rides this same read (an org already paying when it signed
    // keeps what Stripe bills: its order recorded the paper, not a price change).
    query(`SELECT o.id, o.plan, o.timezone, o.billing_mrr_cents, o.custom_price_cents,
                  ord.price_cents AS order_price_cents, ord.order_json->>'interval' AS order_interval, ord.order_json->>'setupFeeCents' AS order_setup_cents, ord.order_number,
                  ord.order_json->>'planName' AS order_plan_name
             FROM orgs o
             LEFT JOIN LATERAL (SELECT l.price_cents, l.order_json, l.order_number ${SIGNED_ORDERS("o.id")}
                                   AND COALESCE(l.order_json->>'subscribed', 'false') <> 'true'
                                 ORDER BY l.signed_at DESC NULLS LAST LIMIT 1) ord ON true
            WHERE o.id = ANY(?)`, [ids]),
    R.countRecordsFor(query, ids),
    openTermsByOrg(query, ids),
  ]);
  const out = {};
  for (const o of orgs) {
    const records = counts[o.id] || 0;
    out[o.id] = { records, terms: terms[o.id] || [],
      price: P.priceFor({ org: o, records, terms: terms[o.id] || [], today: orgToday(o, at), order: orderOf(o) }) };
  }
  return out;
}
// The signed order as priceFor reads it: its figures from shared/numbers/orderFigures.js, nowhere else.
function orderOf(o) {
  if (!(Number(o.order_price_cents) > 0)) return null;
  const F = require("../../shared/numbers/orderFigures");
  const iv = o.order_interval === "year" ? "year" : "month";
  return { interval: iv === "year" ? "yearly" : "monthly", monthlyCents: F.perMonthCents(o.order_price_cents, iv),
    yearlyCents: F.perYearCents(o.order_price_cents, iv), words: F.priceWords(o.order_price_cents, iv), number: o.order_number || null,
    setupCents: Number(o.order_setup_cents) || 0, planName: o.order_plan_name || null };
}
const priceOfOrg = async (query, orgId, opts) => (await priceOfOrgs(query, [orgId], opts))[orgId] || null;

module.exports = { ON_ORDER, priceOfOrgs, priceOfOrg, KINDS, KIND_WORDS, openTermsFor, openTermsByOrg, readTerm, setTerm, endTerm, termSentence };
