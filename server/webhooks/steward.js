// server/webhooks/steward.js · POST /billing/webhook, Steward's own Stripe account: an order paid, a plan
// charged, changed or ended, and the org a close link makes.
//
// SPLIT-7: moved VERBATIM from routes/webhooks.js. Nothing in it changed.
//
// routes/webhooks.js mounts it: its router sits inside routes/webhooks.js's r0, at the place
// its routes held in the one file, under the same middleware.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/webhooks.js") (scripts/lib/readSource.js).
const express = require("express");
const STRIPE_DATES = require("../billing/stripeDates");   // BILL-1: the period and card, wherever Stripe keeps them
const CLOSE = require("../billing/closeDone");   // BILL-1: the one door to close links, HubSpot and the receipt
const FOOTER = require("../../shared/billing/invoiceFooter");   // PAYCHECK-1: the check line on her invoices
const { CHECK_LINE } = require("../../shared/billing/payByCheck");
const ORG = require("../orgs/billingOrg");
const { newsFor, attaching, kept, OWES, PAID_UP } = require("../billing/subscriptionNews");   // FIX-175
const { withTransaction, queryTx, runTx } = require("../db/query");
const ORG_KIND = require("../orgs/orgKind");   // ADMIN-CLEAN: real subscription amounts
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const routers = {
  r0: express.Router(),
};

