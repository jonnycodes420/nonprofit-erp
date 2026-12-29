// server/billing/closeMint.js · CLOSE-1. ONE CLOSE PATH.
//
// The body of POST /admin/close-links, moved here VERBATIM so a second door
// (the HubSpot deal sync) can make a close the same way the /ops console does:
// same validation, same refusals, same Stripe price check, same Checkout
// session, same close_links row. The route is now a thin call to
// mintCloseLink(); what it returns is what the route sends.
//
// routes/billing.js configures this module once at mount() with the bindings
// the body reads, so nothing here holds a second copy of them. `actor` is who
// made the close: { id, name } (the route passes the super admin's user id and
// email, exactly what it wrote before).
"use strict";
const { newId } = require("../shared/newId");
const ORG = require("../orgs/billingOrg");
const ONE = require("./oneCheckout");
const PRICING = require("./pricing");
const { withTransaction, queryTx, runTx } = require("../db/query");

// The close link of an organization that exists, still open.
const openLink = async (q, orgId) => (await q(
  `SELECT id, plan, created_at FROM close_links
    WHERE target_org_id=? AND status='open' AND replaced_by IS NULL AND expired_at IS NULL
      AND COALESCE(expires_at, created_at + INTERVAL '24 hours') > NOW() ORDER BY created_at DESC LIMIT 1`, [orgId]))[0] || null;
const linkOpen = (res, org, link) => res.status(409).json({ error: "close_link_open", existingLinkId: link.id,
  message: `${org.name} already has an open close link on ${link.plan}. Use that link, or let it be walked, before raising another.` });

let D = null;
function configure(deps) { D = deps; }
const configured = () => !!D;
// CLOSE-1: the platform-billing Stripe client the close path uses, for the HubSpot sync's expiry check.
const stripe = () => (D && D.billingStripe) || null;

