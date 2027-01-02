// server/billing/readiness.js · ORDER-3 item 1. CAN BILLING TAKE A CARD? STEWARD KNOWS FIRST.
//
// 30 Nov: prod had no STRIPE_PRICE_R* variables, and /health said billing was ok, because the
// old startup check only read the price variables that existed. The first real order would
// have crashed at the card step. This check reads every band in shared/pricing.js instead:
//
//   • the band's monthly, yearly and setup variables are all set;
//   • each one resolves in Stripe under the billing key, is active, in dollars, and costs
//     exactly what pricing.js says (yearly = ANNUAL_MONTHS × monthly, per year; setup once);
//   • the band's product can be found without any price variable (bandProduct.js);
//   • the key is a live key on prod and a test key on staging, and Stripe accepts it.
//
// Any miss makes billing NOT ok, with each missing or wrong name in one sentence. /health shows
// it, /ops shows it above Ship, and Send to sign refuses with the same sentence. It runs at boot
// and again every hour (a key revoked after boot shows up too). Stripe out of reach is not a
// miss: the answer is "unknown" (ok null) and it checks again, so a blip never stops an order.
//
// The prices sold before PRICING-2 (EARLIER_PLANS) and the internal test price are checked as
// before, for their mode only, when their variable is set; a miss there is reported but never
// stops an order (no new order is made on them).
"use strict";
const P = require("../../shared/pricing.js");
const { billingStripeKey, billingStripeMode, billingConfigError } = require("./stripeKeys");
const { productFor, isAuth } = require("./bandProduct");
const { envName } = require("../shared/stagingEnv");

const HOUR = 3600000;
const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });

// What the key must be here: test on staging, live on prod, anything in a test or dev run.
function expectedMode(env = process.env) {
  if (envName(env) === "staging") return "test";
  if (env.TEST_MODE === "1" || env.NODE_ENV !== "production") return null;
  return "live";
}

// The price each band variable must carry: cents, and its interval (null for the one-time setup).
function wants() {
  const out = [];
  for (const b of P.BANDS) {
    out.push({ band: b, kind: "monthly", env: b.envMonthly, cents: b.monthlyUsd * 100, interval: "month" });
    out.push({ band: b, kind: "yearly", env: b.envYearly, cents: P.annualUsd(b.monthlyUsd) * 100, interval: "year" });
    out.push({ band: b, kind: "setup", env: b.envSetup, cents: b.setupUsd * 100, interval: null });
  }
  return out;
}
const per = iv => (iv === "month" ? " a month" : iv === "year" ? " a year" : " once");

let last = { ok: null, checked: false, mode: billingStripeMode(), problems: [], missing: [], sentence: null, checkedAt: null, unreachable: false };