function mount(ctx) {
const {
  bcrypt, BILLING_PLAN_VALUES, billingCustomerColumn, billingStripe, closePlan, computeTrialEnd,
  crypto, displayNameCase, ensureOrgLedger, firstChargeSentence, inviteeDisplayName, opsAlert, orgTzName,
  planAmountUsd, planFromSubscription, provisionNewOrgWorkflows, publicAppUrl, query, resend, run,
  Sentry,
} = ctx;
let app = routers.r0;
const newsDeps = { query, stripe: billingStripe, opsAlert };
// FIX-175: the org, only while the subscription on file is still the one the event was compared with.
const HELD = "id=? AND stripe_subscription_id IS NOT DISTINCT FROM ?";

// Idempotency: reserve the Stripe event id BEFORE mutating anything. Returns// Idempotency: reserve the Stripe event id BEFORE mutating anything. Returns
// true if this event was already processed (redelivery/retry) → caller no-ops.
async function billingEventAlreadyProcessed(eventId, type, orgId) {
  if (!eventId) return false;
  const rows = await query(
    "INSERT INTO billing_webhook_events (event_id, type, org_id) VALUES (?,?,?) ON CONFLICT (event_id) DO NOTHING RETURNING event_id",
    [eventId, type || null, orgId || null]
  );
  return rows.length === 0; // no row returned = conflict = already processed
}

// Resolve the org this platform event belongs to: prefer metadata.orgId
// (we stamp it on both the checkout session and the subscription), fall back to
// customer-id lookup for invoice events that carry neither.
async function resolveBillingOrgId(obj) {
  if (obj?.metadata?.orgId) return obj.metadata.orgId;
  if (obj?.customer) {
    // The customer id may live in either mode's column (test vs live).
    const rows = await query(
      "SELECT id FROM orgs WHERE stripe_customer_id=? OR stripe_customer_id_test=?",
      [obj.customer, obj.customer]);
    if (rows.length) return rows[0].id;
  }
  return null;
}

app.post("/billing/webhook", express.raw({ type: "application/json" }), async (req, res) => {
  if (!billingStripe) return res.status(503).json({ error: "Stripe not configured" });
  const sig = req.headers["stripe-signature"];
  let event;
  try {
    event = billingStripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_BILLING_WEBHOOK_SECRET || process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    return res.status(400).json({ error: `Webhook signature failed: ${err.message}` });
  }

  // We only care about a small set of platform-subscription events. Anything
  // else (including any donation event type that somehow lands here) is ignored
  // WITHOUT reserving an idempotency row — belt-and-braces separation from the
  // donation flow.
  const HANDLED = new Set([
    "checkout.session.completed", "invoice.payment_succeeded",
    "invoice.paid",   // PAYCHECK-1: a check marked paid out of band
    "invoice.payment_failed", "customer.subscription.updated",
    "customer.subscription.deleted",
    "checkout.session.expired",   // CLOSE-1: a close link that expired unpaid, for its HubSpot deal
  ]);
  if (!HANDLED.has(event.type)) return res.json({ received: true, ignored: event.type });

  let obj = event.data.object;
  // PAYCHECK-1: a card invoice paid says so with payment_succeeded, as it always has; invoice.paid is only for one
  // paid by check (sent, not charged), which can be marked paid with no payment behind it.
  if (event.type === "invoice.paid" && obj.collection_method !== "send_invoice") return res.json({ received: true, ignored: event.type });
  const orgId = await resolveBillingOrgId(obj);

  // Idempotency gate — redelivered/retried events no-op.
  if (await billingEventAlreadyProcessed(event.id, event.type, orgId)) {
    return res.json({ received: true, duplicate: true });
  }

  try {
    if (event.type === "checkout.session.completed") {
      // BUILD-90 90a — A CLOSE-LINK COMPLETION HAS NO ORG YET. This is the one
      // Checkout that CREATES the customer rather than belonging to one: the
      // org, its first admin and its subscription are all born here, which is
      // why nothing exists until Stripe says the card went in.
      if (obj.metadata?.salesQuoteId) {
        await require("../admin/sales/quotes").cardSaved({ query, run }, obj, () => ({ billingStripe }));   // SALES-3: a quote's card step
      } else if (obj.metadata?.startLinkId) {
        await require("../onboard/startComplete").onCheckoutCompleted(obj);   // ONBOARD-1: an existing org's start link
      } else if (!orgId && obj.metadata?.closeLinkId) {
        await provisionOrgFromCloseLink(obj);
      } else if (orgId) {
        const plan = BILLING_PLAN_VALUES.has(obj.metadata?.plan) ? obj.metadata.plan : "core";
        let periodEnd = null;
        // BUILD-90: a checkout that starts in a TRIAL must leave the org
        // `trialing`, not `active` — otherwise Settings stops showing the date
        // she was promised on the very screen she was promised it.
        let status = "active";
        let trialEnd = null;
        let subMrrCents = null, cancelDay = null;
        // FIX-175: told again after that subscription ended, or while a different one runs, this Checkout starts nothing.
        const door = await attaching(newsDeps, orgId, STRIPE_DATES.idOf(obj.subscription)), sub = door.sub;
        if (sub) {
          try {
            status = ORG.standing(sub);
            cancelDay = STRIPE_DATES.cancelDayOf(sub);
            subMrrCents = ORG_KIND.monthlyCentsFromSubscription(sub);
            periodEnd = STRIPE_DATES.periodEndOf(sub);
            if (sub.status === "trialing") {
              status = "trialing";
              trialEnd = sub.trial_end ? new Date(sub.trial_end * 1000).toISOString() : null;
            }
          } catch {}
        }
        if (door.attach) kept(await run(
          `UPDATE orgs SET plan=?, subscription_status=?, stripe_subscription_id=?, current_period_end=?,
                  trial_ends_at=COALESCE(?, trial_ends_at),
                  ${status === "past_due" ? OWES : PAID_UP}, billing_cancel_at=? WHERE ${HELD}`,
          [plan, status, STRIPE_DATES.idOf(obj.subscription), periodEnd, trialEnd, cancelDay, orgId, door.held]
        ), orgId);
        if (subMrrCents != null && door.attach) await recordBillingMrr(orgId, subMrrCents);
        // BILL-1: a close link for an org that already exists carries its orgId, so it lands here, and its row used to
        // stay "Waiting" after she signed. The row and the card are brought up to date; no email is added.
        if (obj.metadata?.closeLinkId && (door.attach || door.why === "over")) {
          await CLOSE.markSigned({ run, billingCustomerColumn }, obj, orgId);
          if (obj.subscription && door.attach) await refreshBillingCard(orgId, STRIPE_DATES.idOf(obj.subscription));
        }
      }
      // PRICING-1 · THE SETUP FEE, ONCE. Checkout charged it on the first
      // invoice; Steward records that it was paid so Billing can say so. The
      // event id is reserved above, and the WHERE makes a second completion
      // for the same org a no-op either way.
      const setupUsd = Number(obj.metadata?.setupFeeUsd);
      if (setupUsd > 0 && obj.payment_status === "paid") {
        const payer = orgId || ((await query("SELECT id FROM orgs WHERE close_link_id=?", [obj.metadata?.closeLinkId || ""]))[0] || {}).id;
        if (payer) await run(`UPDATE orgs SET setup_fee_cents=?, setup_fee_paid_at=NOW() WHERE id=? AND setup_fee_paid_at IS NULL`,
          [Math.round(setupUsd * 100), payer]);
      }
      // CLOSE-1 item 4: a close link a HubSpot deal asked for tells its deal it
      // was won. Stripe's word, after the org exists; never Steward's guess.
      if (obj.metadata?.closeLinkId) await CLOSE.onCheckoutCompleted(obj);
    } else if (event.type === "checkout.session.expired") {
      // CLOSE-1: an unpaid close link expired. Marked on the row; a HubSpot
      // deal gets a note and stays where it is.
      if (obj.metadata?.closeLinkId) await CLOSE.onCheckoutExpired(obj);
    } else if (event.type === "invoice.payment_succeeded" || event.type === "invoice.paid") {
      if (event.type === "invoice.paid" && !obj.amount_paid) obj.amount_paid = obj.amount_due;   // paid out of band
      // FIX-32: the $0 invoice Stripe issues when a trial STARTS is not a
      // payment. Reading it as one flipped a brand-new org from trialing to
      // active a quarter of a second after it was born.
      //
      // PRICING-1: the first invoice is never the first monthly charge. With a
      // setup fee it is NOT $0 (it carries the fee), and reading it as the
      // first charge flipped a new org out of its thirty days at signing.
      // checkout.session.completed already set the status from the
      // subscription itself, so a subscription_create invoice is recorded as
      // a payment and changes nothing else.
      if (orgId && obj.billing_reason === "subscription_create") {
        if (Number(obj.amount_paid) > 0) await recordPlatformPayment(orgId, obj);
      } else if (orgId) {
        // FIX-175: a payment that was made is always recorded. It makes the org active only when it is for the
        // subscription she has now, and that one is running.
        const news = await newsFor(newsDeps, orgId, event);
        if (news.untold) await markSubscriptionEnded(orgId, news.held);
        const status = news.live ? news.live.status : "active";
        const periodEnd = news.live ? STRIPE_DATES.periodEndOf(news.live) : STRIPE_DATES.invoicePeriod(obj).end;
        if (news.about === "hers" && ["active", "trialing"].includes(status)) await run(
          `UPDATE orgs SET subscription_status=?, current_period_end=COALESCE(?, current_period_end), grace_until=NULL,
                  billing_failed_cents=NULL, billing_failed_at=NULL, billing_next_attempt_at=NULL WHERE ${HELD}`,
          [status, periodEnd, orgId, news.held]
        );
        await recordPlatformPayment(orgId, obj);
        if (news.about !== "another" || !STRIPE_DATES.invoiceSubscription(obj)) await CLOSE.sendReceipt({ query, run, resend, publicAppUrl }, orgId, obj.id);   // BILL-1: off until Jonathan turns it on
      }
    } else if (event.type === "invoice.payment_failed") {
      const news = orgId ? await newsFor(newsDeps, orgId, event) : null;
      if (news && news.untold) await markSubscriptionEnded(orgId, news.held);
      if (news && news.about === "hers" && !(news.live && ["active", "trialing"].includes(news.live.status))) {
        // BILL-1: what is owed and when Stripe tries again, so Billing can say what happens next.
        await run(
          `UPDATE orgs SET subscription_status='past_due', grace_until=NOW() + INTERVAL '7 days',
                  billing_failed_cents=?, billing_failed_at=COALESCE(billing_failed_at, ?, NOW()), billing_next_attempt_at=? WHERE ${HELD}`,
          [Number.isInteger(obj.amount_remaining) ? obj.amount_remaining : obj.amount_due ?? null, STRIPE_DATES.iso(event.created), STRIPE_DATES.iso(obj.next_payment_attempt), orgId, news.held]
        );
      }
    } else if (event.type === "customer.subscription.updated") {
      // Sync plan (metadata) + status on plan changes / cancel-at-period-end.
      // Stripe statuses we care about: active/trialing (→ active), past_due,
      // canceled/unpaid (→ downgrade + re-lock, mirrors .deleted).
      const news = orgId ? await newsFor(newsDeps, orgId, event) : null;
      if (news && news.untold) await markSubscriptionEnded(orgId, news.held);
      // FIX-214: news of one Steward isn't holding. When another runs beside it, Jonathan is told; nothing is changed.
      if (news && news.about === "another" && ORG.charging([obj]).length && !ORG.OVER.includes(obj.status)) require("../billing/secondPlan").check(newsDeps, orgId);
      if (news && news.about === "hers") {
        if (news.live) obj = news.live;   // FIX-175: news is read as Stripe has it now
        const s = obj.status;
        const periodEnd = STRIPE_DATES.periodEndOf(obj);
        await run(`UPDATE orgs SET billing_cancel_at=? WHERE ${HELD}`, [STRIPE_DATES.cancelDayOf(obj), orgId, news.held]);   // BILL-1
        if (s === "active" || s === "trialing") {
          // Derive from the live price so a Customer-Portal plan switch
          // (Core ↔ Team) flips the tier even though metadata.plan is stale.
          const plan = planFromSubscription(obj);
          // BUILD-90: Stripe's `trialing` stays OUR `trialing`. It used to be
          // flattened to `active`, which meant a card update during the trial
          // silently erased the trial from Settings. The trial END is re-read
          // from the same event: Stripe holds the date the contract names, and
          // NOTHING inside Steward writes it — not an import, not a second
          // import, not a rescheduled onboarding meeting.
          const trialing = s === "trialing";
          const status = trialing ? "trialing" : "active";
          const trialEnd = trialing && obj.trial_end ? new Date(obj.trial_end * 1000).toISOString() : null;
          if (obj.id) await refreshBillingCard(orgId, obj.id).catch(() => {});
          await recordBillingMrr(orgId, ORG_KIND.monthlyCentsFromSubscription(obj));
          if (plan) {
            await run(`UPDATE orgs SET plan=?, subscription_status=?, current_period_end=COALESCE(?, current_period_end), trial_ends_at=COALESCE(?, trial_ends_at), grace_until=NULL WHERE ${HELD}`, [plan, status, periodEnd, trialEnd, orgId, news.held]);
          } else {
            await run(`UPDATE orgs SET subscription_status=?, current_period_end=COALESCE(?, current_period_end), trial_ends_at=COALESCE(?, trial_ends_at), grace_until=NULL WHERE ${HELD}`, [status, periodEnd, trialEnd, orgId, news.held]);
          }
        } else if (s === "past_due") {
          await run(`UPDATE orgs SET subscription_status='past_due', grace_until=NOW() + INTERVAL '7 days' WHERE ${HELD}`, [orgId, news.held]);
        } else if (s === "canceled" || s === "unpaid") {
          await markSubscriptionEnded(orgId, news.held);
        }
      }
    } else if (event.type === "customer.subscription.deleted") {
      const news = orgId ? await newsFor(newsDeps, orgId, event) : null;
      if (news && news.about === "hers") await markSubscriptionEnded(orgId, news.held);
    }
    // PAYCHECK-1: a customer Checkout made, or one from before this build, carries the check line from here on.
    if (["checkout.session.completed", "invoice.payment_succeeded"].includes(event.type)) await FOOTER.ensure(billingStripe, obj.customer);
  } catch (err) {
    // FIX-175: not saved, so not "received": Stripe tells it again for up to three days.
    console.error("Billing webhook error:", err);
    await CLOSE.letGo(run, event.id);
    return res.status(500).json({ error: "not_saved" });
  }

  res.json({ received: true });
});

// BUILD-90 90b — THE CARD, AS SHE WOULD RECOGNISE IT.
// A warning seven days before a charge has to name the card it will hit, or it
// is asking her to go and look. Stored on the org and refreshed whenever the
// subscription changes, so /billing/status stays one query rather than a Stripe
// round trip on every page load.
function cardFromStripeObjects(sub, customer) {
  const pm = (sub && typeof sub.default_payment_method === "object" && sub.default_payment_method)
    || (customer && customer.invoice_settings && typeof customer.invoice_settings.default_payment_method === "object"
        && customer.invoice_settings.default_payment_method)
    || null;
  if (!pm || !pm.card) return null;
  return { brand: pm.card.brand || null, last4: pm.card.last4 || null };
}

async function refreshBillingCard(orgId, subscriptionId) {
  if (!billingStripe || !subscriptionId) return null;
  try {
    const sub = await billingStripe.subscriptions.retrieve(subscriptionId, {
      expand: ["default_payment_method", "customer.invoice_settings.default_payment_method"],
    });
    const card = cardFromStripeObjects(sub, typeof sub.customer === "object" ? sub.customer : null);
    if (!card) return null;
    await run("UPDATE orgs SET billing_card_brand=?, billing_card_last4=? WHERE id=?", [card.brand, card.last4, orgId]);
    return card;
  } catch (e) {
    console.error("[billing] card refresh failed for", orgId, e.message);
    return null;
  }
}

// ── BUILD-90 90a · THE CLOSE LINK ──────────────────────────────────────────
// Public signup is closed. This is the ONE door that creates an organisation,
// and only a super-admin may open it: Jonathan takes org name, contact email
// and plan, and hands the executive director a Stripe Checkout URL on his
// laptop or her phone. NOTHING is charged. The card is saved, a thirty-day
// trial starts the instant she completes Checkout, and the Checkout page
// itself states the first charge date and the promise that makes signing safe.
//
// Nothing exists in Steward until Stripe says the card went in — an unopened
// link leaves no org, no user and no subscription behind. The org, the first
// admin and the subscription are all created by the webhook (below).

// The email that reaches her the moment the org exists. It is a SET-PASSWORD
// link (the account is created with an unguessable random password she is
// never told), reusing the password_reset_tokens family with a seven-day life
// rather than the one-hour reset window — she may be signing on a Tuesday and
// sitting down with the product on Friday.
async function sendCloseWelcomeEmail({ userId, email, orgName, plan, trialEndsAt, tz }) {
  const token = crypto.randomBytes(32).toString("hex");
  await run(
    `INSERT INTO password_reset_tokens (id, user_id, token, expires_at) VALUES (?, ?, ?, NOW() + INTERVAL '7 days')`,
    [newId("prt"), userId, require("../auth/auth").resetTokenHash(token)]
  );
  const link = `${publicAppUrl()}/reset-password?token=${token}`;
  // GTM-1a — a yearly plan charges the YEARLY figure, and this is the
  // sentence that names it. `planAmountUsd` is the one place that knows.
  const charge = firstChargeSentence({ monthlyUsd: planAmountUsd(plan), firstChargeAt: trialEndsAt, tz });
  const from = process.env.FOUNDER_EMAIL || process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev";
  if (!process.env.RESEND_API_KEY) {
    // FIX-32: loud. The success page signs her in, but this email is the
    // backup way in, and a silent skip leaves nobody knowing it never went.
    console.error(`[close-link] MAIL IS NOT CONFIGURED (RESEND_API_KEY unset): the set-your-password email to ${email} was NOT sent.`);
    return { sent: false, link };
  }
  try {
    const { error } = await resend.emails.send({
      from, to: email, replyTo: from,
      subject: `${displayNameCase(orgName)} is set up on Steward`,
      html: `<!DOCTYPE html><html><head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#f0ede6;font-family:'Jost',Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f0ede6;padding:40px 16px;">
    <tr><td align="center"><table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
      <tr><td style="padding-bottom:24px;text-align:center;">
        <span style="font-family:'Besley',Georgia,serif;font-size:24px;font-weight:700;color:#0f1a12;letter-spacing:-0.02em;">Steward</span>
      </td></tr>
      <tr><td style="background:#ffffff;border-radius:16px;padding:40px 40px 36px;box-shadow:0 2px 20px rgba(15,26,18,0.08);">
        <h1 style="font-family:'Besley',Georgia,serif;margin:0 0 12px;font-size:26px;font-weight:700;color:#0f1a12;letter-spacing:-0.02em;line-height:1.2;">${displayNameCase(orgName)} is set up</h1>
        <p style="margin:0 0 24px;font-size:15px;color:#5A554F;line-height:1.6;">Set your password and you're in. This link works for seven days.</p>
        <table cellpadding="0" cellspacing="0" style="margin-bottom:28px;"><tr><td style="border-radius:10px;background:#c9a84c;">
          <a href="${link}" style="display:inline-block;padding:13px 28px;font-size:15px;font-weight:700;color:#0f1a12;text-decoration:none;letter-spacing:-0.01em;">Set your password &rarr;</a>
        </td></tr></table>
        <p style="margin:0 0 8px;font-size:14px;color:#0f1a12;line-height:1.6;"><strong>${charge}</strong> Cancel any time before then and you pay nothing. After that it is month to month, and you can cancel any time from Settings.</p>
        <p style="margin:0 0 8px;font-size:14px;color:#0f1a12;line-height:1.6;">${CHECK_LINE}</p>
        <p style="margin:0;font-size:12px;color:#8a857f;">Or copy this link: <span style="color:#0f1a12;word-break:break-all;">${link}</span></p>
      </td></tr>
      <tr><td style="padding-top:20px;text-align:center;font-size:12px;color:#8a857f;">Steward &middot; stewardapp.dev</td></tr>
    </table></td></tr>
  </table>
</body></html>`,
    });
    if (error) throw new Error(error.message);
    return { sent: true, link };
  } catch (e) {
    console.error("[close-link] welcome email failed:", e.message);
    return { sent: false, link };
  }
}

// The same moment, for an org that ALREADY HAS ACCOUNTS. Deliberately NOT the
// welcome email: there is no password to set, no seven-day link, and telling a
// customer who has been using Steward for months to "set your password and
// you're in" reads as though nobody knew who they were. This says the one thing
// that actually changed - what they are on, and when the first charge lands.
async function sendExistingOrgCloseEmail({ email, orgName, plan, trialEndsAt, tz }) {
  // GTM-1a — a yearly plan charges the YEARLY figure, and this is the
  // sentence that names it. `planAmountUsd` is the one place that knows.
  const charge = firstChargeSentence({ monthlyUsd: planAmountUsd(plan), firstChargeAt: trialEndsAt, tz });
  const from = process.env.FOUNDER_EMAIL || process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev";
  const settings = `${publicAppUrl()}/app/settings`;
  if (!process.env.RESEND_API_KEY) {
    console.warn("[close-link] RESEND_API_KEY not set - confirmation not sent to", email);
    return { sent: false };
  }
  try {
    const { error } = await resend.emails.send({
      from, to: email, replyTo: from,
      subject: `${displayNameCase(orgName)} is on Steward ${plan.tierName || plan.name}`,
      html: `<!DOCTYPE html><html><head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#f0ede6;font-family:'Jost',Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f0ede6;padding:40px 16px;">
    <tr><td align="center"><table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
      <tr><td style="padding-bottom:24px;text-align:center;">
        <span style="font-family:'Besley',Georgia,serif;font-size:24px;font-weight:700;color:#0f1a12;letter-spacing:-0.02em;">Steward</span>
      </td></tr>
      <tr><td style="background:#ffffff;border-radius:16px;padding:40px 40px 36px;box-shadow:0 2px 20px rgba(15,26,18,0.08);">
        <h1 style="font-family:'Besley',Georgia,serif;margin:0 0 12px;font-size:26px;font-weight:700;color:#0f1a12;letter-spacing:-0.02em;line-height:1.2;">${displayNameCase(orgName)} is on ${plan.tierName || plan.name}</h1>\n        ${plan.band ? `<p style="margin:0 0 12px;font-size:14px;color:#5A554F;">${plan.band}</p>` : ""}
        <p style="margin:0 0 24px;font-size:15px;color:#5A554F;line-height:1.6;">Your card is on file. Nothing has been charged, and you sign in exactly as you always have.</p>
        <p style="margin:0 0 8px;font-size:14px;color:#0f1a12;line-height:1.6;"><strong>${charge}</strong> Cancel any time before then and you pay nothing. After that it is month to month, and you can cancel any time from Settings.</p>
        <p style="margin:0 0 8px;font-size:14px;color:#0f1a12;line-height:1.6;">${CHECK_LINE}</p>
        <p style="margin:0;font-size:12px;color:#8a857f;">Billing lives in <span style="color:#0f1a12;word-break:break-all;">${settings}</span></p>
      </td></tr>
      <tr><td style="padding-top:20px;text-align:center;font-size:12px;color:#8a857f;">Steward &middot; stewardapp.dev</td></tr>
    </table></td></tr>
  </table>
</body></html>`,
    });
    if (error) throw new Error(error.message);
    return { sent: true };
  } catch (e) {
    console.error("[close-link] confirmation email failed:", e.message);
    return { sent: false };
  }
}

// FIX-32: A SUBSCRIPTION THAT ENDS. Cancelling inside the thirty free days
// costs nothing and takes nothing away: the org keeps everything until the
// trial's own end date, which is the date it was promised, and the plan it
// chose stays its plan so "Keep Steward" can put it back on the same one.
// Only a subscription that ends AFTER the first charge gets the three days'
// grace. The plan is never rewritten: there is one plan, everything included.
// ADMIN-CLEAN: WHAT THE ORG REALLY PAYS. The console's MRR is this amount,
// read from the subscription Stripe sent, never a plan's list price.
async function recordBillingMrr(orgId, cents) {
  if (!orgId || !Number.isInteger(cents)) return;
  await run("UPDATE orgs SET billing_mrr_cents=?, billing_mrr_at=NOW() WHERE id=?", [cents, orgId]);
}
// One row per paid Steward invoice. A $0 invoice is not a payment.
async function recordPlatformPayment(orgId, inv) {
  // Stripe's amount_paid is already integer cents: stored as it came.
  const paid = parseInt(inv?.amount_paid, 10);
  if (!orgId || !inv?.id || !(paid > 0)) return;
  const period = STRIPE_DATES.invoicePeriod(inv), at = STRIPE_DATES.iso;
  await run(
    `INSERT INTO platform_payments (id, org_id, stripe_invoice_id, amount_paid_cents, monthly_cents,
                                    period_start, period_end, paid_at, created_by, created_by_name)
     VALUES (?,?,?,?,?,?,?,COALESCE(?, NOW()),?,?) ON CONFLICT (stripe_invoice_id) DO NOTHING`,
    [newId("pp"), orgId, inv.id, paid, ORG_KIND.monthlyCentsFromInvoice(inv),
     period.start, period.end, at(inv.status_transitions?.paid_at || inv.created),
     "system:billing-webhook", "Stripe billing"]);
}

async function markSubscriptionEnded(orgId, held) {
  const [org] = await query("SELECT trial_ends_at FROM orgs WHERE id=?", [orgId]);
  const trialEnd = org && org.trial_ends_at ? new Date(org.trial_ends_at) : null;
  if (trialEnd && trialEnd.getTime() > Date.now()) {
    await run(`UPDATE orgs SET subscription_status='canceled', grace_until=? WHERE ${HELD}`,
      [trialEnd.toISOString(), orgId, held]);
    return;
  }
  await run(`UPDATE orgs SET subscription_status='canceled', grace_until=NOW() + INTERVAL '3 days' WHERE ${HELD}`, [orgId, held]);
}

// Turn a COMPLETED Checkout session into an organisation. Called only from the
// billing webhook. Idempotent: a redelivered event, or a refreshed success
// page, finds `close_links.org_id` already set and returns the same org rather
// than minting a second one.
async function provisionOrgFromCloseLink(session) {
  const closeLinkId = session?.metadata?.closeLinkId;
  if (!closeLinkId) return null;
  const rows = await query("SELECT * FROM close_links WHERE id=?", [closeLinkId]);
  if (!rows.length) {
    console.error(`[close-link] CRITICAL: session ${session.id} names close link ${closeLinkId}, which does not exist`);
    return null;
  }
  const link = rows[0];
  if (link.org_id) {
    console.log(`[close-link] ${closeLinkId} already provisioned org ${link.org_id} — no-op`);
    return link.org_id;
  }
  // BILL-1: the emails name the price this link was sent with, not today's list price.
  const listed = closePlan(link.plan) || closePlan("core");
  const plan = link.price_cents != null && listed ? { ...listed, amountUsd: link.price_cents / 100 } : listed;
  const email = String(link.contact_email).trim().toLowerCase();

  // A link minted against an org that ALREADY EXISTS attaches a subscription
  // and creates nothing. The clash check below is skipped for it on purpose:
  // the contact email is that org's own admin, so of course it has an account,
  // and that is the whole reason this path exists.
  let attachToOrgId = link.target_org_id || null, late = false;

  // A pre-existing account with this address means a NEW-org close link is
  // pointed at somebody who already has one. Do NOT half-provision and do NOT
  // move a user between organisations: leave the link OPEN and say so loudly,
  // so it is resolved by a human rather than by a guess.
  if (!attachToOrgId) {
    // FIX-214: her account was made after the page was opened. What she bought is that organization's, so it lands there by
    // the same path as a link written for one, and the page's key never signs anybody in to it.
    const hers = await ORG.orgByContact(query, email);
    if (hers) { attachToOrgId = hers.id; late = true; await CLOSE.letNobodyIn(run, closeLinkId); }
    const clash = hers ? [] : await query("SELECT id, org_id FROM users WHERE lower(email) = lower(btrim(?))", [email]);
    if (clash.length) {
      console.error(`[close-link] CRITICAL: ${closeLinkId} completed but ${email} already belongs to org ${clash[0].org_id}. ` +
        `No org created. Cancel the Stripe subscription or repoint the link by hand.`);
      if (process.env.SENTRY_DSN) Sentry.captureMessage(`close-link ${closeLinkId}: contact email already has an account`, "error");
      const gone = await ORG.removedContact(query, email);
      opsAlert(`close_link_nobody:${closeLinkId}`, `A Steward subscription that belongs to nobody${gone ? ` (${gone.name})` : ""}`, `Somebody finished a close link whose email address belongs to a removed user${gone ? ` of ${gone.name}` : ""}. Stripe is running subscription ${STRIPE_DATES.idOf(session.subscription)} and no organization in Steward has it. Nothing was changed. Cancel it in Stripe, or restore the user and raise the link again.`)
        .catch(e => console.error("[close-link] the alert wasn't sent:", e.message));
      return null;
    }
  }

  // The subscription carries the dates. We READ the trial end off Stripe rather
  // than recomputing it, so Stripe and Steward cannot disagree about the one
  // date the contract names; trialEnd.js defines the same arithmetic and
  // tests/trial-end.test.js pins it.
  // FIX-175: one that ended before this was saved starts nothing, and never takes the place of one that runs.
  const door = await attaching(newsDeps, attachToOrgId, STRIPE_DATES.idOf(session.subscription)), sub = door.sub;
  if (!door.attach) {
    // Another plan runs there, and attaching() has told Jonathan by name. The link's row says whose this one is, so Next
    // charges lists it under that organization and Cancel there stops it too.
    if (late && door.why === "other") await CLOSE.markStray(run, session, attachToOrgId);
    return null;
  }
  const signedAt = sub?.trial_start ? new Date(sub.trial_start * 1000) : new Date();
  const trialEndsAt = sub?.trial_end ? new Date(sub.trial_end * 1000) : computeTrialEnd(signedAt);

  const customerId = typeof session.customer === "string" ? session.customer : session.customer?.id || null;
  const subId = sub?.id || (typeof session.subscription === "string" ? session.subscription : null);

  // ── THE ORG ALREADY EXISTS: ATTACH, DO NOT CREATE ────────────────────────
  // No org row, no user row, no workflow provisioning, no ledger - all of that
  // is already theirs and re-running it would either fail on a constraint or
  // quietly duplicate somebody's setup. The only thing a close changes about
  // an existing organisation is what it is paying and when it starts.
  if (attachToOrgId) {
    const existing = await query("SELECT id, name FROM orgs WHERE id=?", [attachToOrgId]);
    if (!existing.length) {
      console.error(`[close-link] CRITICAL: ${closeLinkId} targets org ${attachToOrgId}, which no longer exists. ` +
        `Nothing was changed. Cancel the Stripe subscription by hand.`);
      if (process.env.SENTRY_DSN) Sentry.captureMessage(`close-link ${closeLinkId}: target org vanished`, "error");
      return null;
    }
    const standing = sub ? ORG.standing(sub) : "trialing";
    kept(await run(
      `UPDATE orgs SET plan=?, subscription_status=?, signed_at=?, trial_ends_at=?, ${standing === "past_due" ? OWES : PAID_UP}, billing_cancel_at=?,
                       stripe_subscription_id=?, close_link_id=?, ${billingCustomerColumn()}=?
        WHERE ${HELD}`,
      [plan.id, standing, signedAt.toISOString(), trialEndsAt.toISOString(), STRIPE_DATES.cancelDayOf(sub), subId, closeLinkId, customerId, attachToOrgId, door.held]
    ), attachToOrgId);
    await run(
      `UPDATE close_links SET status='completed', org_id=?, target_org_id=COALESCE(target_org_id, ?), stripe_customer_id=?, stripe_subscription_id=?, completed_at=NOW() WHERE id=?`,
      [attachToOrgId, attachToOrgId, customerId, subId, closeLinkId]
    );
    await refreshBillingCard(attachToOrgId, subId).catch(() => {});
    if (late) require("../billing/secondPlan").check(newsDeps, attachToOrgId);   // one running that Steward wasn't holding

    const tzExisting = await orgTzName(attachToOrgId);
    const mailExisting = await sendExistingOrgCloseEmail({
      email, orgName: existing[0].name, plan, trialEndsAt, tz: tzExisting,
    });
    console.log(`[close-link] ${closeLinkId} -> EXISTING org ${attachToOrgId} on ${plan.id}, trial ends ` +
      `${trialEndsAt.toISOString()} (confirmation ${mailExisting.sent ? "sent" : "NOT sent"})`);
    return attachToOrgId;
  }

  const orgId = newId("org");
  const userId = newId("user");
  const orgSlug = String(link.org_name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "-" + orgId.slice(4, 10);

  // The first admin. The password is random and never disclosed — she sets her
  // own through the link in the welcome email.
  const hash = bcrypt.hashSync(crypto.randomBytes(24).toString("hex"), 12);
  // FIX-175: the org, its admin and the link's row are saved together or not at all. Stripe tells an event that failed
  // again, and half an org would have become a second one, or an account nobody could finish.
  const already = await withTransaction(async client => {
    const run = (sql, args) => runTx(client, sql, args);
    const made = await CLOSE.orgMadeBy((sql, args) => queryTx(client, sql, args), closeLinkId);
    if (made) return made;
    await run(
      `INSERT INTO orgs (id, name, onboarding_complete, org_slug, plan, subscription_status,
                         signed_at, trial_ends_at, stripe_subscription_id, close_link_id, ${billingCustomerColumn()}, emails_enabled, staff_mail_enabled)
       VALUES (?,?,0,?,?,'trialing',?,?,?,?,?,false,false)`,
      [orgId, link.org_name, orgSlug, plan.id, signedAt.toISOString(), trialEndsAt.toISOString(), subId, closeLinkId, customerId]
    );
    await run(
      "INSERT INTO users (id, org_id, email, password_hash, name, role) VALUES (?,?,?,?,?,?)",
      [userId, orgId, email, hash, inviteeDisplayName(email), "admin"]
    );
    await require("../connections/alertReach").newOrgAlertDefaults(run, userId);   // HONEST-3 item 2
    await run(
      `UPDATE close_links SET status='completed', org_id=?, stripe_customer_id=?, stripe_subscription_id=?, completed_at=NOW() WHERE id=?`,
      [orgId, customerId, subId, closeLinkId]
    );
    return null;
  });
  if (already) return already;
  await ensureOrgLedger(orgId).catch(e => console.error("[close-link] ledger provisioning:", e.message));
  await provisionNewOrgWorkflows(orgId).catch(e => console.error("[close-link] provision workflows:", e.message));

  // GTM-1a 5 — the acceptance was recorded at signup, before this org
  // existed. Now it does, so the row learns which organisation it belongs to.
  // A close link Jonathan minted in the room has no acceptance row and this
  // updates nothing, which is correct: the signature there is on paper.
  await run(`UPDATE terms_acceptances SET org_id=? WHERE close_link_id=? AND org_id IS NULL`,
    [orgId, closeLinkId]).catch(e => console.error("[close-link] terms acceptance link:", e.message));
  // The card she just put in, so the seven-day reminder can name it.
  await refreshBillingCard(orgId, subId).catch(() => {});

  const tz = await orgTzName(orgId);
  const mail = await sendCloseWelcomeEmail({ userId, email, orgName: link.org_name, plan, trialEndsAt, tz });
  console.log(`[close-link] ${closeLinkId} → org ${orgId}, admin ${email}, trial ends ${trialEndsAt.toISOString()} (welcome email ${mail.sent ? "sent" : "NOT sent"})`);
  return orgId;
}
}

module.exports = {
  routers, mount,
};
