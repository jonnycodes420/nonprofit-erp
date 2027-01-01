// server/orgs/oneTurn.js · FIX-214. ONE DOOR AT A TIME FOR AN ORGANIZATION, AND ITS OPEN SIGNUP PAGES IN STRIPE.
//
// What server/billing/oneCheckout.js is made of, for a door in Core too (Settings' signup and Cancel). It asks Stripe and
// takes a lock; it reads no table.
"use strict";
const ORG = require("./billingOrg");
const { idOf } = require("../billing/stripeDates");

// NOTHING A TURN ASKS STRIPE KEEPS IT. An answer that starts and stops half way is never given up on by Stripe's own
// client, and a turn that never ends is an organization that can't cancel. So inside a turn every question has CALL_MS and
// all of them together TURN_MS, and past either it fails like any answer that never came: the door says Stripe couldn't be
// read. The turn is let go only when the work has stopped. A page or a subscription Stripe made without its answer
// arriving is found by the next try: a page has no address anybody was given, and is closed from her customer's list; an
// order's subscription is known by its key and the order's id in its metadata; a quote's is listed on Next charges.
// Outside a turn `limited` passes everything through as it was, unless the client was given a limit of its own (`callMs`,
// FIX-247: the donation client). Then Stripe's library still does the asking, and asking again, by its own two settings, and
// this clock only ends what it never would: an answer that stopped half way. A caller that names a longer `timeout` gets it.
const { AsyncLocalStorage } = require("async_hooks");
const WAIT_MS = 15000, CALL_MS = 12000, TURN_MS = 40000;
const clock = new AsyncLocalStorage();
const never = what => Object.assign(new Error(`Stripe's answer never finished: ${what}`), { type: "StripeConnectionError", code: "stripe_slow" });
// `asked`, or a question that never got its answer once `ms` have gone by.
function inTime(ms, asked, what) {
  let timer;
  return Promise.race([asked, new Promise((_, no) => { timer = setTimeout(() => no(never(what)), ms); })]).finally(() => clearTimeout(timer));
}
function ask(target, fn, args, what, callMs) {
  const turnEnds = clock.getStore(), ms = turnEnds && Math.floor(Math.min(CALL_MS, turnEnds - performance.now()));
  if (!turnEnds) {
    if (!callMs) return fn.apply(target, args);
    const named = args.length ? (args[args.length - 1] || {}).timeout : 0;
    return inTime(2 * (named || callMs) + 2500, fn.apply(target, args), what);   // two tries, and the wait between them
  }
  if (ms < 1) return Promise.reject(never(`${what} (no time left)`));
  // Stripe's methods take the options last. A change is sent again only under a key of its own,
  // when both are the same one: any other could land twice, or after the turn is over.
  const at = Math.max(fn.length - 1, args.length - 1, 0), all = Array.from({ length: at + 1 }, (_, i) => args[i]), own = args.length > at ? all[at] || {} : {};
  all[at] = { ...own, timeout: Math.min(own.timeout || 10000, 10000, ms), maxNetworkRetries: own.idempotencyKey || /^(retrieve|list)/.test(what.split(".").pop()) ? 1 : 0 };
  return inTime(ms, fn.apply(target, all), what);
}
// `work` with every question in it answered within `ms` in all, for a door that asks more than one while it holds a lock.
const within = (ms, work) => clock.run(Math.min(clock.getStore() || Infinity, performance.now() + ms), work);
// Stripe's client with that limit, however deep the method is (stripe.checkout.sessions.create).
function limited(at, { callMs = 0 } = {}, name = "") {
  if (!at) return at;
  return new Proxy(at, { get(target, key) {
    const v = Reflect.get(target, key, target);
    if (typeof key !== "string" || key.startsWith("_") || key === "webhooks") return v;
    if (typeof v === "function") return name && !Object.prototype.hasOwnProperty.call(Object.prototype, key) ? (...args) => ask(target, v, args, name + key, callMs) : v.bind(target);
    return v && typeof v === "object" ? limited(v, { callMs }, `${name}${key}.`) : v;
  } });
}

// What `work` answers, or { busy: true } when somebody else's turn didn't end in time. Then nothing was asked or changed.
async function turn(orgId, work) {
  const leave = await require("../shared/lockKeeper").take(`steward-signup:${orgId}`, { waitMs: WAIT_MS });
  if (!leave) return { busy: true };
  try { return await clock.run(performance.now() + TURN_MS, work); } finally { leave(); }
}

// Closed, or it leads to no subscription that runs. False when it was finished and its subscription runs.
async function closed(stripe, session) {
  let s;
  try { s = await stripe.checkout.sessions.retrieve(session, {}, ORG.ASK); }
  catch (e) { if (e && e.code === "resource_missing") return true; throw e; }
  if (s.status === "open") {
    try { await stripe.checkout.sessions.expire(s.id, {}, ORG.ASK); }
    catch (e) {   // she may have finished it a second ago: Stripe's word now, not a second earlier
      s = await stripe.checkout.sessions.retrieve(session, {}, ORG.ASK);
      if (s.status === "open") throw e;
    }
  }
  if (s.status !== "complete" || !s.subscription) return true;
  const now = await ORG.subscriptionNow(stripe, { stripe_subscription_id: idOf(s.subscription) });
  if (now.state === "unread") throw new Error(`Stripe couldn't be asked whether ${idOf(s.subscription)} is running`);
  return now.state !== "running";
}
// FIX-214: every page that sells a subscription, open on her Stripe customer. Settings' own is in no table, so Stripe is
// the one that knows it. `own` is the door's own page, which it deals with itself; `keep` picks one that may stay.
//   { ok, kept }   ok is false when one of them was finished and its subscription runs
async function closePages(stripe, customer, { own = null, keep = () => false } = {}) {
  if (!customer) return { ok: true, kept: null };
  const open = [];
  try {
    for (let after = null; ;) {
      const r = await stripe.checkout.sessions.list({ customer, status: "open", limit: 100, ...(after ? { starting_after: after } : {}) }, ORG.ASK);
      open.push(...r.data.filter(s => s.mode === "subscription" && s.id !== own));
      if (!r.has_more || !r.data.length) break;
      after = r.data[r.data.length - 1].id;
    }
  } catch (e) {   // a customer deleted in Stripe has no page; one of the other mode isn't gone
    if (!e || e.code !== "resource_missing" || /exists in live mode/i.test(e.message || "")) throw e;
  }
  const kept = open.find(keep) || null;
  for (const s of open) if (s !== kept && !(await closed(stripe, s.id))) return { ok: false, kept: null };
  return { ok: true, kept };
}
module.exports = { WAIT_MS, CALL_MS, TURN_MS, limited, inTime, within, turn, closed, closePages };
