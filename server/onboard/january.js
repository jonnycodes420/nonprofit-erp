// server/onboard/january.js · ONBOARD-6. THE JANUARY 1 CARD ON /ops: WHO IS ON IT, ONE RUN, KEPT, AND THE MORNING JOB.
//
//   run(ctx)        every org with a January charge (BILL-1's nextCharges rows dated in January) or a statement run due
//                   (an org Steward's background work is for, not a demo, with at least one statement in the plan), each
//                   with its six checks (januaryChecks.js). Reads only, here, in the database and in Stripe.
//   keep(...)       writes one run to january_checks: the only write this build makes.
//   latest(query)   the newest run, what GET /ops/january draws.
//   define(ctx)     the worker job: every 15 minutes it asks whether today's 6 AM (New York) run is done, and does it once.
//
// Nothing is sent to anyone. Jonathan reads it on /ops.
"use strict";
const crypto = require("crypto");
const J = require("./januaryChecks");
const { orgToday, DEFAULT_TZ } = require("../../shared/numbers/orgTime");
const LIVE = require("../orgs/liveOrgs");

const MORNING_HOUR = 6;
const SYSTEM = { id: "system:onboard/january", name: "Steward (January 1 checks)" };
const WAITS = new Set(["scheduled", "due", "renews", "past_due", "sent", "expired", "signed_no_card"]);

// The card's orgs and their checks.
async function run({ query, stripe, deps, now = Date.now() }) {
  const jan = J.januaryOf(orgToday({ timezone: DEFAULT_TZ }, new Date(now)));
  const nc = await deps.nextCharges.nextCharges({ query, stripe }, { now });
  const charges = new Map();
  for (const r of nc.rows) if (r.orgId && r.on && r.on.startsWith(jan + "-") && WAITS.has(r.state) && !charges.has(r.orgId)) charges.set(r.orgId, r);
  // FIX-214: an organization can have two rows, and what is wrong on either is wrong here.
  for (const [id, row] of charges) {
    const said = nc.rows.filter(r => r.orgId === id), extra = said.some(r => r.subscriptionId);
    if (said.length > 1) charges.set(id, { ...row, problems: [...new Set(said.flatMap(r => r.problems))].filter(p => !(extra && p === deps.nextCharges.LISTED)) });
  }
  const live = await LIVE.liveOrgIds(query, { fresh: true });
  const ids = [...new Set([...charges.keys(), ...live])];
  const orgs = ids.length ? await query(`SELECT * FROM orgs WHERE id = ANY(?) AND archived_at IS NULL ORDER BY name, id`, [ids]) : [];
  const out = [];
  for (const org of orgs) {
    const row = charges.get(org.id) || null;
    if (!row && org.org_kind === "demo") continue;
    let card = null;
    const subId = row && (row.subscriptionId || org.stripe_subscription_id);
    if (row && stripe && nc.stripeRead && subId) {
      try { card = J.cardOfSub(await stripe.subscriptions.retrieve(subId, { expand: deps.nextCharges.SUB_EXPAND })); }
      catch (e) { if (e.code !== "resource_missing") console.warn(`[onboard6] card for ${org.id}: ${e.message}`); }
    }
    const c = await J.checksFor({ query, deps, org, row, card, jan, stripeRead: nc.stripeRead, stripeError: nc.stripeError, now });
    // An org with no January charge is on the card only for its statement run.
    if (!row && c.checks.statements.state === "none") continue;
    out.push({ orgId: org.id, name: org.name, state: c.state, checks: c.checks });
  }
  const order = { red: 0, amber: 1, green: 2, none: 3 };
  out.sort((a, b) => order[a.state] - order[b.state] || String(a.name).localeCompare(String(b.name)));
  return { at: new Date(now).toISOString(), january: jan, stripeRead: nc.stripeRead, stripeError: nc.stripeError, orgs: out };
}

async function keep(query, kind, day, result, who = SYSTEM) {
  const id = "jan_" + crypto.randomUUID();
  const r = await query(`INSERT INTO january_checks (id, kind, day, result, created_by, created_by_name) VALUES (?, ?, ?, ?::jsonb, ?, ?)
                         ON CONFLICT DO NOTHING RETURNING id, ran_at`, [id, kind, day, JSON.stringify(result), who.id, who.name]);
  return r[0] || null;
}

async function latest(query) {
  const [r] = await query(`SELECT id, kind, day, ran_at, result, created_by_name FROM january_checks ORDER BY ran_at DESC, id DESC LIMIT 1`);
  if (!r) return null;
  const result = typeof r.result === "string" ? JSON.parse(r.result) : r.result;
  return { id: r.id, kind: r.kind, ranAt: r.ran_at, by: r.created_by_name, ...result };
}

const nyDay = now => orgToday({ timezone: "America/New_York" }, new Date(now));
const nyHour = now => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(new Date(now)));

// Once a New York day, from 6 AM. The day's row is claimed by the unique index, so two processes keep one run.
async function morning(ctx) {
  const now = ctx.now || Date.now();
  if (nyHour(now) < MORNING_HOUR) return { skipped: "before_6am" };
  const day = nyDay(now);
  const [done] = await ctx.query(`SELECT 1 FROM january_checks WHERE kind = 'morning' AND day = ?`, [day]);
  if (done) return { skipped: "already_ran_today" };
  const result = await run({ ...ctx, now });
  const kept = await keep(ctx.query, "morning", day, result);
  return { ran: !!kept, orgs: result.orgs.length };
}

function define(ctx) {
  const { query } = ctx;
  require("../jobs/jobQueue").define("januaryChecks", { everyMs: 15 * 60 * 1000, firstMs: 120000,
    run: async () => morning({ query, stripe: ctx.billing ? ctx.billing().billingStripe : null, deps: ctx.january() }) });
}

module.exports = { run, keep, latest, morning, define, nyDay, SYSTEM };
