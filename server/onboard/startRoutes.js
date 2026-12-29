// server/onboard/startRoutes.js · ONBOARD-1 Stage 1. THE START LINK'S ROUTES.
//
//   POST /admin/orgs/:id/start-links     super-admin: raise one (returns /start/<token>)
//   GET  /admin/orgs/:id/start-links     super-admin: the org's links and its paper state
//   GET  /public/start/:token            the page's data: org, logo, the rendered order form
//   POST /public/start/:token/sign       typed name + title + "I agree" -> the click-wrap
//                                        record, then a Stripe Checkout URL
//   GET  /billing/agreement              Settings → Billing: the signed order form
//   GET  /billing/agreement/pdf          the same, as a PDF
//
// A GET never changes state. The token is single use: one signature per link,
// and the link is dead 14 days after it was raised. After she signs, the same
// link only hands back a fresh Checkout (a closed tab must not cost her the
// card step) until Stripe says the card went in; then it is used.
//
// Nothing is charged: Checkout runs in subscription mode on the org's existing
// Stripe customer with trial_end = the first charge date, or in setup mode
// when the price is $0. Prices, Stripe products and the thirty-day rule are
// untouched: a band link quotes the band's configured price, and a custom
// price rides on the band's own product as an inline amount.
"use strict";
const express = require("express");
const { newId } = require("../shared/newId");
const SL = require("./startLink");
const PRICING = require("../billing/pricing");
const ORDER = require("./orderRoutes");   // ORDER-1
const LT = require("./linkTruth");   // BILL-1
const ORG = require("../orgs/billingOrg");
const ONE = require("../billing/oneCheckout");
const CHECK = require("./checkStep");   // PAYCHECK-1
const PAY = require("../../shared/billing/payByCheck");
const { withFooter } = require("../../shared/billing/invoiceFooter");

const routers = { r1: express.Router() };
const SIGNER_ACTOR = "system:onboard/start-link";

