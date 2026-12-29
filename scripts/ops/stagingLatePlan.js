// scripts/ops/stagingLatePlan.js · FIX-274 item 3. ONE MONTHLY GIFT THAT IS LATE, FOR THE FLEET TO REPAIR OR CANCEL.
//
// A module, not a command: staging-donor-links.js calls it after every one of its refusals, and hands it the connection. It
// works in Stripe's TEST mode, on org_stagewalk's own connected account, and never on Steward's:
//   1. a made-up donor, added through the app's own route
//   2. a customer with a good test card and a $10 monthly plan on trial, then the test card that saves and fails when charged
//   3. the trial ends now, so Stripe bills, the charge fails, and the plan is late
//   4. STEWARD writes its own row, from Stripe's message. Nothing here writes a plan row. It waits a minute for it and says if none came.
// A late gift that is already there is left alone. A plan this made that Steward has no row of (the organization was rebuilt)
// is canceled in Stripe first, so no later message about it brings anybody back.
"use strict";
const Stripe = require("stripe");
const { LIVE } = require("../../shared/numbers/money");
const { CI_WALK_EMAIL } = require("./staging-seed");

const MARK = "staging-donor-links";
const DONOR = { name: "Rosalind Thackeray", email: "rosalind.thackeray@walk.staging.invalid" };
const CARD_THAT_WORKS = "pm_card_visa", CARD_THAT_FAILS = "pm_card_chargeCustomerFail";   // Stripe's own test cards (docs.stripe.com/testing)
const LATE = "('past_due','recovering')";

function client(env) {
  const opts = { timeout: 20000, maxNetworkRetries: 2 };
  // The app's own seam for a stand-in Stripe (server/boot/steps-1.js), taken here only when it is this machine.
  if (env.STRIPE_API_BASE) {
    const u = new URL(env.STRIPE_API_BASE);
    if (!["localhost", "127.0.0.1"].includes(u.hostname)) throw new Error("STRIPE_API_BASE isn't this machine");
    Object.assign(opts, { host: u.hostname, port: u.port, protocol: u.protocol.replace(":", "") });
  }
  return new Stripe(env.STRIPE_SECRET_KEY, opts);
}

async function findOrAddDonor({ q, base, org, env }) {
  const [d] = await q(`SELECT d.id FROM donors d WHERE d.org_id = $1 AND LOWER(d.email) = $2 AND ${LIVE("d")} ORDER BY d.created_at LIMIT 1`, [org.id, DONOR.email]);
  if (d) return { ok: true };
  const post = async (path, token, body) => {
    const r = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const login = await post("/auth/login", null, { email: CI_WALK_EMAIL, password: env.STAGING_WALK_PASSWORD || "" });
  if (login.status !== 200 || !login.body.token) return { ok: false, why: `the walk account couldn't sign in (${login.status}) to add its made-up donor` };
  const made = await post("/donors", login.body.token, DONOR);
  return made.status === 200 || made.status === 201 ? { ok: true } : { ok: false, why: `its made-up donor wasn't added (${made.status}). If they are in the Trash, put them back` };
}

async function run({ q, base, org, env, stripe = client(env), waitMs = 60000 }) {
  const no = why => ({ ok: false, sentence: `No late test gift was made: ${why}.` });
  const lateHere = () => q(`SELECT d.email FROM recurring_subscriptions r JOIN donors d ON d.id = r.donor_id AND d.org_id = r.org_id
                             WHERE r.org_id = $1 AND r.status IN ${LATE} AND LOWER(d.email) LIKE '%.invalid' AND ${LIVE("d")} LIMIT 1`, [org.id]);
  if ((await lateHere()).length) return { ok: true, made: false, sentence: "There is a late test gift already, so none was made." };

  const acct = org.stripe_account_id;
  if (!acct || !org.stripe_connected) return no("the walk organization has no Stripe test account connected");
  if ((await q("SELECT COUNT(*)::int AS n FROM orgs WHERE stripe_account_id = $1", [acct]))[0].n !== 1) return no("another organization shares its Stripe account");
  let sub = null;
  const on = { stripeAccount: acct };
  try {
    if ((await stripe.accounts.retrieveCurrent()).id === acct) return no("its Stripe account is Steward's own");

    let canceled = 0;
    for await (const s of stripe.subscriptions.list({ limit: 100 }, on)) {
      if (!s.metadata || s.metadata.made_by !== MARK) continue;
      if ((await q("SELECT 1 FROM recurring_subscriptions WHERE org_id = $1 AND stripe_subscription_id = $2", [org.id, s.id])).length) continue;
      await stripe.subscriptions.cancel(s.id, {}, on); canceled++;
    }
    const before = canceled ? ` ${canceled} from before a rebuild ${canceled === 1 ? "was" : "were"} canceled in Stripe first.` : "";

    const donor = await findOrAddDonor({ q, base, org, env });
    if (!donor.ok) return no(donor.why);
    const customer = await stripe.customers.create({ name: DONOR.name, email: DONOR.email, payment_method: CARD_THAT_WORKS,
      invoice_settings: { default_payment_method: CARD_THAT_WORKS }, metadata: { made_by: MARK } }, on);
    if (customer.livemode !== false) return no("Stripe says this isn't test mode");
    const product = await stripe.products.create({ name: "Monthly gift (test)", metadata: { made_by: MARK } }, on);
    sub = await stripe.subscriptions.create({ customer: customer.id, trial_period_days: 7,
      items: [{ price_data: { currency: "usd", product: product.id, unit_amount: 1000, recurring: { interval: "month" } } }],
      metadata: { donor_email: DONOR.email, donor_name: DONOR.name, frequency: "monthly", org_id: org.id, made_by: MARK } }, on);
    const bad = await stripe.paymentMethods.attach(CARD_THAT_FAILS, { customer: customer.id }, on);
    await stripe.customers.update(customer.id, { invoice_settings: { default_payment_method: bad.id } }, on);
    const billed = await stripe.subscriptions.update(sub.id, { trial_end: "now", proration_behavior: "none" }, on);

    for (const end = Date.now() + waitMs; ;) {
      const [row] = await q(`SELECT 1 FROM recurring_subscriptions WHERE org_id = $1 AND stripe_subscription_id = $2 AND status IN ${LATE}`, [org.id, sub.id]);
      if (row) return { ok: true, made: true, sentence: `A late $10 monthly test gift is on ${DONOR.name}.${before}` };
      if (Date.now() >= end) break;
      await new Promise(r => setTimeout(r, 1000));
    }
    return { ok: false, made: true, sentence: `Stripe has the late test gift (it says "${billed.status}"), but Steward hadn't written it after ${Math.round(waitMs / 1000)} seconds. Look at Recurring giving, or run this again.` };
  } catch (e) {
    // One left on trial would charge the good test card in a week, so it is ended here. If that fails too, the next run ends it.
    if (sub) await stripe.subscriptions.cancel(sub.id, {}, on).catch(() => {});
    if (e.dropped) throw e;   // the database, not Stripe: the command says so
    return no(`Stripe didn't do it (${e.code || e.type || e.message})`);
  }
}

module.exports = { run, DONOR, MARK };