// One full check. `stripe` is the billing client (null when no key); `env` is read for every
// variable, so a test can hand it any shape. Never throws.
async function check({ stripe, env = process.env, now = Date.now() } = {}) {
  const key = billingStripeKey(env);
  const mode = key ? billingStripeMode(key) : null;
  const problems = [];
  const add = (kind, sentence, extra = {}) => problems.push({ kind, sentence, blocks: extra.blocks !== false, env: extra.env || null, band: extra.band || null });
  let unreachable = false;

  const expect = expectedMode(env);
  if (!key || !stripe) add("no_key", "there is no Stripe billing key (STRIPE_BILLING_SECRET_KEY)", { env: "STRIPE_BILLING_SECRET_KEY" });
  else if (expect && mode !== expect) add("wrong_mode", `the billing key is a ${mode} key, and ${envName(env) === "staging" ? "staging" : "prod"} needs a ${expect} key`, { env: "STRIPE_BILLING_SECRET_KEY" });

  const list = wants();
  for (const w of list) if (!env[w.env]) add("missing", `${w.env} is not set`, { env: w.env, band: w.band.id });

  if (key && stripe) {
    outer: {
      for (const w of list) {
        const id = env[w.env];
        if (!id) continue;
        let price;
        try { price = await stripe.prices.retrieve(id); }
        catch (e) {
          if (isAuth(e)) { add("key_rejected", "Stripe refused the billing key (it was revoked, rolled or restricted)", { env: "STRIPE_BILLING_SECRET_KEY" }); break outer; }
          const cls = billingConfigError(e);
          if (cls) { add(cls.type, cls.type === "mode_mismatch" ? `${w.env} is a price from the other Stripe mode (the key is ${mode})` : `${w.env} is not a price in Stripe ${mode} mode`, { env: w.env, band: w.band.id }); continue; }
          unreachable = true; break outer;
        }
        const iv = price && price.recurring ? price.recurring.interval : null;
        // Stripe answers whole cents and a whole count; anything else is "no amount" (never parsed).
        const count = price && price.recurring ? (price.recurring.interval_count || 1) : 1;
        const cents = price && Number.isInteger(price.unit_amount) ? price.unit_amount : NaN;
        if (!price || price.active === false) add("inactive", `${w.env} is archived in Stripe`, { env: w.env, band: w.band.id });
        else if (String(price.currency || "usd").toLowerCase() !== "usd" || cents !== w.cents || iv !== w.interval || count !== 1)
          add("amount", `${w.env} is ${Number.isFinite(cents) ? usd(cents) : "no amount"}${per(iv)} in Stripe, and pricing.js says ${usd(w.cents)}${per(w.interval)}`, { env: w.env, band: w.band.id });
      }
      for (const b of P.BANDS) {
        try { await productFor(stripe, b.id, { env, mode }); }
        catch (e) {
          if (isAuth(e)) { add("key_rejected", "Stripe refused the billing key (it was revoked, rolled or restricted)", { env: "STRIPE_BILLING_SECRET_KEY" }); break outer; }
          if (e && e.code === "no_product") add("no_product", `the Stripe product for ${b.label} can't be found (set ${b.envProduct})`, { env: b.envProduct, band: b.id });
          else { unreachable = true; break outer; }
        }
      }
      // Earlier plans and the internal price: their mode only, never blocking.
      const older = [...P.EARLIER_PLANS.map(p => p.env), ...P.HELD_BANDS.flatMap(b => [b.envMonthly, b.envYearly]), P.INTERNAL_TEST.env].filter(n => env[n]);
      for (const name of older) {
        try { await stripe.prices.retrieve(env[name]); }
        catch (e) {
          if (isAuth(e)) break;
          const cls = billingConfigError(e);
          if (cls) add(cls.type, `${name} (an earlier plan) is not a price in Stripe ${mode} mode`, { env: name, blocks: false });
          else { unreachable = true; break; }
        }
      }
    }
  }

  const blocking = problems.filter(p => p.blocks);
  const ok = problems.length ? false : unreachable ? null : true;
  const shown = blocking.length ? blocking : problems;
  const words = shown.slice(0, 4).map(p => p.sentence).join("; ") + (shown.length > 4 ? `; and ${shown.length - 4} more` : "");
  const sentence = blocking.length ? `Billing can't take a card: ${words}. Send to sign is off until this is fixed.`
    : problems.length ? `Billing works for new orders, but ${words}.`
    : unreachable ? "Steward couldn't reach Stripe to check billing just now. It checks again within the hour."
    : `Billing is ready: every band's monthly, yearly and setup price is set and matches pricing.js, in Stripe ${mode} mode.`;
  last = {
    ok, checked: !!(key && stripe), mode, unreachable, ordersBlocked: blocking.length > 0,
    problems: problems.map(({ kind, sentence: s, env: e, band, blocks }) => ({ kind, sentence: s, env: e, band, blocks })),
    missing: [...new Set(blocking.map(p => p.env).filter(Boolean))],
    sentence, checkedAt: new Date(now).toISOString(),
  };
  return last;
}

const current = () => last;

// The refusal Send to sign gives, or null when an order may go out. Only a definite miss refuses:
// "unknown" (Stripe out of reach, or never checked) lets the order through, and the card step's
// own failure page covers it (ORDER-3 item 4).
function refusal() {
  return last && last.ordersBlocked ? { error: "billing_not_ready", message: last.sentence, missing: last.missing } : null;
}

// Boot, then every hour. Never in a test run (TEST_MODE): a suite asks for a check itself.
let timer = null;
function schedule(run, env = process.env) {
  if (env.TEST_MODE === "1" || env.DISABLE_BACKGROUND_TICKS === "1") return null;
  setTimeout(() => run().catch(() => {}), 8000).unref?.();
  if (!timer) { timer = setInterval(() => run().catch(() => {}), HOUR); if (timer.unref) timer.unref(); }
  return timer;
}

module.exports = { check, current, refusal, schedule, expectedMode, wants, HOUR };
