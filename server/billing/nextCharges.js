// server/billing/nextCharges.js · BILL-1 item 1. THE NEXT CHARGE, ONE FUNCTION.
//
//   stewardSide(facts)   what Steward says happens next for one org: amount, instant, card, state. Settings → Billing,
//                        /admin's Next charges and scripts/ops/bill1-next-charges.js all read it, so they can't differ.
//   stripeSide(...)      what Stripe will actually do: the subscription, its card, and the invoice Stripe itself previews.
//   compare(...)         every way the two disagree, in words. An empty list is the only green.
//   nextCharges(...)     every org, plus the orders and close links nobody has signed, plus any Stripe subscription
//                        of Steward's that no org points at (it would charge someone and no screen would say so).
//
// Reads only, here and in Stripe. An order's first charge is noon on its day in the org's own zone (orderFigures.noonIn).
//
// THE PLANTED DEFECTS (BILL1_PLANT, TEST_MODE=1): cardlie (an org with no card reads "card on file") → §3 goes red.
"use strict";
const F = require("../../shared/numbers/orderFigures");
const { DEFAULT_TZ, orgToday } = require("../../shared/numbers/orgTime");
const { centsOf } = require("../../shared/numbers/amount");
const { periodEndOf, cardOf, iso, idOf, wholeCents } = require("./stripeDates");
const { formatChargeDate, closePlan, planAmountUsd } = require("./closeLink");
const ORG = require("../orgs/billingOrg");
const { PAYING_BY_CHECK } = require("../../shared/billing/payByCheck");

const ENDED = new Set(["canceled", "cancelled", "incomplete_expired"]);
const PENDING_DAYS = 60;    // an unsigned link older than this is history, not a pending charge
const DUE_DAYS = 3;         // a first charge Stripe is still collecting
const DAY_MS = F.DAY_MS;
const plant = () => (process.env.TEST_MODE === "1" ? process.env.BILL1_PLANT || "" : "");
const ms = v => (v ? new Date(v).getTime() : null);
const dayIn = (at, tz) => (at ? orgToday({ timezone: tz }, new Date(at)) : null);

// ── Steward's side ─────────────────────────────────────────────────────────
// facts: { org, price (shared/pricing.js priceFor), order (its signed order, if any), agreedCents (its close link's
// price), lastPaid { cents, at } }.
// What one period costs. The price this org signed for (its order, a term Jonathan set, its close link) first. On a band
// price, the band it SUBSCRIBED to: its record count can have grown past that band, and the price only follows when
// the subscription does, so the count's band is never what is charged next.
function priceNow({ org, price, agreedCents }) {
  if (!price) return agreedCents == null ? null : wholeCents(agreedCents);
  if (price.source === "band" || price.source === "quote") {
    if (agreedCents != null) return wholeCents(agreedCents);
    const own = closePlan(org.plan);
    if (own) return centsOf(String(planAmountUsd(own)));
  }
  return price.chargeUsd == null ? null : centsOf(String(price.chargeUsd));
}
function stewardSide({ org, price, order = null, agreedCents = null, lastPaid = null }, now = Date.now()) {
  const tz = org.timezone || DEFAULT_TZ;
  const status = org.subscription_status || "trialing";
  const live = !!org.stripe_subscription_id && !ENDED.has(status);
  const card = org.billing_card_last4 || org.billing_card_saved_at || plant() === "cardlie"
    ? { onFile: true, last4: org.billing_card_last4 || null } : { onFile: false, last4: null };
  const priceCents = priceNow({ org, price, agreedCents });
  // Only an order's setup fee waits for the first charge. A close link's was paid at signing, or never asked for.
  const setupCents = order && status === "trialing" && !org.setup_fee_paid_at ? wholeCents(order.setupCents) || 0 : 0;
  const payBy = order && order.payBy === "check" ? "check" : null;   // PAYCHECK-1: Stripe emails an invoice; no card is charged
  const out = { state: "none", amountCents: null, at: null, recurringCents: priceCents, setupCents, card, payBy, tz, lastPaid, orderNumber: order ? order.number : null };
  const set = o => Object.assign(out, o, { on: dayIn(o.at, tz) });
  if (!live) {
    if (order && !order.subscribed && order.firstChargeAt && !ENDED.has(status))
      return set({ state: "signed_no_card", amountCents: wholeCents(order.priceCents) + (wholeCents(order.setupCents) || 0), setupCents: wholeCents(order.setupCents) || 0, at: iso(ms(order.firstChargeAt) / 1000) });
    return out;
  }
  if (org.billing_cancel_at) return set({ state: "canceling", at: org.billing_cancel_at });
  if (status === "past_due" || status === "unpaid")
    return set({ state: "past_due", amountCents: org.billing_failed_cents != null ? wholeCents(org.billing_failed_cents) : priceCents, at: org.billing_next_attempt_at || null, graceUntil: org.grace_until || null, failedAt: org.billing_failed_at || null });
  const trialEnd = ms(org.trial_ends_at);
  if (status === "trialing" && trialEnd && trialEnd > now) return set({ state: "scheduled", amountCents: priceCents == null ? null : priceCents + setupCents, at: org.trial_ends_at });
  // The day of the first charge: the free time is over and no payment for it is recorded yet.
  const paidSince = lastPaid && trialEnd && ms(lastPaid.at) >= trialEnd;
  if (trialEnd && trialEnd <= now && !paidSince && (status === "trialing" || payBy || now - trialEnd < DUE_DAYS * DAY_MS))   // a mailed check is due until it arrives
    return set({ state: "due", amountCents: priceCents == null ? null : priceCents + (order && !org.setup_fee_paid_at ? wholeCents(order.setupCents) || 0 : 0), at: org.trial_ends_at });
  return set({ state: "renews", amountCents: priceCents, at: org.current_period_end || null });
}

