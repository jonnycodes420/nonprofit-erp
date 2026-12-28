// server/webhooks/stripe/checkout.js · a Checkout that finished or expired, and a first payment that was declined.
//
// SPLIT-7: moved VERBATIM from routes/webhooks.js. Nothing in it changed.
//
// It registers no route: routes/webhooks.js mounts it for what it hands back.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/webhooks.js") (scripts/lib/readSource.js).
const TL = require("../../donors/timelineLine");   // WIRE-1 rule 2: every act lands on the timeline
const DG = require("../../give/declinedGift");   // MONEY-3 item 1: a declined card
const OP = require("../../core/onlinePerson");   // FIX-93: the live person this money belongs to
const { newId } = require("../../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

function mount(ctx) {
const {
  attachOnlineMembership, logRecoveryEvent, logRecurringChange, query, recoveryEventAlreadyProcessed,
  run, SYS_STRIPE,
} = ctx;
const stripe = require("./reads").quickReads(ctx.stripe);   // FIX-157: ten seconds for an answer
// checkout.session.expired, a declined first payment (and the later success that
// closes it), checkout.session.completed.
async function checkoutEvents(event, res) {

    // PARITY-4 Part 2 · A CHECKOUT THAT EXPIRED UNPAID. The row was written
    // when the session was made; this marks it. A session Steward made before
    // rows existed is written now, from the metadata the form put on it. Only
    // a gift: an auction payment, a ticket or a membership is not one.
    if (event.type === "checkout.session.expired") {
      const session = event.data.object;
      const md = session.metadata || {};
      const email = String(md.donor_email || session.customer_email || session.customer_details?.email || "").trim();
      const orgRow = event.account ? await query("SELECT id FROM orgs WHERE stripe_account_id=?", [event.account]) : [];
      const orgId = orgRow.length ? orgRow[0].id : null;
      if (orgId && session.id && md.org_id === orgId) {
        const marked = await run("UPDATE gift_starts SET expired_at=COALESCE(expired_at, NOW()) WHERE checkout_session_id=? AND org_id=?", [session.id, orgId]);
        const isGift = !md.event_level_id && !md.membership_level_id && !md.auction_item_id && !md.auction_bid_id;
        if (!marked.changes && isGift && email) {
          const [first, ...rest] = String(md.donor_name || "").trim().split(/\s+/);
          await run(`INSERT INTO gift_starts (id, org_id, checkout_session_id, giving_page_id, form_name, amount, frequency, email, first_name, last_name,
                                              started_at, expired_at, created_by, created_by_name)
                     VALUES (?,?,?,?,?,?,?,?,?,?,to_timestamp(?),NOW(),?,?)`,
            [newId("gs"), orgId, session.id, md.giving_page_id || null, null,
             session.amount_total != null ? session.amount_total / 100 : null, md.frequency || null, email,
             first || null, rest.join(" ") || null, session.created || Math.floor(Date.now() / 1000), SYS_STRIPE.id, SYS_STRIPE.name]);
        }
      }
    }
    if (event.type === "payment_intent.payment_failed" || DG.closesDecline(event)) await DG.onEvent(event, { stripe });   // MONEY-3 item 1: a declined card leaves a record; a later success closes it. Sends nothing.
    if (event.type === "checkout.session.completed") {
      const session = event.data.object;
      if (session.mode === "subscription") {
        const email = session.customer_email || session.customer_details?.email;
        const accountId = event.account;
        if (email && accountId) {
          const orgRow = await query("SELECT id FROM orgs WHERE stripe_account_id=$1", [accountId]);
          if (orgRow.length) {
            const orgId = orgRow[0].id;
            const donorName = session.metadata?.donor_name || email;
            // BUILD-75 — the SAME per-(org,email) advisory lock the
            // payment_intent.succeeded handler uses (BUILD-27 scenario 2).
            // Stripe delivers checkout.session.completed and the PI event
            // CONCURRENTLY for a new subscription's first charge; this
            // resolve-or-create was the one bare check-then-insert left on
            // the pair, so the race minted TWO donor rows for one brand-new
            // donor (caught as a ~1-in-3 flake of webhook-ordering's "Q2
            // simultaneous" case — a flaky race test is a race, not a flake).
            // FIX-93: that lock, and who this is, are server/core/onlinePerson.js. A plan Steward already holds keeps its own
            // person, so this event told again after somebody went to the Trash makes nobody new; and one that has ended and
            // whose person isn't on file any more has nothing left to do.
            const held = await OP.planOf(orgId, session.subscription);
            if (held && await OP.over(orgId, held)) return res.json({ received: true });
            const donorId = await (async () => {
              // BUILD-77 Part 6 — a reconnect stitches to the EXISTING donor
              // by the signed id, then by email, then by name. It must NEVER
              // create a second record (the 26-months-of-history-stays-attached
              // guarantee); the negative — a reconnect matching nothing —
              // falls through to the normal resolve and creates a donor.
              const reconnectId = session.metadata?.reconnect_donor_id;
              if (reconnectId) {
                const rr = await query("SELECT id FROM donors WHERE id=$1 AND org_id=$2 AND deleted_at IS NULL AND erased_at IS NULL", [reconnectId, orgId]);
                if (rr.length) return rr[0].id;
              }
              if (held) return (await OP.planPerson(orgId, held, { email, name: donorName, who: SYS_STRIPE })).id;
              return (await OP.personFor(orgId, { email, name: donorName, who: SYS_STRIPE })).id;
            })();
            const frequency = session.metadata?.frequency || "monthly";
            await run(
              `UPDATE donors SET stripe_subscription_id=$1, stripe_subscription_status='active', stripe_customer_id=$2,
               stage = CASE WHEN stage IN ('prospect','cultivate','lapsed') THEN 'steward' ELSE stage END
               WHERE id=$3`,
              [session.subscription, session.customer || null, donorId]
            );
            // BUILD-77 Part 6 — the donor is now LINKED: clear the imported
            // (unlinked) sustainer state, and if this completed a reconnect,
            // stamp the ledger (real event → the migration recovery number).
            const recurAmt77 = session.amount_total != null ? session.amount_total / 100 : null;
            await run(`UPDATE donors SET imported_sustainer=false WHERE id=$1 AND org_id=$2`, [donorId, orgId]).catch(() => {});
            // A reconnection is counted whether or not a reconnect link was
            // recorded first (a donor may complete a link forwarded to them,
            // or reconnect on their own) — UPSERT so the recovery number
            // reflects every sustainer who came back, stamped from THIS real
            // event, never an estimate.
            if (session.metadata?.reconnect_donor_id) {
              await run(
                `INSERT INTO reconnect_sends (id, org_id, donor_id, historical_interval, reconnected_at, new_subscription_id, reconnected_amount)
                 VALUES ($1,$2,$3,'month',NOW(),$4,$5)
                 ON CONFLICT (org_id, donor_id) DO UPDATE SET
                   reconnected_at = COALESCE(reconnect_sends.reconnected_at, NOW()),
                   new_subscription_id = EXCLUDED.new_subscription_id,
                   reconnected_amount = EXCLUDED.reconnected_amount`,
                [newId("rcs"), orgId, donorId, session.subscription, recurAmt77]
              ).catch(() => {});
            }
            const taskId = newId("t");
            await run(
              `INSERT INTO tasks (id, org_id, title, priority, done, created_at, created_by, created_by_name, donor_id) VALUES ($1,$2,$3,'high',0,NOW(),$4,$5,$6)`,   // FIX-87: on their record, and closed when the plan is canceled (planHistory.js)
              [taskId, orgId, `Welcome ${donorName} as a ${frequency} recurring donor: send personal thank-you`, SYS_STRIPE.id, SYS_STRIPE.name, donorId || null]
            );
            // Health record for the failed-payment recovery system — created
            // 'active' up front so every recurring gift has one from day one,
            // not just the ones that eventually fail (see recurring_subscriptions
            // in CLAUDE.md). ON CONFLICT covers a redelivered webhook.
            const recurAmount = session.amount_total != null ? session.amount_total / 100 : null;
            // Attribution FIX — remember the subscription's page/campaign (and
            // any donor-covered-fee portion) so RENEWAL charges attribute too:
            // an invoice-generated PI carries no checkout metadata, so the
            // payment_intent.succeeded handler reads these columns back for
            // every renewal (see the renewal-attribution block above).
            const subCampaignId = session.metadata?.campaign_id || null;
            const subGivingPageId = session.metadata?.giving_page_id || null;
            // BUILD-56 — the FUND designation rides the sub row too (validated
            // org-owned, like the gift-insert guard: never trust webhook
            // payloads even though the metadata is our own /donate stamp).
            let subFundId = session.metadata?.fund_id || null;
            if (subFundId) {
              const fOk = await query("SELECT id FROM fin_funds WHERE id=$1 AND org_id=$2", [subFundId, orgId]);
              if (!fOk.length) subFundId = null;
            }
            let subCoverFee = 0;
            if (session.metadata?.cover_fees === "true" && session.metadata?.base_amount_cents && recurAmount != null) {
              const base = parseInt(session.metadata.base_amount_cents, 10);
              if (Number.isFinite(base) && base > 0 && recurAmount > base / 100) subCoverFee = recurAmount - base / 100;
            }
            const subInterval = frequency === "annual" ? "year" : "month";
            // BUILD-101 Part 4 — an auto-renewing membership's level, validated org-owned.
            let subMemLevel = session.metadata?.membership_level_id || null;
            if (subMemLevel) {
              const lOk = await query("SELECT id FROM membership_levels WHERE id=$1 AND org_id=$2", [subMemLevel, orgId]);
              if (!lOk.length) subMemLevel = null;
            }
            const insertedSub = await query(
              `INSERT INTO recurring_subscriptions (id, org_id, donor_id, stripe_subscription_id, stripe_customer_id, amount, interval, status, campaign_id, giving_page_id, cover_fee_amount, fund_id)
               VALUES ($1,$2,$3,$4,$5,$6,$7,'active',$8,$9,$10,$11)
               ON CONFLICT (stripe_subscription_id) DO NOTHING
               RETURNING id`,
              [newId("rsub"), orgId, donorId, session.subscription, session.customer || null, recurAmount, subInterval, subCampaignId, subGivingPageId, subCoverFee, subFundId]
            );
            // BUILD-57 — movement ledger: log 'created' only when the row was
            // genuinely reserved (a redelivered webhook logs nothing).
            // WIRE-1: starting a plan is a line on the person, once per
            // subscription however the events race (keyed on Stripe's id;
            // invoice.payment_failed below writes the same key).
            if (donorId && session.subscription) {
              await TL.timelineLine({ orgId, donorId,
                note: `Started giving ${recurAmount != null ? TL.lineMoney(recurAmount) + " " : ""}${TL.intervalWords(subInterval)}.`,
                actorId: "system:webhooks/stripe", actorName: "Stripe (online plan)",
                key: `recurring_started:${session.subscription}`,
                metadata: { via: "recurring", stripe_subscription_id: session.subscription } });
            }
            if (insertedSub.length) {
              await logRecurringChange(orgId, insertedSub[0].id, donorId, "created",
                { newAmount: recurAmount, interval: subInterval, actor: "donor" });
            } else {
              // BUILD-63 Part 3 — the checkout LOST the insert race. When a
              // brand-new subscription's FIRST charge declines,
              // invoice.payment_failed pre-creates the recurring_subscriptions
              // row on the fly — but it carries NO attribution (campaign / page /
              // fund / cover-fee), so with ON CONFLICT DO NOTHING the designation
              // this checkout knows would be lost forever, and every recovered
              // renewal would attribute to nothing. Backfill the attribution
              // columns that are still null (COALESCE never clobbers a value the
              // row already has). Idempotent, order-independent.
              await run(
                `UPDATE recurring_subscriptions SET
                   campaign_id = COALESCE(campaign_id, ?),
                   giving_page_id = COALESCE(giving_page_id, ?),
                   fund_id = COALESCE(fund_id, ?),
                   cover_fee_amount = COALESCE(NULLIF(cover_fee_amount, 0), ?),
                   stripe_customer_id = COALESCE(stripe_customer_id, ?),
                   updated_at = NOW()
                 WHERE stripe_subscription_id = ? AND org_id = ?`,
                [subCampaignId, subGivingPageId, subFundId, subCoverFee, session.customer || null, session.subscription, orgId]
              ).catch(() => {});
            }
            if (subMemLevel) {
              await run(`UPDATE recurring_subscriptions SET membership_level_id=COALESCE(membership_level_id, ?) WHERE stripe_subscription_id=? AND org_id=?`,
                [subMemLevel, session.subscription, orgId]);
              // The first charge's payment event may have arrived FIRST, before
              // this row existed to say it was a membership. That gift is the
              // most recent card gift of exactly this amount from this person
              // with no membership yet; attach is keyed on it, so it happens once.
              const [sub] = await query("SELECT id FROM recurring_subscriptions WHERE stripe_subscription_id=$1 AND org_id=$2", [session.subscription, orgId]);
              const [first] = await query(
                `SELECT g.id FROM gifts g WHERE g.org_id=$1 AND g.donor_id=$2 AND g.stripe_payment_id IS NOT NULL
                    AND round(g.amount::numeric * 100)::bigint = $3
                    AND (g.recurring_subscription_id IS NULL OR g.recurring_subscription_id=$4)
                    AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.org_id=g.org_id AND m.gift_id=g.id)
                  ORDER BY g.created_at DESC LIMIT 1`, [orgId, donorId, Math.round((recurAmount || 0) * 100), sub?.id || null]);
              if (first) {
                if (sub) await run("UPDATE gifts SET recurring_subscription_id=COALESCE(recurring_subscription_id, $1) WHERE id=$2", [sub.id, first.id]);
                await attachOnlineMembership({ orgId, donorId, levelId: subMemLevel, giftId: first.id })
                  .catch(e => console.error("[membership] checkout attach:", e.message));
              }
            }
            // BUILD-57 — a staff proposal completed by the donor on Stripe.
            // The proposal id rode our own checkout metadata; mark it done so
            // "pending donor action" clears on both staff surfaces.
            if (session.metadata?.proposal_id) {
              await run(
                `UPDATE recurring_proposals SET status='completed', completed_at=NOW(), updated_at=NOW()
                  WHERE id=$1 AND org_id=$2 AND status='pending'`,
                [session.metadata.proposal_id, orgId]
              ).catch(() => {});
            }
          }
        }
      }

      // Donor card-update flow completing (mode:"setup" — see GET
      // /recurring/update-card). Chose Checkout setup mode over the Stripe
      // Billing Customer Portal because the Portal requires its own
      // per-connected-account configuration across 100+ orgs; a setup-mode
      // Checkout Session is self-contained, so this branch handles it
      // directly rather than routing through the Portal's own webhook shape.
      // ── GIVE-2 §4 — THE CARD A DONOR ASKED STEWARD TO REMEMBER ──────────
      // A one-time Checkout that carried `remember_me` saved its payment
      // method on a customer on THE ORG'S OWN connected account. This is where
      // Steward writes down which customer and which method, so the donor can
      // give again in one tap from an email sign-in link.
      //
      // WHAT IS STORED: Stripe's id for the customer, Stripe's id for the
      // method, and the brand and last four digits — which is what a person
      // needs to recognise their own card, and is not enough for anybody to
      // charge it. No card number, no expiry, no CVC, not now and not ever.
      // Card details never touch Steward.
      //
      // HERE AND NOT IN `payment_intent.succeeded`, for two reasons: the
      // session is the only object that carries `customer`, and this event
      // arrives after the PI one (BUILD-62's ordering rule cuts the other way
      // for once) so the donor row the id belongs on already exists. If it
      // somehow does not, nothing is written and the donor simply gives the
      // ordinary way next time.
      if (session.mode === "payment" && session.metadata?.remember_me === "1" && event.account) {
        try {
          const email = session.customer_email || session.customer_details?.email || session.metadata?.donor_email || "";
          const [orgRowRm] = await query("SELECT id FROM orgs WHERE stripe_account_id=$1", [event.account]);
          if (orgRowRm && email && session.customer) {
            let pmId = null, brand = null, last4 = null;
            if (session.payment_intent) {
              const piRm = await stripe.paymentIntents.retrieve(
                String(session.payment_intent), { expand: ["payment_method"] }, { stripeAccount: event.account });
              const pm = piRm && typeof piRm.payment_method === "object" ? piRm.payment_method : null;
              pmId = pm?.id || (typeof piRm?.payment_method === "string" ? piRm.payment_method : null);
              brand = pm?.card?.brand || (pm?.type === "us_bank_account" ? "bank account" : pm?.type) || null;
              last4 = pm?.card?.last4 || pm?.us_bank_account?.last4 || null;
            }
            if (pmId) {
              // Matched on EXACT EMAIL, which is the one way this codebase
              // links a person, and scoped to the org — one org may never
              // charge a card saved with another.
              await run(
                `UPDATE donors SET stripe_customer_id = ?, express_pm_id = ?, express_pm_brand = ?,
                                   express_pm_last4 = ?, express_pm_saved_at = NOW(), updated_at = NOW()
                  WHERE org_id = ? AND LOWER(email) = LOWER(?) AND deleted_at IS NULL`,
                [session.customer, pmId, brand, last4, orgRowRm.id, email]);
              console.log(`[give] remembered a payment method for ${email} on ${orgRowRm.id}`);
            }
          }
        } catch (e) {
          // A gift that completed may not be turned into an error by a
          // convenience that did not.
          console.error("[give] could not remember the payment method:", e.message);
        }
      }

      if (session.mode === "setup" && session.setup_intent && event.account
          && !(await recoveryEventAlreadyProcessed(event.id))) {
        try {
          const setupIntent = await stripe.setupIntents.retrieve(session.setup_intent, {}, { stripeAccount: event.account });
          const subscriptionId = setupIntent.metadata?.subscription_id;
          const recOrgId = setupIntent.metadata?.org_id;
          const paymentMethodId = setupIntent.payment_method;
          if (subscriptionId && recOrgId && paymentMethodId) {
            // Attach the new card as the subscription's default so future
            // renewals use it, then try to pay the currently open invoice
            // right away — this is what makes "update card" feel instant to
            // the donor instead of waiting for Stripe's next scheduled retry.
            await stripe.subscriptions.update(subscriptionId, { default_payment_method: paymentMethodId }, { stripeAccount: event.account });

            const rsRows = await query("SELECT id, donor_id FROM recurring_subscriptions WHERE stripe_subscription_id=$1 AND org_id=$2", [subscriptionId, recOrgId]);
            await logRecoveryEvent(recOrgId, rsRows[0]?.donor_id || null, subscriptionId, "card_updated", event.id, {});
            // BUILD-57 — a card-update PROPOSAL completes when the setup
            // session lands (by id if our metadata carried one, else any
            // pending card_update proposal on this subscription).
            if (setupIntent.metadata?.proposal_id) {
              await run(
                `UPDATE recurring_proposals SET status='completed', completed_at=NOW(), updated_at=NOW()
                  WHERE id=$1 AND org_id=$2 AND status='pending'`,
                [setupIntent.metadata.proposal_id, recOrgId]).catch(() => {});
            } else if (rsRows[0]) {
              await run(
                `UPDATE recurring_proposals SET status='completed', completed_at=NOW(), updated_at=NOW()
                  WHERE org_id=$1 AND subscription_id=$2 AND kind='card_update' AND status='pending'`,
                [recOrgId, rsRows[0].id]).catch(() => {});
            }

            try {
              const subObj = await stripe.subscriptions.retrieve(subscriptionId, {}, { stripeAccount: event.account });
              if (subObj.latest_invoice) {
                const invoice = await stripe.invoices.retrieve(subObj.latest_invoice, {}, { stripeAccount: event.account });
                if (invoice.status === "open") {
                  // The resulting invoice.payment_succeeded event (if this
                  // succeeds) flows through the handler below and does the
                  // recovered/thank-you bookkeeping — nothing else to do here.
                  await stripe.invoices.pay(subObj.latest_invoice, {}, { stripeAccount: event.account });
                }
              }
            } catch (e) { console.error("[recovery] invoice pay-now after card update failed:", e.message); }
          }
        } catch (e) { console.error("[recovery] setup-mode checkout.session.completed error:", e.message); }
      }
    }
}
return { checkoutEvents };
}

module.exports = {
  mount,
};
