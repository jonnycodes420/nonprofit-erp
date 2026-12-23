// server/onboard/walkNewOrg.js · ORDER-4 item 4. THE STAGING WALK'S ORDER LEG, FOR AN ORG THAT DIDN'T EXIST.
//
// walkOrder.js's routes call these for a run started with { fresh: true }: the pantry's path, on staging,
// in Stripe test mode, with made-up names, every merge.
//
//   start    a deal whose organization has NO Steward org, "Make their Steward org" (makeOrg.make, the same
//            call the button makes), then Send to sign (sendToSign, the same call Jonathan's button makes).
//            The made org is marked internal_test, so it is never counted as a customer or sent billing mail.
//   card     test card 4242 goes in. Stripe's hosted Checkout challenges an automated browser (hCaptcha,
//            ORDER-3), so the walk does what Checkout does with the session it opened: pm_card_visa on the
//            session's customer, a subscription at the session's own price with trial_end at the order's
//            first charge, then the one completion step the webhook calls (startComplete.onCheckoutCompleted),
//            which makes the signer the org's first admin.
//   facts    who the org's admin is (role, two-step, super-admin, the signer's email, ORDER-5: password still to choose),
//            the session's key, and (ORDER-5) the signed copies staging captured for the order
//            so the walk can try the trade at /public/order-signin itself.
//   cleanup  the subscription cancelled, the session expired, the customer deleted, the admin deactivated,
//            the org's orders retired and the org archived, the sales rows retired; then (FIX-84) the org removed,
//            on staging only (server/core/walkMadeOrg.js).
//
// Only through walkOrder.js's door: staging, a Stripe TEST key, a walk account. Nothing here is reachable otherwise.
"use strict";

async function start(ctx, { orgName, tag, startOn, signer, who, bandId = null }) {
  const WD = require("../admin/sales/walkDeal");
  const deal = await WD.make(ctx, { orgId: null, orgName, tag, startOn, signer, who, bandId });
  if (!deal.ok) return { ...deal, step: deal.step || "deal" };
  const made = await require("../admin/sales/makeOrg").make(ctx, deal.dealId, who);
  if (!made.ok) return { ...made, dealId: deal.dealId, step: "make_org" };
  await ctx.run(`UPDATE orgs SET org_kind = 'internal_test' WHERE id = ?`, [made.orgId]);
  const sent = await require("../admin/sales/sendToSign").sendToSign(ctx, deal.dealId, who);
  return { ok: true, deal, madeOrgId: made.orgId, sent };
}

async function card(ctx, row) {
  const { query, billingStripe } = ctx;
  const [link] = await query(`SELECT * FROM start_links WHERE id = ?`, [row.start_link_id]);
  if (!link || !link.stripe_session_id) return { error: "no_session", message: "She hasn't reached the card step: no Checkout Session." };
  if (link.status === "completed") return { ok: true, already: true };
  const cs = await billingStripe.checkout.sessions.retrieve(link.stripe_session_id, { expand: ["line_items"] });
  const price = ((cs.line_items && cs.line_items.data && cs.line_items.data[0]) || {}).price || {};
  const customer = typeof cs.customer === "string" ? cs.customer : cs.customer && cs.customer.id;
  if (!customer || !price.product || !price.recurring) return { error: "session_shape", message: `The session has no customer or recurring price (customer ${customer}, price ${price.id}).` };
  const pm = await billingStripe.paymentMethods.attach("pm_card_visa", { customer });
  const { signinKeyHash, signinKeyAt, ...meta } = cs.metadata || {};   // the subscription carries what Checkout's does: no key
  const sub = await billingStripe.subscriptions.create({
    customer, default_payment_method: pm.id, metadata: meta,
    items: [{ price_data: { currency: price.currency, product: typeof price.product === "string" ? price.product : price.product.id, unit_amount: price.unit_amount,
      recurring: { interval: price.recurring.interval } }, quantity: 1 }],
    trial_end: Math.floor(new Date(link.first_charge_at).getTime() / 1000),
  });
  await require("./startComplete").onCheckoutCompleted({ id: cs.id, object: "checkout.session", mode: "subscription", customer, subscription: sub.id, metadata: cs.metadata || {} });
  return { ok: true, subscriptionId: sub.id, customerId: customer };
}