function mount(ctx) {
  const { query, run, wrap, requireAuth, requireAdmin, requireSuperAdmin, billingStripe,
          billingCustomerColumn, publicAppUrl, orgTzName, opsAlert = null } = ctx;
  const app = routers.r1;
  // ORDER-3 item 3: a page load never counts; the sign / card step is limited per order, 20 an hour.
  const CARD = require("./cardStep");
  const { cardLimiter, page: pageLimiter } = CARD.limiters({ query });
  const tokenHash = t => SL.sha256("start:" + String(t || ""));

  // ORDER-2: an unsigned order that was replaced opens the order that replaced it (orderRoutes.linkForToken).
  const linkByToken = token => ORDER.linkForToken(token);
  async function orgFor(id) {
    const [o] = await query(`SELECT id, name, plan, logo_data, custom_price_cents, custom_price_ends_on,
        stripe_subscription_id, subscription_status, paper_done_at, data_in_at, billing_card_last4, billing_card_brand,
        ${billingCustomerColumn()} AS billing_customer_id FROM orgs WHERE id=?`, [id]);
    return o || null;
  }
  const whoName = async req => {
    const [u] = await query(`SELECT name, email FROM users WHERE id=?`, [req.user.userId]);
    return (u && (u.name || u.email)) || req.user.email || "Steward";
  };

  // ── Jonathan raises a link ────────────────────────────────────────────────
  app.post("/admin/orgs/:id/start-links", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
    const org = await orgFor(req.params.id);
    if (!org) return res.status(404).json({ error: "no_such_org", message: "That organization does not exist." });
    const held = await ORG.runningFor(billingStripe, { ...org, also: await ONE.linkedSubs(query, org.id) }, org.billing_customer_id);   // FIX-175: Stripe's answer, not the status on file
    if (held.state === "unread") return res.status(503).json({ error: "stripe_unreachable", message: ORG.UNREAD });
    if (held.other) return res.status(409).json({ error: "already_subscribed", message: ORG.notHeld(org.name) });
    const subscribed = held.state === "running";
    // ORDER-1 item 5: an org already paying signs its order too; signing it makes no second subscription.
    if (subscribed && (req.body || {}).order) return ORDER.create(req, res, org, await whoName(req), { subscribed: true });
    if (subscribed) {
      return res.status(409).json({ error: "already_subscribed",
        message: `${org.name} already has a Stripe subscription. Cancel it in Settings → Billing before raising a start link.` });
    }
    if ((req.body || {}).order) return ORDER.create(req, res, org, await whoName(req));   // ORDER-1: the order she signs
    const v = SL.validateStartLink(req.body || {}, org);
    if (!v.ok) return res.status(400).json(v);
    // One open link per org: two signed links would be two subscriptions.
    const open = await query(`SELECT id FROM start_links WHERE org_id=? AND status IN ('open','signed') AND expires_at > NOW()`, [org.id]);
    if (open.length && !(req.body || {}).replace) {
      return res.status(409).json({ error: "start_link_open", existingLinkId: open[0].id,
        message: `${org.name} already has an open start link. Send that one, or raise a new one with "replace" to retire it.` });
    }
    if (open.length) await run(`UPDATE start_links SET status='revoked' WHERE org_id=? AND status IN ('open','signed')`, [org.id]);
    const token = SL.newToken();
    const id = newId("stl");
    await run(`INSERT INTO start_links (id, org_id, token_hash, contact_name, contact_email, price_cents, price_basis, tier_id,
                 charge_mode, first_charge_on, note, status, expires_at, created_by, created_by_name)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,'open', NOW() + make_interval(days => ?), ?, ?)`,
      [id, org.id, tokenHash(token), v.contactName, v.contactEmail, v.price.cents, v.price.basis, v.price.tierId,
       v.chargeMode, v.firstChargeOn, v.note, SL.EXPIRES_DAYS, req.user.userId, await whoName(req)]);
    const [row] = await query(`SELECT expires_at FROM start_links WHERE id=?`, [id]);
    res.status(201).json({
      id, url: `${publicAppUrl()}/start/${token}`, path: `/start/${token}`,
      orgName: org.name, contactName: v.contactName, contactEmail: v.contactEmail,
      priceUsd: v.price.cents / 100, priceBasis: v.price.basis, chargeMode: v.chargeMode,
      firstChargeOn: v.firstChargeOn, expiresAt: row.expires_at,
      sentence: `Single use, and it expires ${require("../billing/closeLink").formatChargeDate(row.expires_at, await orgTzName(org.id))}. Nothing is charged when she signs.`,
    });
  }));

  app.get("/admin/orgs/:id/start-links", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
    const org = await orgFor(req.params.id);
    if (!org) return res.status(404).json({ error: "no_such_org" });
    const links = await query(`SELECT id, contact_name, contact_email, price_cents, price_basis, charge_mode, first_charge_on,
        status, pay_by, expires_at, signed_at, completed_at, created_at, created_by_name,
        order_number, order_json, order_version, order_updated_at, deal_id, sent_at FROM start_links WHERE org_id=? ORDER BY created_at DESC`, [org.id]);
    const [admin] = await query(`SELECT name, email FROM users WHERE org_id=? AND role='admin' AND deactivated_at IS NULL AND is_super_admin IS NOT TRUE ORDER BY created_at LIMIT 1`, [org.id]);
    const deal = await require("../admin/sales/orderDeal").dealForOrg(query, org.id);   // ORDER-1: the deal that moves
    res.json({
      orgName: org.name, paperDoneAt: org.paper_done_at, dataInAt: org.data_in_at,
      customPriceUsd: org.custom_price_cents != null ? org.custom_price_cents / 100 : null,
      bands: PRICING.TIERS.map(t => ({ id: t.id, band: t.band, monthlyUsd: t.monthlyUsd })),
      heldBands: PRICING.LEGACY_TIERS.map(t => ({ id: t.id, band: `${t.band} (no longer sold)` })),   // PRICING-3: shown only on an order written on one
      links: links.map(l => ({ ...l, state: SL.linkState(l) })),
      admin: admin || null, deal: deal || null, orderDefaults: require("./order").DEFAULTS,
    });
  }));

  // ── The page ─────────────────────────────────────────────────────────────
  // The order form is rendered for THIS moment (a "30 days" link names today's
  // date) and its hash travels with it, so the sign step can prove the text
  // she agreed to is the text she was shown.
  async function pageFor(link) {
    const org = await orgFor(link.org_id);
    const tz = await orgTzName(link.org_id);
    const tier = PRICING.tierById(link.tier_id);
    const now = link.signed_at ? new Date(link.signed_at).getTime() : Date.now();
    const doc = SL.renderAgreement({
      orgName: org.name, priceCents: link.price_cents, priceBasis: link.price_basis, band: tier && tier.band,
      link, agreementVersion: require("../billing/customerAgreement").VERSION, now, tz,
    });
    return { org, tz, doc };
  }

  app.get("/public/start/:token", pageLimiter, wrap(async (req, res) => {
    const link = await linkByToken(req.params.token);
    const state = SL.linkState(link);
    if (state === "missing") return res.status(404).json({ error: "not_found", message: "This start link does not exist. Ask your Steward contact for a new one." });
    const gone = LT.refusal(link, state, await orgTzName(link.org_id));   // BILL-1 item 2
    if (gone) return res.status(410).json(gone);
    if (link.order_json) {   // ORDER-1: the order page
      const [org] = await query(`SELECT name, logo_data FROM orgs WHERE id=?`, [link.org_id]);
      const sig = await ORDER.signatureOf(link.id);
      return res.json({ state, orgName: org.name, logo: org.logo_data || null, contactName: link.contact_name, contactEmail: link.contact_email,
        expiresAt: link.expires_at, replaces: link.replaces || null, confirmation: sig ? ORDER.confirmation(sig, link.pay_by) : null, ...(await ORDER.page(link, state)) });
    }
    const { org, tz, doc } = await pageFor(link);
    let confirmation = null;
    if (link.signed_at) {
      const [sig] = await query(`SELECT price_cents, first_charge_at FROM start_signatures WHERE start_link_id=?`, [link.id]);
      if (sig) confirmation = SL.confirmationSentence({ priceCents: sig.price_cents, firstChargeAt: sig.first_charge_at, tz });
    }
    res.json({
      state, orgName: org.name, logo: org.logo_data || null,
      contactName: link.contact_name, contactEmail: link.contact_email,
      priceUsd: link.price_cents / 100, firstChargeDate: doc.firstChargeDate, chargeMode: link.charge_mode,
      agreement: { text: doc.text, sha256: doc.sha256, version: doc.version },
      expiresAt: link.expires_at, confirmation,
    });
  }));

  // ── She signs ────────────────────────────────────────────────────────────
  app.post("/public/start/:token/sign", cardLimiter, wrap(async (req, res) => {
    const link = await linkByToken(req.params.token);
    const state = SL.linkState(link);
    if (state === "missing") return res.status(404).json({ error: "not_found" });
    if (state === "completed") return res.status(410).json({ error: state, message: "This start link has been used: the agreement is signed and the card is saved." });
    const gone = LT.refusal(link, state, await orgTzName(link.org_id));   // BILL-1 item 2
    if (gone) return res.status(410).json(gone);
    const b = req.body || {};
    // FIX-175: an order made as already paying asks for no card. If that subscription has ended since, signing it would
    // set up a plan nothing ever charges, so it isn't signed.
    // And any other order asks for a card or an invoice, so it is refused while a subscription runs: a second one would
    // charge her twice. Her own check order's subscription isn't a second one: that is the same order, tried again.
    const kept = link.signed_at ? "Your signature is saved and nothing was charged." : "Nothing was signed and nothing was charged.";
    const sells = link.order_json && link.order_json.subscribed ? false : link.price_cents > 0;
    const plannedOrg = await orgOf(link.org_id);
    const held = billingStripe && (sells || (link.order_json && link.order_json.subscribed)) ? await ORG.runningFor(billingStripe, plannedOrg, plannedOrg.billing_customer_id) : { state: "none" };
    if (link.order_json && link.order_json.subscribed) {
      if (held.state === "unread" || !billingStripe) return res.status(503).json({ error: "stripe_unreachable", message: `This order couldn't be checked just now. ${kept} Try again in a minute.` });
      if (held.state !== "running" || held.other) return res.status(409).json({ error: "plan_ended", message: `This order was written for a Steward plan that has since ended, so it can't be used. ${kept} Ask your Steward contact for a new order.` });
    }
    if (sells && held.state === "running") {
      const own = (held.sub.metadata || {}).startLinkId === link.id, byCheck = (PAY.isWay(b.payBy) ? b.payBy : link.pay_by) === "check";
      if (own && !byCheck) return alreadyDone(res);
      if (!own) return planRuns(res, plannedOrg, kept);
    } else if (sells && billingStripe) {   // asked again in the turn, which is what refuses when Stripe can't say now
      const by = await ONE.boughtByLink({ query, stripe: billingStripe }, link.id).catch(() => null);
      if (by) return planRuns(res, plannedOrg, kept, { by });
    }
    if (link.order_json) {   // ORDER-1: the order is signed by ORDER.sign; the card step below is shared
      if (state === "open") {
        const r = await ORDER.sign(req, link, b);
        if (!r.ok) return res.status(r.status).json(r.body);
      }
      // PAYCHECK-1: she can still choose another way after signing (a card page she couldn't finish, a check instead).
      else if (PAY.isWay(b.payBy)) await run(`UPDATE start_links SET pay_by=? WHERE id=? AND status='signed'`, [b.payBy, link.id]);
      const [fresh] = await query(`SELECT * FROM start_links WHERE id=?`, [link.id]);
      if (fresh.pay_by === "check") return payByCheck(req, res, fresh);
      if (fresh.order_json.subscribed) {   // already paying: the card on file stays; no Checkout, no second subscription
        await run(`UPDATE start_links SET status='completed', completed_at=COALESCE(completed_at, NOW()) WHERE id=? AND status='signed'`, [link.id]);
        await require("./startComplete").stampPaperDone(link.org_id);
        // ORDER-5 item 5: already paying, so signing is the moment both exist: the one signed copy.
        await require("./signedCopy").sendOnce(ctx, link.id).catch(e => console.error(`[order] ${link.order_number}: the signed copy failed:`, e.message));
        const sig = await ORDER.signatureOf(link.id);
        return res.json({ ok: true, checkoutUrl: null, completed: true, confirmation: ORDER.confirmation(sig, fresh.pay_by), signed: (await ORDER.page(fresh, "completed")).order.signed });
      }
      const org = await orgOf(link.org_id);
      const sig = await ORDER.signatureOf(link.id);
      const signedBody = { confirmation: ORDER.confirmation(sig, fresh.pay_by), signed: (await ORDER.page(fresh, "signed")).order.signed };
      // ORDER-3 item 4: past this line she has signed. Whatever fails, she reads one sentence and can try again.
      let session;
      try {
        const step = await cardStep(fresh, { sells, token: req.params.token, tz: await orgTzName(link.org_id) });
        if (step.runs) return planRuns(res, org, "Your signature is saved and nothing was charged.", step.runs);
        if (step.done) return alreadyDone(res);
        session = step.session;
      } catch (err) {
        return CARD.failed({ run, opsAlert, req, res, link: fresh, orgName: org && org.name, err, body: signedBody });
      }
      await CARD.cleared(run, link.id);
      return res.json({ ok: true, checkoutUrl: session.url, ...signedBody });
    }
    const { org, tz, doc } = await pageFor(link);
    if (state === "open") {
      const name = String(b.name || "").trim().slice(0, 200);
      const title = String(b.title || "").trim().slice(0, 200);
      if (name.length < 2) return res.status(400).json({ error: "name_required", message: "Type your full name to sign." });
      if (!title) return res.status(400).json({ error: "title_required", message: "Type your title." });
      if (b.agree !== true) return res.status(400).json({ error: "agree_required", message: "Tick \"I agree\" to sign." });
      // The text she agreed to must be the text on her screen. A stale page
      // (the date rolled past midnight on a "30 days" link) re-reads it.
      if (String(b.sha256 || "") !== doc.sha256) {
        return res.status(409).json({ error: "agreement_changed", message: "The agreement on this page has changed since you opened it. It has been reloaded; read it again and sign.",
          agreement: { text: doc.text, sha256: doc.sha256, version: doc.version } });
      }
      const sigId = newId("sig");
      const ip = String(req.headers["x-forwarded-for"] || req.ip || "").split(",")[0].trim().slice(0, 100) || null;
      const ua = String(req.headers["user-agent"] || "").slice(0, 500) || null;
      // Single use: the UPDATE claims the link, so two tabs cannot both sign.
      const claimed = await query(`UPDATE start_links SET status='signed', signed_at=NOW(), signature_id=?, first_charge_at=?
                                    WHERE id=? AND status='open' RETURNING id`, [sigId, doc.firstChargeAt.toISOString(), link.id]);
      if (!claimed.length) return res.status(409).json({ error: "already_signed", message: "This agreement has already been signed." });
      await run(`INSERT INTO start_signatures (id, org_id, start_link_id, signer_name, signer_title, signer_email, ip, user_agent,
                   agreement_version, text_sha256, rendered_text, price_cents, first_charge_at, created_by, created_by_name)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [sigId, org.id, link.id, name, title, link.contact_email, ip, ua, doc.version, doc.sha256, doc.text,
         link.price_cents, doc.firstChargeAt.toISOString(), SIGNER_ACTOR, name]);
      if (req.audit) req.audit.summary = `${name} (${title}) signed the start agreement for ${org.name}`;
      link.status = "signed"; link.first_charge_at = doc.firstChargeAt;
    }
    // The card step. Fresh each time she asks, until Stripe says it is done. ORDER-3 item 4: never a raw 500.
    const [fresh] = await query(`SELECT * FROM start_links WHERE id=?`, [link.id]);
    let session;
    try {
      const step = await cardStep(fresh, { sells, token: req.params.token, tz });
      if (step.runs) return planRuns(res, org, "Your signature is saved and nothing was charged.", step.runs);
      if (step.done) return alreadyDone(res);
      session = step.session;
    } catch (err) {
      return CARD.failed({ run, opsAlert, req, res, link: fresh, orgName: org && org.name, err });
    }
    await CARD.cleared(run, link.id);
    const [sig] = await query(`SELECT price_cents, first_charge_at FROM start_signatures WHERE start_link_id=?`, [link.id]);
    res.json({ ok: true, checkoutUrl: session.url,
      confirmation: SL.confirmationSentence({ priceCents: sig.price_cents, firstChargeAt: sig.first_charge_at, tz }) });
  }));

  // The org as both payment steps need it: its Stripe customer, and (PAYCHECK-1) the subscription a check moves to invoices.
  async function orgOf(id) { return (await query(`SELECT id, name, stripe_subscription_id, ${billingCustomerColumn()} AS billing_customer_id FROM orgs WHERE id=?`, [id]))[0]; }

  // FIX-214: what this order may do next, inside the organization's turn. Every other page she could still finish is closed
  // (FIX-175's, and Settings' own), and Stripe is asked last. { runs } when she has a plan by another way in (`by`:
  // a close link for a new organization she finished herself), else { own }: the subscription this same order made on an
  // earlier try, or null. Throws when Stripe can't say, which is the card step's
  // failure: her signature stays and she can try again.
  async function wayIn(link, org) {
    if (!(await ONE.clearWay({ query, stripe: billingStripe }, org.id, org.billing_customer_id, { linkId: link.id, own: link.stripe_session_id }))) return { runs: {} };
    const held = await ORG.runningFor(billingStripe, org, org.billing_customer_id);
    if (held.state === "unread") throw new Error("Stripe couldn't be asked whether a subscription is running.");
    if (held.state === "running") return (held.sub.metadata || {}).startLinkId === link.id ? { own: held.sub } : { runs: {} };
    const by = await ONE.boughtByLink({ query, stripe: billingStripe }, link.id);
    return by ? { runs: { by } } : { own: null };
  }
  const inTurn = async (orgId, work) => {
    const r = await ONE.turn(orgId, work);
    if (r && r.busy === true) throw new Error("somebody else's signup for this organization didn't end in time");
    return r;
  };
  const readAgain = async id => (await query(`SELECT * FROM start_links WHERE id=?`, [id]))[0];   // another tab may have opened its page while this one waited
  // { session }, or { runs } when she has a plan by another way in, or { done } when this order's own card went in.
  async function cardStep(signed, { sells, token, tz }) {
    if (!billingStripe) throw Object.assign(new Error("Billing has no Stripe key on this server."), { code: "billing_unavailable" });
    if (!sells) return { session: await openCard(signed, { org: await orgOf(signed.org_id), token, tz }) };   // $0: a card is saved, nothing is sold
    return inTurn(signed.org_id, async () => {
      const link = await readAgain(signed.id), org = await orgOf(signed.org_id), way = await wayIn(link, org);
      if (way.runs) return way;
      if (way.own || !(await ownClosed(link))) return { done: true };
      return { session: await openCard(link, { org, token, tz }) };
    });
  }
  // Her own last Checkout is closed before another opens, so a tab left open can't be finished too.
  const ownClosed = async link => !link.stripe_session_id || ONE.closed(billingStripe, link.stripe_session_id);
  // Opened and kept on her order. When another tab got there first, that tab's Checkout is the one, and this one is closed.
  async function openCard(link, { org, token, tz }) {
    const session = await billingStripe.checkout.sessions.create(await checkoutParams({ link, org, token, tz }));
    const saved = await query(`UPDATE start_links SET stripe_session_id=? WHERE id=? AND status='signed' AND stripe_session_id IS NOT DISTINCT FROM ? RETURNING id`, [session.id, link.id, link.stripe_session_id]);
    if (saved.length) return session;
    await billingStripe.checkout.sessions.expire(session.id);
    const [now] = await query(`SELECT stripe_session_id FROM start_links WHERE id=?`, [link.id]);
    const theirs = await billingStripe.checkout.sessions.retrieve(now.stripe_session_id);
    if (theirs.status !== "open" || !theirs.url) throw new Error("another tab opened the card page, and it has closed since");
    return theirs;
  }
  const alreadyDone = res => res.status(409).json({ error: "already_done", message: "This order is signed and your plan is set up. Reload the page in a minute." });
  const planRuns = (res, org, kept, { by } = {}) => res.status(409).json({ error: "already_subscribed", message: by
    ? `${by.name} already has a Steward plan, set up with this email address, so this order isn't needed. ${kept} If ${org.name} needs a plan of its own, ask your Steward contact for a new order.`
    : `${org.name} already has a Steward plan, so this order isn't needed. ${kept}` });

  // PAYCHECK-1: signed, paying by check. No card and no Checkout; the order is done.
  async function payByCheck(req, res, link) {
    const org = await orgOf(link.org_id);
    const sig = await ORDER.signatureOf(link.id);
    const body = { payBy: "check", confirmation: ORDER.confirmation(sig, "check") };
    try {
      if (!billingStripe) throw Object.assign(new Error("Billing has no Stripe key on this server."), { code: "billing_unavailable" });
      const product = link.order_json.subscribed ? null
        : (await require("../billing/bandProduct").productFor(billingStripe, link.tier_id, { mode: require("../billing/stripeKeys").billingStripeMode() })).id;
      // An order made as already paying moves its own subscription to invoices and sells nothing. Any other makes its
      // subscription here, inside the turn.
      const r = link.order_json.subscribed ? await CHECK.start({ ...ctx, customerFor }, { link, org, product }) : await inTurn(link.org_id, async () => {
        const now = await readAgain(link.id), its = await orgOf(link.org_id), way = await wayIn(now, its);
        return way.runs ? way : CHECK.start({ ...ctx, customerFor }, { link: now, org: its, product, own: way.own });
      });
      if (r.runs) return planRuns(res, org, "Your signature is saved and nothing was charged.", r.runs);
      if (r.cardIn) {
        await run(`UPDATE start_links SET pay_by='card' WHERE id=?`, [link.id]);
        return res.status(409).json({ error: "card_already_in", message: "Your card was already added, so this order is paid by card. Reload the page." });
      }
      if (link.order_json.subscribed) {
        await run(`UPDATE start_links SET status='completed', completed_at=COALESCE(completed_at, NOW()) WHERE id=? AND status='signed'`, [link.id]);
        await require("./startComplete").stampPaperDone(link.org_id);
        await require("./signedCopy").sendOnce(ctx, link.id).catch(e => console.error(`[order] ${link.order_number}: the signed copy failed:`, e.message));
      }
    } catch (err) {
      return CARD.failed({ run, opsAlert, req, res, link, orgName: org && org.name, err, body: { ...body, signed: (await ORDER.page(link, "signed")).order.signed } });
    }
    await CARD.cleared(run, link.id);
    const [done] = await query(`SELECT * FROM start_links WHERE id=?`, [link.id]);
    if (req.audit) req.audit.summary = `Order ${link.order_number}: signed, paying by check`;
    return res.json({ ok: true, checkoutUrl: null, completed: true, ...body, signed: (await ORDER.page(done, "completed")).order.signed });
  }

  // The org's Stripe customer, made when it has none, with the check line as its invoice footer (PAYCHECK-1).
  async function customerFor(link, org) {
    if (org.billing_customer_id) return org.billing_customer_id;
    // ORDER-5 item 2: Stripe's own receipts go to the billing contact she named on the order (the signer when blank).
    const [osg] = link.order_json ? await query(`SELECT billing_email FROM order_signatures WHERE start_link_id=?`, [link.id]) : [];
    const c = await billingStripe.customers.create(withFooter({ email: (osg && osg.billing_email) || link.contact_email, name: org.name, metadata: { orgId: org.id } }));
    await run(`UPDATE orgs SET ${billingCustomerColumn()}=? WHERE id=? AND ${billingCustomerColumn()} IS NULL`, [c.id, org.id]);
    return c.id;
  }

  // Subscription mode with trial_end on the org's own customer; setup mode at $0.
  async function checkoutParams({ link, org, token, tz }) {
    const customer = await customerFor(link, org);
    const back = `${publicAppUrl()}/start/${token}`;
    const plan = `${link.tier_id}_monthly`;
    const metadata = { startLinkId: link.id, orgId: org.id, plan };
    const firstCharge = new Date(link.first_charge_at);
    const base = { customer, metadata, success_url: back + "?done=1", cancel_url: back };
    if (!(link.price_cents > 0)) {
      return { ...base, mode: "setup", payment_method_types: ["card"], setup_intent_data: { metadata } };
    }
    const tier = PRICING.tierById(link.tier_id);
    // ORDER-3 item 2: the band's product by its own id or lookup key, never through the monthly price's variable.
    const product = async () => (await require("../billing/bandProduct").productFor(billingStripe, link.tier_id, { mode: require("../billing/stripeKeys").billingStripeMode() })).id;
    let lineItem;
    if (link.order_json) {   // ORDER-1: the typed price, per month or per year, on the band's own product
      const pieces = ORDER.checkoutPieces(link, await product());
      const sig = await ORDER.signatureOf(link.id);
      const meta = { ...metadata, plan: pieces.plan };
      // ORDER-4 item 3: an org with nobody in it yet lands her signed in, with FIX-32's one-time key (its hash only).
      const signin = await require("./orderSignin").forCheckout({ query, run, publicAppUrl }, link);
      return {
        ...base, ...(signin ? { success_url: signin.successUrl } : {}), metadata: signin ? { ...meta, ...signin.metadata } : meta,
        mode: "subscription", line_items: [pieces.lineItem], payment_method_collection: "always",
        subscription_data: ORDER.PLANT === "chargeearly" ? { metadata: meta } : { trial_end: LT.trialEnd(firstCharge), metadata: meta },
        custom_text: { submit: { message: ORDER.confirmation(sig, link.pay_by).replace(/^Signed\. /, "") } },
      };
    }
    if (link.price_basis === "band") {
      const priceId = tier && process.env[tier.envMonthly];   // a band link sells the band's own monthly price
      if (!priceId) throw Object.assign(new Error(`No Stripe price is configured for ${link.tier_id} (${tier && tier.envMonthly}).`), { status: 400 });
      lineItem = { price: priceId, quantity: 1 };
    } else {
      // A custom amount, on the band's own product: no new product, no new price.
      lineItem = { quantity: 1, price_data: { currency: "usd", product: await product(), unit_amount: link.price_cents, recurring: { interval: "month" } } };
    }
    return {
      ...base, mode: "subscription", line_items: [lineItem], payment_method_collection: "always",
      subscription_data: { trial_end: LT.trialEnd(firstCharge), metadata },
      custom_text: { submit: { message: SL.confirmationSentence({ priceCents: link.price_cents, firstChargeAt: firstCharge, tz })
        .replace(/^Signed\. /, "") } },
    };
  }

  // ── Settings → Billing: the signed order form ────────────────────────────
  async function latestSignature(orgId) {
    const [s] = await query(`SELECT id, signer_name, signer_title, signer_email, signed_at, agreement_version, text_sha256,
        rendered_text, price_cents, first_charge_at, (SELECT name FROM orgs WHERE id = start_signatures.org_id) AS org_name,
        (SELECT l.status FROM start_links l WHERE l.id = start_signatures.start_link_id AND l.org_id = start_signatures.org_id) AS link_status,
        (SELECT l.order_number FROM start_links l WHERE l.id = start_signatures.start_link_id AND l.org_id = start_signatures.org_id) AS order_number,
        (SELECT l.tier_id FROM start_links l WHERE l.id = start_signatures.start_link_id AND l.org_id = start_signatures.org_id) AS tier_id
        FROM start_signatures WHERE org_id=? ORDER BY signed_at DESC LIMIT 1`, [orgId]);
    // HONEST-9 item 4 (fleet: "The Band section counts 71 records while the order paragraph says 138 records"): this
    // counted every person not deleted. The records are Billing's own count, shared/numbers/records.js.
    if (s) s.records = await require("../../shared/numbers/records").countRecords(query, orgId);
    return s || null;
  }
  app.get("/billing/agreement", requireAuth, requireAdmin, wrap(async (req, res) => {
    const s = await latestSignature(req.user.orgId);
    if (!s) return res.json({ agreement: null });
    const tz = await orgTzName(req.user.orgId);
    res.json({ agreement: {
      id: s.id, signerName: s.signer_name, signerTitle: s.signer_title, signerEmail: s.signer_email,
      signedAt: s.signed_at, version: s.agreement_version, sha256: s.text_sha256, text: s.rendered_text,
      priceUsd: s.price_cents / 100, firstChargeAt: s.first_charge_at,
      firstChargeDate: require("../billing/closeLink").formatChargeDate(s.first_charge_at, tz),
      // HONEST-7 item 2: an order withdrawn or replaced after she signed charges nothing, and Billing says so.
      orderNumber: s.order_number || null, withdrawn: s.link_status === "revoked",
      // HONEST-8 item 2: the band the order was written for, beside the org's own band today, so a person sees why they differ.
      ...(() => {
        const P = require("../../shared/pricing.js");
        const ob = s.tier_id ? (P.bandById(s.tier_id) || null) : null, cb = P.bandForRecords(s.records);
        return { orderBand: ob ? { id: ob.id, words: P.bandWords(ob) } : null,
          currentBand: cb ? { id: cb.id, words: P.bandWords(cb), records: s.records } : null,
          bandsDiffer: !!(ob && cb && ob.id !== cb.id && !(P.isHeldBand(ob.id) && s.records >= ob.minRecords && s.records <= ob.maxRecords)) };
      })(),
    } });
  }));
  app.get("/billing/agreement/pdf", requireAuth, requireAdmin, wrap(async (req, res) => {
    const s = await latestSignature(req.user.orgId);
    if (!s) return res.status(404).json({ error: "no_agreement" });
    const pdf = await require("./agreementPdf").render(s);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="steward-order-form-${String(s.signed_at.toISOString ? s.signed_at.toISOString() : s.signed_at).slice(0, 10)}.pdf"`);
    res.end(pdf);
  }));
}

module.exports = { routers, mount, SIGNER_ACTOR };