// PAYCHECK-1: the same sentence for an org that pays by check. An invoice, never a card or a retry.
function checkLine(s, d, what, tail) {
  const owed = s.amountCents == null ? "" : ` for ${F.usd(s.amountCents)}`;
  if (s.state === "scheduled" || s.state === "signed_no_card") return `${PAYING_BY_CHECK}. Nothing is due yet. First invoice ${d(s.at)}${what}${tail}.`;
  if (s.state === "due") return `${PAYING_BY_CHECK}. Your invoice${owed} is dated ${d(s.at)}, and your check pays it when it arrives.`;
  if (s.state === "canceling") return `Canceled. Nothing more is invoiced, and Steward stays open until ${d(s.at)}.`;
  if (s.state === "past_due") return `${PAYING_BY_CHECK}. Your invoice${owed} is past due. If your check is in the mail, there's nothing else to do.`;
  if (s.state === "renews") return `${s.lastPaid ? `Paid ${F.usd(s.lastPaid.cents)} on ${d(s.lastPaid.at)}. ` : ""}${PAYING_BY_CHECK}.${s.at ? ` Next invoice ${d(s.at)}${what}.` : ""}`;
  return null;
}

// Billing's one sentence, from the same side.
function chargeLine(s) {
  const d = at => formatChargeDate(at, s.tz), usd = F.usd;
  const what = s.amountCents == null ? "" : `: ${usd(s.amountCents)}`;
  const tail = `${s.setupCents ? ", the setup fee included" : ""}${s.orderNumber ? `, as order ${s.orderNumber} says` : ""}`;
  if (s.payBy === "check") return checkLine(s, d, what, tail);
  if (s.state === "scheduled") return `Nothing charged yet. First charge ${d(s.at)}${what}${tail}.`;
  if (s.state === "signed_no_card") return `Nothing charged yet. First charge ${d(s.at)}${what}${tail}. No card is saved yet, so nothing can be charged until one is.`;
  if (s.state === "due") return `Your first charge${s.amountCents == null ? "" : ` of ${usd(s.amountCents)}`} is dated ${d(s.at)} and is going through now.`;
  if (s.state === "canceling") return `Canceled. Nothing more is charged, and Steward stays open until ${d(s.at)}.`;
  if (s.state === "past_due") {
    return `Your card didn't go through${s.failedAt ? ` on ${d(s.failedAt)}` : ""}${s.amountCents == null ? "" : `, so ${usd(s.amountCents)} is still owed`}. `
      + `${s.at ? `Steward tries the card again on ${d(s.at)}.` : "Stripe won't try that card again on its own."} Update your card to pay it now.`
      + `${s.graceUntil ? ` Everything stays open until ${d(s.graceUntil)}; after that Steward is read-only until it's paid.` : ""}`;
  }
  if (s.state === "renews") {
    const paid = s.lastPaid ? `Paid ${usd(s.lastPaid.cents)} on ${d(s.lastPaid.at)}. ` : "";
    return s.at ? `${paid}Next charge ${d(s.at)}${what}.` : paid.trim() || null;
  }
  return null;
}