async function facts(ctx, row) {
  const { query, billingStripe } = ctx;
  const [link] = await query(`SELECT stripe_session_id, order_json, order_number FROM start_links WHERE id = ?`, [row.start_link_id]);
  const signer = String(((link && link.order_json) || {}).signerEmail || "").toLowerCase();
  const users = await query(`SELECT email, role, is_super_admin, mfa_enabled_at, deactivated_at, first_password_due FROM users WHERE org_id = ?`, [row.made_org_id]);
  const out = { admins: users.filter(u => !u.deactivated_at).map(u => ({ isSigner: String(u.email).toLowerCase() === signer, role: u.role, superAdmin: !!u.is_super_admin, twoStep: !!u.mfa_enabled_at,
    passwordDue: !!u.first_password_due })), signin: null, copies: [] };
  // ORDER-5 item 5: the signed copies staging captured for this order (staging never sends; stagingEnv.js keeps them).
  if (link && link.order_number) {
    out.copies = (await query(`SELECT to_addresses, subject, body_excerpt FROM staging_mail_capture WHERE subject = ? ORDER BY captured_at`, [`Your signed Steward order, ${link.order_number}`]).catch(() => []))
      .map(m => ({ to: m.to_addresses, subject: m.subject, excerpt: m.body_excerpt }));
  }
  if (link && link.stripe_session_id) {
    const cs = await billingStripe.checkout.sessions.retrieve(link.stripe_session_id);
    const m = String(cs.success_url || "").match(/\/signed-up\?session_id=\{CHECKOUT_SESSION_ID\}&k=([^&]+)&o=1$/);
    out.signin = { landsSignedIn: !!m, sessionId: cs.id, key: m ? decodeURIComponent(m[1]) : null };
  }
  return out;
}

async function cleanupMade(ctx, row) {
  const { query, run, billingStripe } = ctx;
  const out = { madeOrg: row.made_org_id, subscriptionCanceled: null, customerDeleted: null, sessionExpired: null, archived: false };
  const [o] = await query(`SELECT stripe_subscription_id, stripe_customer_id_test FROM orgs WHERE id = ?`, [row.made_org_id]);
  if (o && o.stripe_subscription_id) { try { await billingStripe.subscriptions.cancel(o.stripe_subscription_id); out.subscriptionCanceled = o.stripe_subscription_id; } catch (e) { out.subscriptionCanceled = e.code === "resource_missing" ? o.stripe_subscription_id : `failed: ${e.message}`; } }
  const [lk] = await query(`SELECT stripe_session_id FROM start_links WHERE id = ?`, [row.start_link_id]);
  if (lk && lk.stripe_session_id) { try { const cs = await billingStripe.checkout.sessions.retrieve(lk.stripe_session_id); if (cs.status === "open") { await billingStripe.checkout.sessions.expire(cs.id); out.sessionExpired = cs.id; } } catch (e) { out.sessionExpired = `failed: ${e.message}`; } }
  if (o && o.stripe_customer_id_test) { try { await billingStripe.customers.del(o.stripe_customer_id_test); out.customerDeleted = o.stripe_customer_id_test; } catch (e) { out.customerDeleted = e.code === "resource_missing" ? o.stripe_customer_id_test : `failed: ${e.message}`; } }
  await run(`UPDATE users SET deactivated_at = COALESCE(deactivated_at, NOW()) WHERE org_id = ?`, [row.made_org_id]);
  await run(`UPDATE start_links SET status = 'revoked' WHERE org_id = ? AND status IN ('open', 'signed')`, [row.made_org_id]);
  await run(`UPDATE orgs SET archived_at = COALESCE(archived_at, NOW()) WHERE id = ?`, [row.made_org_id]);
  out.archived = true;
  if (row.deal_id) await require("../admin/sales/walkDeal").retireMadeOrg(run, row.deal_id);
  // FIX-84 item 12: each walk takes away the org it made, on staging only. 190 runs had left theirs behind, archived.
  out.removed = await require("../core/walkMadeOrg").removeMadeOrg(row);
  return out;
}

module.exports = { start, card, facts, cleanupMade };