// CLOSE-1 item 2: `hubspot` is the deal a HubSpot-minted link belongs to
// ({ dealId, dealName, ownerName, pipelineId }). It rides the same INSERT, so
// close_links_one_per_hubspot_deal refuses a second link for one deal at the
// moment the row is written. The /ops route passes none.
async function mintCloseLink({ body, actor, hubspot = null }) {
  if (!D) throw new Error("closeMint: not configured (routes/billing.js mount() has not run)");
  const { query, run, billingStripe, billingCustomerColumn, validateOrgClose, validateCloseLink,
          planAmountUsd, planInterval, handleBillingConfigError, mintSigninKey, checkoutSessionParams,
          publicAppUrl, signinSuccessUrl, computeTrialEnd } = D;
  // The route's `res`, as a value: the body below is unchanged and still calls
  // res.status(..).json(..); this records the answer instead of sending it.
  const out = { status: 200, json: null };
  const res = { status(c) { out.status = c; return res; }, json(b) { out.json = b; return out; } };
  // TWO WAYS IN, ONE PATH THROUGH.
  //
  // `orgId` in the body means the customer is ALREADY an organisation in
  // Steward and this link only has to attach a subscription to it. Everything
  // after this block - the price check, the Checkout session, the row, the
  // thirty-day sentence - is identical for both, because a second close path
  // is a second set of rules about what a close is.
  //
  // The email-in-use refusal below is the reason this exists. It is correct for
  // a NEW org (a close link mints the first admin, and users.email is globally
  // unique), and it was the only thing standing between the console and an org
  // that already has an account. Here no user is created, so there is nothing
  // to collide with, and the check is deliberately NOT applied.
  const targetOrgId = String((body || {}).orgId || "").trim();
  let orgName, contactEmail, plan, targetOrg = null;

  if (targetOrgId) {
    const v = validateOrgClose(body || {});
    if (!v.ok) return res.status(400).json({ error: v.error, message: v.message });
    plan = v.plan;

    const orgRows = await query(
      `SELECT id, name, plan, subscription_status, stripe_subscription_id,
              ${billingCustomerColumn()} AS billing_customer_id
         FROM orgs WHERE id=?`, [v.orgId]);
    if (!orgRows.length) return res.status(404).json({ error: "org_not_found", message: "That organization does not exist." });
    targetOrg = orgRows[0];
    orgName = targetOrg.name;

    // Already paying is not a thing to do twice. A second live subscription on
    // the same org bills the customer twice and neither side notices until an
    // invoice lands, so this refuses and names the plan they are already on.
    // FIX-175: Stripe says whether it runs, so an org whose subscription ended can be closed again.
    const held = await ORG.runningFor(billingStripe, targetOrg, targetOrg.billing_customer_id);
    if (held.state === "unread") return res.status(503).json({ error: "stripe_unreachable", message: ORG.UNREAD });
    if (held.state === "running") {
      return res.status(409).json({
        error: "already_subscribed",
        message: held.other ? ORG.notHeld(targetOrg.name) : `${targetOrg.name} already has a Stripe subscription (${targetOrg.plan || "unknown plan"}). `
               + `Cancel it from Settings, Billing before closing them again.`,
      });
    }

    // AND NOT TWICE. Two open links against one org both complete into two
    // Stripe subscriptions; the second overwrites the first on the org row and
    // the first goes on billing the customer with nothing in Steward pointing
    // at it. The already_subscribed check above cannot see this one, because
    // neither link has been walked yet.
    const openAlready = await openLink(query, v.orgId);
    if (openAlready) return linkOpen(res, targetOrg, openAlready);

    // The link goes to a person, and for an existing org that person is its
    // admin. Read it rather than let it be typed: an address typed here that
    // does not match the org is how somebody ends up owning an organisation
    // they have never seen.
    const admins = await query(
      `SELECT email FROM users WHERE org_id=? AND role='admin' AND deactivated_at IS NULL
        ORDER BY created_at ASC LIMIT 1`, [v.orgId]);
    if (!admins.length) {
      return res.status(409).json({
        error: "no_active_admin",
        message: `${targetOrg.name} has no active admin to send the link to. Invite one first.`,
      });
    }
    contactEmail = String(admins[0].email).trim().toLowerCase();
  } else {
    const v = validateCloseLink(body || {});
    if (!v.ok) return res.status(400).json({ error: v.error, message: v.message });
    ({ orgName, contactEmail, plan } = v);

    const clash = await query("SELECT id FROM users WHERE lower(email) = lower(btrim(?))", [contactEmail]);
    if (clash.length) {
      // Name WHICH org holds it, and whether that account is still usable. The
      // bare refusal sent somebody to the database to find out.
      const holder = await query(
        `SELECT u.deactivated_at, o.id AS org_id, o.name AS org_name
           FROM users u LEFT JOIN orgs o ON o.id = u.org_id
          WHERE lower(u.email) = lower(btrim(?)) LIMIT 1`, [contactEmail]);
      const h = holder[0] || {};
      const where = h.org_name ? `"${h.org_name}"` : "an organization";
      const message = h.deactivated_at
        ? `That email belongs to a removed user of ${where}. Removing a user does not free the address - delete that organization to reuse it, or use a different email.`
        : `That email is already the ${where} account. To put an existing organization on a plan, close it from Organizations instead of minting a new link.`;
      return res.status(409).json({
        error: "email_in_use", message,
        orgId: h.org_id || null, orgName: h.org_name || null, removedUser: !!h.deactivated_at,
      });
    }
  }

  const priceId = process.env[plan.env];
  if (!priceId) {
    return res.status(400).json({
      error: "plan_not_configured",
      message: `No Stripe price is configured for the ${plan.name} plan yet (${plan.env}).`,
    });
  }
  // PRICING-1: a new organisation pays the band's setup fee at signing. PRICING-3: with no Stripe price set for
  // it there is no link, never a link that says $0.
  const setupFee = PRICING.setupFeeOf(PRICING.soldTierById(plan.tierId), process.env, !targetOrg);
  if (setupFee.missing) {
    return res.status(400).json({
      error: "plan_not_configured",
      message: `No Stripe price is configured for the ${plan.name} setup fee yet (${plan.setupEnv}), so no link was made.`,
    });
  }
  if (!billingStripe) return res.status(503).json({ error: "Stripe not configured" });

  // THE PRICE ON THE PAGE MUST BE THE PRICE IN STRIPE.
  // A configured price id is not enough. Production already carried live price
  // ids from BUILD-24's retired lower set, so "configured" was true and the
  // amounts were wrong: Checkout would have read the sentence closeLink.js
  // composes while Stripe charged the retired amount. That is precisely the
  // contradiction between the contract and the product this build exists to
  // remove, so the amount is CHECKED against Stripe before a link is ever
  // minted, and a mismatch names both numbers rather than failing quietly.
  // (The retired figures are deliberately not written here: a dead price in a
  // comment is a dead price somebody copies — tests/invitation-only.test.js
  // bans them from this file, comments included.)
  try {
    const price = await billingStripe.prices.retrieve(priceId);
    const expected = planAmountUsd(plan) * 100;
    const wantInterval = planInterval(plan);
    const monthly = price.recurring && price.recurring.interval === wantInterval && price.recurring.interval_count === 1;
    if (price.unit_amount !== expected || price.currency !== "usd" || !monthly) {
      const actual = price.unit_amount != null ? `$${(price.unit_amount / 100).toFixed(2)} ${String(price.currency).toUpperCase()}` : "an unreadable amount";
      const cadence = price.recurring ? `every ${price.recurring.interval_count || 1} ${price.recurring.interval}` : "not recurring";
      console.error(
        `[close-link] PRICE MISMATCH: ${plan.env} (${priceId}) is ${actual}, ${cadence}, ` +
        `but the ${plan.name} plan is $${planAmountUsd(plan)} every ${planInterval(plan)}. Refusing to mint a link that would ` +
        `quote one number and charge another. Run scripts/ops/stripe-live-prices.js and point ${plan.env} at the price it prints.`
      );
      return res.status(400).json({
        error: "plan_price_mismatch",
        message: `${plan.env} points at a Stripe price of ${actual} ${cadence}, but ${plan.name} is $${planAmountUsd(plan)} every ${planInterval(plan)}. `
               + `Create the price at the right amount and update ${plan.env} before closing anyone.`,
      });
    }
    // PRICING-3: the setup fee the same way. The page says its amount, so Stripe has to charge that amount, once.
    if (setupFee.priceId) {
      const fee = await billingStripe.prices.retrieve(setupFee.priceId);
      if (fee.unit_amount !== setupFee.usd * 100 || fee.currency !== "usd" || fee.recurring) {
        const actual = fee.unit_amount != null ? `$${(fee.unit_amount / 100).toFixed(2)} ${String(fee.currency).toUpperCase()}` : "an unreadable amount";
        const how = fee.recurring ? "recurring" : "once";
        console.error(`[close-link] PRICE MISMATCH: ${plan.setupEnv} (${setupFee.priceId}) is ${actual}, ${how}, but the ${plan.name} setup fee is $${setupFee.usd}, once. No link was made.`);
        return res.status(400).json({
          error: "plan_price_mismatch",
          message: `${plan.setupEnv} points at a Stripe price of ${actual}, ${how}, but the ${plan.name} setup fee is $${setupFee.usd}, once. `
                 + `Point ${plan.setupEnv} at the right price before closing anyone.`,
        });
      }
    }
  } catch (err) {
    if (handleBillingConfigError(err, res, { plan: plan.id, surface: "close-link price check" })) return out;   // PRICING-3: the plain answer, not a 500
    throw err;
  }

  const closeLinkId = newId("cl");
  const signin = mintSigninKey();
  const params = checkoutSessionParams({
    plan, orgName, contactEmail, closeLinkId, priceId,
    // An org that already exists keeps the Stripe customer it already has, so
    // one organisation has one customer and one billing history. A new-org
    // link has neither yet and Checkout mints them.
    customerId: targetOrg ? (targetOrg.billing_customer_id || null) : null,
    targetOrgId: targetOrg ? targetOrg.id : null,
    setupPriceId: setupFee.priceId,
    // FIX-32: a NEW org's link lands her signed in. An existing org already
    // has its admin and her password, so that link still lands on sign-in.
    successUrl: targetOrg ? publicAppUrl() + "/login?welcome=1" : signinSuccessUrl(signin.key),
    cancelUrl: publicAppUrl() + "/pricing",
  });
  // BILL-1 item 2: what he hands over is Steward's own page, alive fourteen days, and the row keeps the terms it was
  // sent with. Stripe's Checkout (this one closes after 24 hours) is opened again from that page when she presses.
  const pageToken = require("./closePage").newToken(), pageUrl = `${publicAppUrl()}/close/${pageToken}`;
  const setupCents = params.metadata.setupFeeUsd ? Number(plan.setupUsd) * 100 : 0;

  const make = async () => {
  try {
    // FIX-214: one person, one page she can finish. An older link of hers opens a fresh page when she presses it.
    if (!targetOrg && !(await ONE.closeForContact({ query, stripe: billingStripe }, contactEmail, closeLinkId)))
      return res.status(409).json({ error: "just_finished", message: `${contactEmail} just finished signing up with another link, so nothing was made. Their organization appears in a minute.` });
    const session = await billingStripe.checkout.sessions.create(params);
    const save = write => write(
      `INSERT INTO close_links (id, org_name, contact_email, plan, stripe_session_id, checkout_url, created_by, created_by_name, target_org_id, signin_key_hash,
                                hubspot_deal_id, hubspot_deal_name, hubspot_owner_name, hubspot_pipeline_id,
                                page_token, expires_at, price_cents, billing_every, stripe_price_id, setup_cents, setup_price_id, session_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, NOW() + make_interval(days => ?),?,?,?,?,?, NOW())`,
      [closeLinkId, orgName, contactEmail, plan.id, session.id, session.url, actor.id, actor.name, targetOrg ? targetOrg.id : null,
       targetOrg ? null : signin.hash,
       hubspot ? String(hubspot.dealId) : null, hubspot ? hubspot.dealName || null : null,
       hubspot ? hubspot.ownerName || null : null, hubspot ? hubspot.pipelineId || null : null,
       pageToken, require("./closeTerms").LINK_DAYS, planAmountUsd(plan) * 100, planInterval(plan), priceId, setupCents, setupCents ? setupFee.priceId : null]
    );
    // FIX-175: asked again with her row held, so links raised at the same moment are one link.
    const other = !targetOrg ? (await save(run), null) : await withTransaction(async client => {
      const tx = (sql, args) => queryTx(client, sql, args);
      await ORG.hold(tx, targetOrg.id);
      const open = await openLink(tx, targetOrg.id);
      if (!open) await save((sql, args) => runTx(client, sql, args));
      return open;
    });
    if (other) {
      await billingStripe.checkout.sessions.expire(session.id).catch(e => console.error(`[close-link] the unused Checkout ${session.id} was not closed:`, e.message));
      return linkOpen(res, targetOrg, other);
    }
    console.log(`[close-link] ${closeLinkId} created for ${orgName} (${contactEmail}) on ${plan.id} by ${actor.name}`
      + (targetOrg ? ` - EXISTING org ${targetOrg.id}` : ""));
    res.status(201).json({
      id: closeLinkId,
      url: pageUrl,
      checkoutUrl: session.url,
      orgName, contactEmail,
      targetOrgId: targetOrg ? targetOrg.id : null,
      existingOrg: !!targetOrg,
      plan: plan.id,
      planName: plan.name,
      monthlyUsd: plan.monthlyUsd,
      firstChargeAt: computeTrialEnd(Date.now()).toISOString(),
      notice: params.custom_text.submit.message,
    });
  } catch (err) {
    if (handleBillingConfigError(err, res, { plan: plan.id, surface: "close-link" })) return;
    throw err;
  }
  };
  if (targetOrg) await make();
  else if (((await ONE.contactTurn(contactEmail, async () => { await make(); return {}; })) || {}).busy)
    return res.status(409).json({ error: "signup_busy", message: `${contactEmail} is signing up right now, so nothing was made. Try again in a minute.` });
  return out;
}

module.exports = { configure, configured, stripe, mintCloseLink };