// ── Stripe's side ──────────────────────────────────────────────────────────
const SUB_EXPAND = ["default_payment_method", "customer.invoice_settings.default_payment_method", "latest_invoice"];
async function stripeSide(stripe, sub, tz) {
  if (!sub || ENDED.has(sub.status)) return { state: "none", amountCents: null, at: null, card: { onFile: false, last4: null } };
  const c = cardOf(sub), card = { onFile: !!c, last4: c ? c.last4 : null };
  const payBy = sub.collection_method === "send_invoice" ? "check" : null;   // PAYCHECK-1
  const side = o => ({ card, payBy, ...o, on: dayIn(o.at, tz) });
  const inv = sub.latest_invoice && typeof sub.latest_invoice === "object" ? sub.latest_invoice : null;
  const owed = inv && ["draft", "open"].includes(inv.status) ? wholeCents(inv.amount_remaining != null ? inv.amount_remaining : inv.amount_due) : 0;
  if (owed > 0) {
    if (Number(inv.attempt_count) > 0 || ["past_due", "unpaid"].includes(sub.status)) return side({ state: "past_due", amountCents: owed, at: iso(inv.next_payment_attempt) });
    return side({ state: "due", amountCents: owed, at: payBy && sub.trial_end && Number(inv.created) - sub.trial_end < DAY_MS / 1000 ? iso(sub.trial_end) : iso(inv.created) });
  }
  const nextAt = sub.status === "trialing" ? iso(sub.trial_end) : periodEndOf(sub);
  if (sub.cancel_at_period_end || (sub.cancel_at && ms(nextAt) && sub.cancel_at * 1000 <= ms(nextAt))) return side({ state: "canceling", amountCents: null, at: iso(sub.cancel_at) || nextAt });
  const preview = await stripe.invoices.createPreview({ customer: idOf(sub.customer), subscription: sub.id });
  return side({ state: sub.status === "trialing" ? "scheduled" : "renews", amountCents: wholeCents(preview.amount_due), at: nextAt });
}

// ── Where they differ ──────────────────────────────────────────────────────
const CHARGES = new Set(["scheduled", "due", "renews", "past_due"]);
function compare(w, s) {
  const out = [], usd = c => (c == null ? "no amount" : F.usd(c)), day = v => (v ? F_DAY(v) : "no date");
  const wc = CHARGES.has(w.state), sc = CHARGES.has(s.state);
  // FIX-175: with no amount and no day to name, say what is true.
  if (wc && !sc && w.amountCents == null && !w.on) return ["Steward shows a running subscription; Stripe has none running."];
  if (wc !== sc) return [sc ? `Stripe will charge ${usd(s.amountCents)} on ${day(s.on)}; Steward says no charge is coming.` : `Steward says ${usd(w.amountCents)} on ${day(w.on)}; Stripe will charge nothing.`];
  if (wc) {
    if (w.amountCents !== s.amountCents) out.push(`Amount: Steward says ${usd(w.amountCents)}, Stripe will charge ${usd(s.amountCents)}.`);
    if (w.on !== s.on) out.push(`Date: Steward says ${day(w.on)}, Stripe says ${day(s.on)}.`);
    if ((w.state === "past_due") !== (s.state === "past_due")) out.push(w.state === "past_due" ? "Steward says the last payment failed; Stripe doesn't." : "Stripe's last payment failed; Steward doesn't say so.");
  }
  if (w.payBy !== s.payBy) out.push(w.payBy ? "Steward says she pays by check; Stripe will charge a card." : "Stripe sends an invoice instead of charging a card; Steward doesn't say so.");
  if (w.card.onFile !== s.card.onFile) out.push(s.card.onFile ? "Card: Stripe has one, Steward says none." : "Card: Steward says one is on file, Stripe has none.");
  else if (w.card.last4 && s.card.last4 && w.card.last4 !== s.card.last4) out.push(`Card: Steward says ${w.card.last4}, Stripe has ${s.card.last4}.`);
  return out;
}
const F_DAY = day => formatChargeDate(F.noonIn(day, "UTC"), "UTC");

