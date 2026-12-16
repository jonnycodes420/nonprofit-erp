## SPLIT-7 · the webhooks and Billing become route families (2026-12-16)

Move only. `routes/webhooks.js` (3,119 lines) goes to `server/webhooks/`, one module per provider, with the
Stripe donation webhook in `server/webhooks/stripe/`, one module per family of events behind one door.
`routes/billing.js` (2,906 lines) goes to `server/billing/`, one module per family. Four PRs, two per file.

## The map, made before anything moved

| Module | Routes | Which |
|---|---|---|
| `server/webhooks/stripe/index.js` | 1 | `POST /stripe/webhook` |
| `server/webhooks/resend.js` | 1 | `POST /resend/webhook` |
| `server/webhooks/mailchimp.js` | 2 | `GET /mailchimp/webhook/:secret`, `POST /mailchimp/webhook/:secret` |
| `server/webhooks/paypal.js` | 1 | `POST /paypal/webhook` |
| `server/webhooks/steward.js` | 1 | `POST /billing/webhook` |
| `server/webhooks/unsubscribe.js` | 2 | `GET /unsubscribe`, `POST /unsubscribe` |
| `server/webhooks/stripe/connect.js` | 4 | `POST /stripe/connect`, `POST /stripe/donation-page`, `GET /stripe/status`, `POST /stripe/campaign-link` |
| `server/webhooks/inbound.js` | 1 | `POST /inbound-email` |
| `server/billing/signIn.js` | 9 | `POST /auth/login`, `POST /auth/logout`, `POST /auth/register`, `POST /auth/forgot-password`, `POST /auth/reset-password`, `POST /auth/register-org`, `POST /auth/invite`, `GET /auth/invite/:token`, `POST /auth/invite/accept` |
| `server/billing/plans.js` | 14 | `GET /billing/status`, `POST /billing/create-checkout`, `POST /billing/create-portal`, `GET /billing/donor-band`, `POST /billing/band/agree`, `POST /billing/band/apply-now`, `POST /billing/band/move-down`, `POST /billing/donor-band/dismiss`, `GET /public/pricing`, `GET /public/agreement`, `POST /billing/cancel`, `GET /billing/cancel/:token`, `POST /billing/cancel/:token`, `POST /billing/trial-reminders/run` |
| `server/billing/orders.js` | 6 | `POST /admin/close-links`, `GET /public/checkout-signin`, `POST /public/checkout-signin`, `POST /public/checkout-signin/email`, `POST /public/signup`, `GET /admin/close-links` |
| `server/billing/lostAndFound.js` | 3 | `POST /lost-and-found/lead`, `POST /lost-and-found/benchmark`, `GET /admin/lost-and-found` |
| `server/billing/adminOps.js` | 14 | `POST /admin/notifications/retry`, `POST /admin/debug/sentry-test`, `GET /admin/observability`, `POST /admin/observability/run-checks`, `POST /admin/reconcile/run`, `POST /admin/webhook-subscriptions/check`, `GET /admin/billing-diagnostic`, `GET /admin/jobs/failed`, `POST /admin/jobs/:id/retry`, `GET /admin/data-integrity`, `POST /admin/data-integrity/fix`, `GET /admin/network/applications`, `POST /admin/network/applications/:id/decide`, `POST /admin/network/run-gate-sweep` |
| `server/billing/adminOrgs.js` | 20 | `POST /admin/orgs/:id/reconcile-subscription`, `POST /admin/orgs/:id/internal-test-price`, `GET /admin/orgs`, `POST /admin/orgs/:id/kind`, `POST /admin/orgs/:id/demo`, `POST /admin/orgs/:id/archive`, `POST /admin/orgs/:id/unarchive`, `GET /admin/orgs/:id`, `POST /admin/orgs/:id/extend-trial`, `POST /admin/orgs/:id/custom-price`, `POST /admin/orgs/:id/change-plan`, `POST /admin/orgs/:id/email-switch`, `GET /admin/orgs/:id/mail`, `POST /admin/orgs/:id/mail-switches`, `POST /admin/orgs/:id/mark-onboarded`, `POST /admin/orgs/:id/mail-test`, `POST /admin/orgs/:id/qbo-sync`, `GET /admin/orgs/:id/sample-data`, `POST /admin/orgs/:id/clear-sample-data`, `DELETE /admin/orgs/:id` |
| `server/billing/adminMetrics.js` | 2 | `GET /admin/metrics`, `POST /admin/metrics/target` |

13 routes from `routes/webhooks.js` and 68 from `routes/billing.js`. `server/billing/orders.js` also mounts
`server/billing/hubspotRoutes.js` and the order pages in `server/onboard/`, and `plans.js` mounts
`invoices.js`, as `routes/billing.js` did.

`POST /stripe/webhook`, event by event, in the order the one handler tries them:

| Module | Events |
|---|---|
| `stripe/gifts.js` | `payment_intent.succeeded` |
| `stripe/checkout.js` | `checkout.session.expired`; `payment_intent.payment_failed` and the later success that closes it; `checkout.session.completed` (a monthly gift begun, a card to remember, a card updated) |
| `stripe/refunds.js` | `charge.refunded` |
| `stripe/disputes.js` | `charge.dispute.created`, `.updated`, `.closed`, `.funds_reinstated` |
| `stripe/subscriptions.js` | `invoice.payment_failed`, `invoice.payment_succeeded`, `customer.subscription.updated`, `payment_method.automatically_updated`, `customer.subscription.deleted` |

The handler has no branch for `account.updated`; an event it doesn't know is answered 200 and changes nothing.
`POST /billing/webhook` (`steward.js`) is Steward's own Stripe account: `checkout.session.completed` and
`.expired`, `invoice.payment_succeeded` and `.payment_failed`, `customer.subscription.updated` and `.deleted`.

## Decisions worth knowing

- **One handler, read back in place.** Earlier splits moved whole statements. The Stripe handler is one
  statement of 1,437 lines, so its branches move into functions, and the door asks each in turn:
  `if (await giftEvents(event, res)) return;`. `readSource` reads that line back as the function's live
  body, so the stitched source is still byte for byte what it was, and every suite that reads the handler
  (the event manifest among them) sees one handler. `route-diff.js` and the route map read it the same way.
- **Why `if (await …) return`.** Two branches of `payment_intent.succeeded` answer the webhook themselves
  (a redelivery, and a second payment on one auction item). The one handler stopped there. So does the door:
  a family that answered returns the response, every other path returns nothing.
- **A family reads only `event` and `res`.** The generator that cut the files refused any branch that read
  another of the handler's own variables, and any `return` that wasn't an answer. There were none.
- **The proof is a replay, kept as a tool.** `scripts/once/split7-replay.js` runs every suite that sends one
  of these requests on main and on the branch, with `split7-record.js` writing down each answer, each write
  with its values (audit rows among them) and each call out. Main runs twice, so a difference that main has
  with itself is named, not passed over. Output: `docs/architecture/split-7-replay-*.md`.
- **Two files named for billing.** `server/webhooks/steward.js` is the webhook of Steward's own Stripe
  account; `server/billing/` is what an org sees and what the super admin does.
