#!/usr/bin/env node
// FIX-323 · MONEY PAID THROUGH A LINK STEWARD MADE THAT IS NO GIFT IN STEWARD, COUNTED BY ORG.
//
// Until FIX-323 a payment on "Send a payment link" or on a campaign's "Copy Donation Link" reached the organization's Stripe
// account and was never written down as a gift. This asks Stripe for every link Steward made and every payment on each, and
// says where each payment without a gift stands:
//   on Finance's list        a person can press Record it there now
//   not a gift               a person said so in Finance
//   removed by a person      it was a gift, and somebody took it out
//   waiting on "Same gift?"  a person has the question
//   maybe typed by hand      a gift of the same amount, with no online payment on it, within 7 days, for the person who paid or
//                            the one the link was made for. One such gift accounts for one payment
//   nowhere                  only Stripe has it
//
// READ ONLY, on both sides. The database session is read-only before the first SELECT, Stripe is only listed, and there is
// no --apply. It prints organization ids, counts, dollars and days: no names, no emails. Money given back in full, or lost to
// a dispute, is counted apart. An organization that couldn't be read to the end is listed and not counted, so a zero can be
// trusted. It sees only the Stripe account an organization has now.
//
//   DATABASE_URL=… STRIPE_SECRET_KEY=… node scripts/ops/fix323-link-payments-readonly.js
"use strict";
const { Pool } = require("pg");
const Stripe = require("stripe");
const { dbHost } = require("../lib/dbHost");
const { isStewards, madeBySteward } = require("../../server/webhooks/stripe/stewardLink");
const { orgDayOf, addDays } = require("../../shared/numbers/orgTime.js");
const { formatCents } = require("../../server/money/cents");
const DB_URL = process.env.DATABASE_URL, KEY = process.env.STRIPE_SECRET_KEY;
if (!DB_URL || !KEY) { console.error("Set DATABASE_URL and STRIPE_SECRET_KEY."); process.exit(1); }

const YEAR = "2026", NEAR = 7, AT_ONCE = 6;
const STANDS = [["finance", "on Finance's list"], ["notAGift", "marked Not a gift"], ["removed", "removed by a person"],
  ["asked", 'waiting on "Same gift?"'], ["typed", "maybe typed by hand"], ["nowhere", "nowhere in Steward"]];
const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
const email = v => String(v || "").trim().toLowerCase();

// Every payment that went through on a link Steward made: { pi, cents (what was kept), gross, day, emails }.
async function paidOnLinks(stripe, org) {
  const at = { stripeAccount: org.stripe_account_id }, out = new Map();
  let links = 0, back = 0;
  for await (const link of stripe.paymentLinks.list({ limit: 100 }, at)) {
    if (!madeBySteward(link, org.id)) continue;
    links++;
    for await (const s of stripe.checkout.sessions.list({ payment_link: link.id, status: "complete", limit: 100, expand: ["data.payment_intent.latest_charge"] }, at)) {
      const pi = s.payment_intent;
      if (s.payment_status !== "paid" || !pi || pi.status !== "succeeded" || !isStewards(s, pi.metadata, org.id)) continue;
      const ch = pi.latest_charge || {}, gross = pi.amount_received;
      let kept = gross - (ch.amount_refunded || 0);
      if (ch.disputed) for await (const d of stripe.disputes.list({ payment_intent: pi.id, limit: 100 }, at)) if (d.status === "lost") kept -= d.amount;
      if (kept <= 0) { back++; continue; }
      out.set(pi.id, { pi: pi.id, gross, cents: kept, day: orgDayOf(new Date((ch.created || s.created) * 1000).toISOString(), org),
        emails: [s.customer_details && s.customer_details.email, s.metadata && s.metadata.donor_email].map(email).filter(Boolean) });
    }
  }
  return { links, back, paid: [...out.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.pi < b.pi ? -1 : 1)) };
}