// ── Reading many orgs ──────────────────────────────────────────────────────
async function factsFor(query, orgIds) {
  const ids = [...new Set(orgIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const orgs = [...(await ORG.orgsById(query, ids)).values()];
  const [prices, orders, links, paid] = await Promise.all([
    require("../admin/priceTerms").priceOfOrgs(query, ids),
    query(`SELECT DISTINCT ON (l.org_id) l.org_id, l.id, l.order_number, l.price_cents, l.order_json, l.pay_by, l.first_charge_at, l.status FROM start_links l
            WHERE l.org_id = ANY(?) AND l.status IN ('signed', 'completed') ORDER BY l.org_id, l.signed_at DESC NULLS LAST`, [ids]),
    query(`SELECT id, price_cents, plan FROM close_links WHERE id = ANY(?)`, [orgs.map(o => o.close_link_id).filter(Boolean)]),
    query(`SELECT DISTINCT ON (org_id) org_id, amount_paid_cents, paid_at, receipt_sent_at FROM platform_payments WHERE org_id = ANY(?) AND amount_paid_cents > 0 ORDER BY org_id, paid_at DESC`, [ids]),
  ]);
  const by = rows => new Map(rows.map(r => [r.org_id, r]));
  const om = by(orders), am = new Map(links.map(c => [c.id, c])), pm = by(paid);
  return new Map(orgs.map(org => {
    const l = om.get(org.id), c = am.get(org.close_link_id), p = pm.get(org.id), priced = prices[org.id];
    return [org.id, { org, price: priced ? priced.price : null,
      order: l ? { id: l.id, number: l.order_number || null, planName: (l.order_json || {}).planName || null, priceCents: l.price_cents, setupCents: (l.order_json || {}).setupFeeCents || 0, firstChargeAt: l.first_charge_at, status: l.status, payBy: l.pay_by || null, subscribed: !!(l.order_json || {}).subscribed } : null,
      closeLinkId: c ? c.id : null, agreedCents: c && !l && c.plan === org.plan ? c.price_cents : null,
      lastPaid: p ? { cents: wholeCents(p.amount_paid_cents), at: p.paid_at, receiptSentAt: p.receipt_sent_at } : null }];
  }));
}
async function stewardNext(query, orgId, now = Date.now()) {
  const f = (await factsFor(query, [orgId])).get(orgId);
  return f ? { ...stewardSide(f, now), price: f.price } : null;
}

const planWords = id => { const p = closePlan(id); return p ? p.name : id || null; };
const OURS = m => !!(m && (m.closeLinkId || m.startLinkId || m.salesQuoteId || (m.orgId && m.plan)));   // Settings' own say orgId and plan
async function subscriptions(stripe) {
  const out = [];
  let after;
  for (let i = 0; i < 20; i++) {
    const r = await stripe.subscriptions.list({ limit: 100, expand: SUB_EXPAND.map(e => "data." + e), ...(after ? { starting_after: after } : {}) });
    out.push(...r.data);
    if (!r.has_more) break;
    after = r.data[r.data.length - 1].id;
  }
  return out;
}
async function inBatches(items, n, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += n) out.push(...await Promise.all(items.slice(i, i + n).map(fn)));
  return out;
}

// ── What Stripe runs and Steward isn't holding (FIX-214) ───────────────────
const LISTED = "Stripe has another subscription running for this organization, listed below.";
const SECOND = "A second subscription, so this organization can be charged twice. Ask them which to keep, then cancel the other in Stripe. Steward cancels nothing here.";
const NOT_HELD = "Stripe is running this subscription and Steward isn't holding it. Pick this organization's plan again in Organizations, and Steward will hold it.";
const AFTER = "Stripe is running this subscription and Steward isn't holding it. The one Steward holds is set to stop, so pick this organization's plan again in Organizations once it has, and Steward will hold this one.";
// One row each, under the organization it belongs to. One that can charge nothing (its first payment never went in, or it
// is set to stop) is left out. Writes the pointer on the held row it stands beside.
async function notHeldRows({ query, stripe, subs, rows, heldOf }) {
  const loose = subs.filter(x => !ENDED.has(x.status)), meta = x => x.metadata || {};
  const linked = await require("./oneCheckout").linkOwners(query, loose.map(x => x.id));
  const owner = await ORG.ownersOf(query, loose.map(x => ({ id: x.id, orgId: meta(x).orgId || linked.get(x.id) || null, customer: idOf(x.customer) })));
  const list = loose.filter(x => (owner.has(x.id) ? ORG.charging([x]).length : OURS(meta(x))));
  const beside = id => list.filter(x => owner.has(x.id) && owner.get(x.id).id === id).length;
  for (const r of rows) { const h = heldOf(r.orgId); if (h && ORG.charging([h]).length && beside(r.orgId)) r.problems.push(LISTED); }
  return inBatches(list, 5, async sub => {
    const org = owner.get(sub.id) || null, tz = (org && org.timezone) || DEFAULT_TZ, held = org && heldOf(org.id);
    let s; try { s = await stripeSide(stripe, sub, tz); } catch (e) { s = { state: "unknown", amountCents: null, at: null, on: null, card: { onFile: !!cardOf(sub), last4: null } }; }
    const why = !org ? `Stripe holds subscription ${sub.id} and no organization in Steward points at it.`
      : (held && ORG.charging([held]).length) || beside(org.id) > 1 ? SECOND : held && ORG.stopping(held) ? AFTER : NOT_HELD;
    return { orgId: org ? org.id : meta(sub).orgId || null, orgName: org ? org.name : null, orgKind: org ? org.org_kind || null : null, subscriptionId: sub.id,
      stripeUrl: `https://dashboard.stripe.com/${sub.livemode ? "" : "test/"}subscriptions/${sub.id}`, plan: planWords(meta(sub).plan), tz, state: s.state, amountCents: s.amountCents, at: s.at, on: s.on, card: s.card, payBy: s.payBy || null,
      source: { kind: "none", id: null, number: null }, lastPaid: null, steward: null, stripe: s, unsigned: false, problems: [why] };
  });
}
// An organization's rows next to each other, the one Steward holds first.
function together(rows) {
  const by = new Map();
  for (const r of rows) { const k = r.orgId || r.subscriptionId || r; by.set(k, [...(by.get(k) || []), r]); }
  return [...by.values()].flatMap(l => l.sort((a, b) => !!a.subscriptionId - !!b.subscriptionId));
}

const notSold = o => !!o && ["demo", "fixture"].includes(o.org_kind);
async function nextCharges({ query, stripe }, { now = Date.now(), pending = true } = {}) {
  const held = await ORG.withSubscription(query), live = held.filter(o => !ORG.ended(o)), ended = held.filter(ORG.ended);
  let subs = [], stripeError = null;
  if (!stripe) stripeError = "This Steward has no Stripe billing key, so nothing here has been checked against Stripe.";
  else { try { subs = await subscriptions(stripe); } catch (e) { stripeError = `Stripe couldn't be read: ${String(e.message || e).slice(0, 160)}`; } }
  const subById = new Map(subs.map(s => [s.id, s]));
  // An org Steward calls ended whose subscription is still alive in Stripe would be charged: it belongs on the list.
  const ids = [...live.map(o => o.id), ...ended.filter(o => subById.has(o.stripe_subscription_id)).map(o => o.id)];
  const pend = pending ? await pendingLinks(query, new Set(ids), now) : [];
  const facts = await factsFor(query, [...ids, ...pend.map(p => p.orgId)]);

  const read = await inBatches(ids, 5, async id => {
    const f = facts.get(id), w = stewardSide(f, now), tz = w.tz;
    let s = null, problems = [];
    if (!stripeError) {
      try {
        let sub = subById.get(f.org.stripe_subscription_id);
        if (!sub) { try { sub = await stripe.subscriptions.retrieve(f.org.stripe_subscription_id, { expand: SUB_EXPAND }); } catch (e) { if (e.code !== "resource_missing") throw e; problems.push("Stripe has no subscription with the id Steward holds."); } }
        s = await stripeSide(stripe, sub, tz);
        problems.push(...compare(w, s));
      } catch (e) { problems.push(`Stripe couldn't be read for this organization: ${String(e.message || e).slice(0, 160)}`); }
    }
    // FIX-175: a demo or fixture is left out only when Stripe has nothing running for it. If Stripe could charge, it stays, red.
    if (notSold(f.org) && s && s.state === "none" && !subs.some(x => !ENDED.has(x.status) && ((x.metadata || {}).orgId === id || [f.org.stripe_customer_id, f.org.stripe_customer_id_test].includes(idOf(x.customer))))) return null;
    const order = f.order, kind = order ? "order" : f.closeLinkId ? "close_link" : "none";
    return { orgId: id, orgName: f.org.name, orgKind: f.org.org_kind || null, plan: order ? order.planName : planWords(f.org.plan), tz, state: s ? s.state : w.state,
      amountCents: s ? s.amountCents : w.amountCents, at: s ? s.at : w.at, on: s ? s.on : w.on, card: s ? s.card : w.card, payBy: s ? s.payBy : w.payBy,
      source: { kind, id: order ? order.id : f.closeLinkId, number: order ? order.number : null }, lastPaid: f.lastPaid ? { ...f.lastPaid, on: dayIn(f.lastPaid.at, tz) } : null,
      steward: w, stripe: s, problems, unsigned: false };
  });
  const rows = read.filter(Boolean);
  const known = new Set([...live, ...ended].map(o => o.stripe_subscription_id));
  const orphans = await notHeldRows({ query, stripe, subs: subs.filter(x => !known.has(x.id)), rows, heldOf: id => { const o = facts.get(id); return o ? subById.get(o.org.stripe_subscription_id) : null; } });
  const open = pend.map(p => {
    const f = facts.get(p.orgId);
    const w = f ? stewardSide(f, now) : null;
    return { ...p, orgName: f ? f.org.name : p.orgName, plan: p.plan, card: w ? w.card : { onFile: false, last4: null }, payBy: w ? w.payBy : null, steward: null, stripe: null, problems: [], lastPaid: null, unsigned: p.state !== "signed_no_card" };
  });
  const sorted = [...rows, ...orphans, ...open].sort((a, b) => (b.problems.length > 0) - (a.problems.length > 0) || (ms(a.at) || Infinity) - (ms(b.at) || Infinity));
  const all = together(sorted);
  const day = totalDay(now, all);
  return { at: new Date(now).toISOString(), stripeRead: !stripeError, stripeError, rows: all, disagreements: all.filter(r => r.problems.length).length, total: totalOn(all, day) };
}

// The newest order or close link of every org with nothing charging yet.
async function pendingLinks(query, has, now) {
  const SL = require("../onboard/startLink"), CP = require("./closeTerms");
  const orders = await query(`SELECT DISTINCT ON (l.org_id) l.* FROM start_links l WHERE l.status <> 'revoked' AND l.created_at > to_timestamp(?) ORDER BY l.org_id, l.created_at DESC`, [(now - PENDING_DAYS * DAY_MS) / 1000]);
  const closes = await query(`SELECT c.* FROM close_links c WHERE c.status = 'open' AND c.replaced_by IS NULL AND c.created_at > to_timestamp(?) ORDER BY c.created_at DESC`, [(now - PENDING_DAYS * DAY_MS) / 1000]);
  const out = [], seen = new Set(has), orgs = await ORG.orgsById(query, [...orders.map(l => l.org_id), ...closes.map(c => c.target_org_id)]);
  for (const l of orders) {
    const org = orgs.get(l.org_id);
    if (!org || org.archived_at || seen.has(l.org_id) || l.status === "completed" || notSold(org) || (l.order_json || {}).subscribed) continue;
    seen.add(l.org_id);
    const tz = org.timezone || DEFAULT_TZ, o = l.order_json;
    const fig = o ? F.orderFigures(o, l.signed_at ? ms(l.signed_at) : now, tz) : null;
    const at = l.first_charge_at || (fig ? fig.firstChargeAt : SL.firstChargeAt(l, now, tz));
    const st = SL.linkState(l, now);
    out.push({ orgId: l.org_id, orgName: org.name, plan: o ? o.planName : l.tier_id, tz, state: l.signed_at ? "signed_no_card" : st === "expired" ? "expired" : "sent",
      amountCents: fig ? fig.firstChargeCents : wholeCents(l.price_cents), at: new Date(at).toISOString(), on: dayIn(at, tz), linkExpired: st === "expired",
      source: { kind: "order", id: l.id, number: l.order_number || null } });
  }
  for (const c of closes) {
    const key = c.target_org_id || "email:" + String(c.contact_email).toLowerCase(), org = orgs.get(c.target_org_id);
    if (seen.has(key) || notSold(org)) continue;
    seen.add(key);
    const t = CP.termsFromRow({ ...c, timezone: org && org.timezone }, now), st = CP.closeState(c, now);
    if (st === "completed") continue;
    out.push({ orgId: c.target_org_id || null, orgName: c.org_name, plan: t.planName, tz: t.tz, state: st === "open" ? "sent" : "expired", amountCents: t.priceCents, at: t.firstChargeAt, on: t.firstChargeOn,
      linkExpired: st !== "open", source: { kind: "close_link", id: c.id, number: null } });
  }
  return out;
}

// ── The one-line total ─────────────────────────────────────────────────────
// Jan 1, 2027 is Steward's first charge day; once it has passed the line moves to the next day a charge is due.
const addUp = (l, cents) => { let n = 0; for (const r of l) n += cents(r) || 0; return n; };
const FIRST_DAY = "2027-01-01";
function totalDay(now, rows) {
  const today = orgToday({ timezone: DEFAULT_TZ }, new Date(now));
  if (today <= FIRST_DAY) return FIRST_DAY;
  return rows.filter(r => !r.unsigned && r.on && r.on >= today && CHARGES.has(r.state)).map(r => r.on).sort()[0] || today;
}
function totalOn(rows, day) {
  const due = rows.filter(r => r.on === day && CHARGES.has(r.state)), sum = l => addUp(l, r => r.amountCents);
  const cardDue = due.filter(r => r.payBy !== "check"), checks = due.filter(r => r.payBy === "check");   // PAYCHECK-1
  const will = cardDue.filter(r => r.card.onFile), cant = cardDue.filter(r => !r.card.onFile), paid = rows.filter(r => r.lastPaid && r.lastPaid.on === day);
  const waits = rows.filter(r => r.on === day && ["sent", "signed_no_card", "expired"].includes(r.state));
  const heads = l => new Set(l.map(r => r.orgId || r.subscriptionId || (r.source && r.source.id) || r)).size;   // FIX-214: two subscriptions, one organization
  const orgs = l => `${heads(l)} organization${heads(l) === 1 ? "" : "s"}`;
  const bits = [will.length ? `On ${F_DAY(day)} Steward will charge ${F.usd(sum(will))} to ${orgs(will)}.` : paid.length ? "" : `On ${F_DAY(day)} Steward will charge nothing.`];
  if (paid.length) bits.push(`${F.usd(addUp(paid, r => r.lastPaid.cents))} dated ${F_DAY(day)} is already paid by ${orgs(paid)}.`);
  if (checks.length) bits.push(`${F.usd(sum(checks))} more is invoiced that day to ${orgs(checks)} paying by check.`);
  if (cant.length) bits.push(`${F.usd(sum(cant))} from ${orgs(cant)} will fail: no card on file.`);
  if (waits.length) bits.push(`${F.usd(sum(waits))} more is agreed for that day by ${orgs(waits)}, and is charged only once signed with a card saved.`);
  return { day, willChargeCents: sum(will), orgs: heads(will), sentence: bits.filter(Boolean).join(" ") };
}

module.exports = { stewardSide, stripeSide, compare, chargeLine, stewardNext, factsFor, nextCharges, totalOn, totalDay, SUB_EXPAND, FIRST_DAY, LISTED };