// Where each one stands in Steward. The same facts the hourly check goes by (server/boot/helpers-6.js reconcileStripeVsGifts).
async function placed(q, org, paid) {
  const pis = paid.map(p => p.pi);
  const has = async (sql, args) => new Set((await q(sql, [org.id, ...args])).map(r => r.pi));
  const gifts = await has("SELECT stripe_payment_id AS pi FROM gifts WHERE org_id = $1 AND stripe_payment_id = ANY($2)", [pis]);
  const reversed = await has("SELECT stripe_payment_id AS pi FROM dispute_reversals WHERE org_id = $1 AND stripe_payment_id = ANY($2)", [pis]);
  const removed = await has(`SELECT after->'gift'->>'stripe_payment_id' AS pi FROM write_effects WHERE org_id = $1 AND parent_kind = 'gift_delete' AND kind = 'write'
    AND undone_at IS NULL AND after->'gift'->>'stripe_payment_id' = ANY($2)`, [pis]);
  const asked = await has("SELECT SUBSTR(external_key, 8) AS pi FROM gift_duplicate_questions WHERE org_id = $1 AND door = 'stripe' AND status = 'open' AND external_key = ANY($2)", [pis.map(p => `stripe:${p}`)]);
  const listed = new Map((await q("SELECT payment_intent AS pi, status FROM stripe_unrecorded WHERE org_id = $1 AND payment_intent = ANY($2)", [org.id, pis])).map(r => [r.pi, r.status]));
  const hand = await q(`SELECT g.id, ROUND(g.amount * 100)::float8 AS cents, LEFT(g.date::text, 10) AS day, LOWER(TRIM(d.email)) AS email
      FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
     WHERE g.org_id = $1 AND g.stripe_payment_id IS NULL AND g.refund_of IS NULL AND g.amount > 0 AND LOWER(TRIM(d.email)) = ANY($2)`, [org.id, [...new Set(paid.flatMap(p => p.emails))]]);
  const used = new Set(), by = { recorded: [], back: [] };
  for (const [k] of STANDS) by[k] = [];
  for (const p of paid) {
    const state = listed.get(p.pi);
    const typed = () => { const g = hand.find(h => !used.has(h.id) && (h.cents === p.gross || h.cents === p.cents) && p.emails.includes(h.email) && h.day >= addDays(p.day, -NEAR) && h.day <= addDays(p.day, NEAR));
      if (g) used.add(g.id); return !!g; };
    by[gifts.has(p.pi) ? "recorded" : reversed.has(p.pi) ? "back" : state === "not_a_gift" ? "notAGift" : removed.has(p.pi) || state === "recorded" ? "removed"
      : asked.has(p.pi) ? "asked" : state === "open" ? "finance" : typed() ? "typed" : "nowhere"].push(p);
  }
  return by;
}

const sum = ps => ps.reduce((n, p) => n + p.cents, 0);
const line = ps => `${plural(ps.length, "payment")}, ${formatCents(sum(ps))}, ${ps[0].day} to ${ps[ps.length - 1].day}, ${ps.filter(p => p.day.startsWith(YEAR)).length} in ${YEAR}`;

async function main() {
  const api = process.env.STRIPE_API_BASE ? new URL(process.env.STRIPE_API_BASE) : null;   // a local mock, as the server's
  const stripe = new Stripe(KEY, api ? { host: api.hostname, port: api.port, protocol: api.protocol.replace(":", "") } : {});
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes, nothing sent)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const q = (sql, args) => c.query(sql, args).then(r => r.rows);
    const orgs = await q("SELECT id, org_kind, timezone, stripe_account_id FROM orgs WHERE COALESCE(stripe_account_id, '') <> '' ORDER BY id");
    const all = Object.fromEntries(STANDS.map(([k]) => [k, []])), unread = [], quiet = { none: 0, whole: 0 };
    const answers = new Array(orgs.length); let next = 0;
    // Stripe is asked about a few organizations at a time; what is printed keeps their order.
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let i; (i = next++) < orgs.length;) answers[i] = await paidOnLinks(stripe, orgs[i]).catch(error => ({ error })); }));
    for (const [i, org] of orgs.entries()) {
      const a = answers[i];
      if (a.error) { unread.push(`${org.id}  ${a.error.code || a.error.type || "error"}`); continue; }
      if (!a.links) { quiet.none++; continue; }
      const by = await placed(q, org, a.paid), without = STANDS.flatMap(([k]) => by[k]);
      for (const [k] of STANDS) all[k].push(...by[k]);
      if (!without.length) quiet.whole++;
      console.log(`${org.id} (${org.org_kind || "no kind"}): ${plural(a.links, "link")}, ${plural(a.paid.length + a.back, "payment")}, ${by.recorded.length} already a gift, ${a.back + by.back.length} given back, ${without.length} with no gift`);
      for (const [k, words] of STANDS) if (by[k].length) console.log(`    ${words}: ${line(by[k])}`);
    }
    console.log(`\nIn all, with no gift:`);
    for (const [k, words] of STANDS) console.log(`    ${words}: ${plural(all[k].length, "payment")}, ${formatCents(sum(all[k]))}, ${all[k].filter(p => p.day.startsWith(YEAR)).length} in ${YEAR}`);
    console.log(`\n${plural(orgs.length, "organization")} with a Stripe account. ${quiet.none} never made a link. ${quiet.whole} made one and have nothing missing.`);
    console.log(`Couldn't be read, so not counted: ${unread.length}`);
    unread.forEach(u => console.log(`    ${u}`));
    console.log("Nothing was changed.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.code || e.type || e.message); process.exit(1); });
