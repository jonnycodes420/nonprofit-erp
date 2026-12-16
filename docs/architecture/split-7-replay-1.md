# SPLIT-7 · the replay, PR 1 (the other webhooks)

Written by `scripts/once/split7-replay.js`, 2026-12-16. 86 suites that send a webhook, a sign-in, a billing or a super
admin request ran on main (`3e69bbd5`), on main again, and on this tree, each on its own database, with the suites'
random numbers fixed and the suites in one order. For every request to a route that moved: the answer, every write with
its values (the audit rows among them) and every call to another server.

997 requests compared: 3907 write statements (382 of them audit rows) and 507 calls out.
0 difference(s) between main and this tree.
0 request(s) not comparable: main differs from itself on them.

| Request | Compared the same | Not comparable |
|---|---|---|
| DELETE /admin/orgs/:id | 3 | 0 |
| DELETE /admin/orgs/x | 1 | 0 |
| GET /admin/billing-diagnostic | 6 | 0 |
| GET /admin/close-links | 6 | 0 |
| GET /admin/data-integrity | 3 | 0 |
| GET /admin/jobs/failed | 3 | 0 |
| GET /admin/lost-and-found | 3 | 0 |
| GET /admin/metrics | 6 | 0 |
| GET /admin/network/applications | 3 | 0 |
| GET /admin/number-checks | 3 | 0 |
| GET /admin/observability | 3 | 0 |
| GET /admin/onboard/flags | 3 | 0 |
| GET /admin/orders/unsigned | 5 | 0 |
| GET /admin/orgs | 16 | 0 |
| GET /admin/orgs/:id/mail | 13 | 0 |
| GET /admin/orgs/:id/mail-types | 2 | 0 |
| GET /admin/orgs/d_acc4r_hyla | 1 | 0 |
| GET /admin/orgs/d_acc4r_hyla/going-out | 1 | 0 |
| GET /admin/orgs/d_acc4r_hyla/going-out/held/x | 1 | 0 |
| GET /admin/orgs/d_acc4r_hyla/going-out/sent/x | 1 | 0 |
| GET /admin/orgs/d_acc4r_hyla/mail | 1 | 0 |
| GET /admin/orgs/d_acc4r_hyla/mail-types | 1 | 0 |
| GET /admin/orgs/d_acc4r_hyla/menu | 1 | 0 |
| GET /admin/orgs/d_acc4r_hyla/privacy | 1 | 0 |
| GET /admin/orgs/d_acc4r_hyla/sample-data | 1 | 0 |
| GET /admin/orgs/d_acc4r_hyla/start-links | 1 | 0 |
| GET /admin/questions | 3 | 0 |
| GET /admin/setup-times | 3 | 0 |
| GET /admin/start-links/d_acc4r_hyla/pdf | 1 | 0 |
| GET /admin/support/unanswered | 3 | 0 |
| GET /admin/tickets | 3 | 0 |
| GET /auth/invite/:token | 34 | 0 |
| GET /billing/agreement | 15 | 0 |
| GET /billing/agreement/pdf | 12 | 0 |
| GET /billing/cancel/:token | 3 | 0 |
| GET /billing/donor-band | 18 | 0 |
| GET /billing/invoices | 12 | 0 |
| GET /billing/records-gap | 14 | 0 |
| GET /billing/status | 76 | 0 |
| GET /mailchimp/webhook/:token | 1 | 0 |
| GET /public/agreement | 22 | 0 |
| GET /public/checkout-signin | 7 | 0 |
| GET /public/pricing | 9 | 0 |
| GET /stripe/status | 7 | 0 |
| GET /unsubscribe | 6 | 0 |
| HEAD /unsubscribe | 1 | 0 |
| PATCH /admin/start-links/stl_05b158826bdc4fd1dd60/order | 2 | 0 |
| PATCH /admin/start-links/x/order | 1 | 0 |
| POST /admin/changelog/x/hide | 1 | 0 |
| POST /admin/close-links | 16 | 0 |
| POST /admin/data-integrity/fix | 1 | 0 |
| POST /admin/debug/sentry-test | 2 | 0 |
| POST /admin/hubspot-close/run | 8 | 0 |
| POST /admin/incidents | 1 | 0 |
| POST /admin/incidents/x/update | 1 | 0 |
| POST /admin/jobs/x/retry | 1 | 0 |
| POST /admin/metrics/target | 2 | 0 |
| POST /admin/network/applications/x/decide | 1 | 0 |
| POST /admin/network/run-gate-sweep | 1 | 0 |
| POST /admin/notifications/retry | 2 | 0 |
| POST /admin/number-checks/run | 1 | 0 |
| POST /admin/observability/run-checks | 1 | 0 |
| POST /admin/orgs/:id/archive | 1 | 0 |
| POST /admin/orgs/:id/background-work | 3 | 0 |
| POST /admin/orgs/:id/change-plan | 1 | 0 |
| POST /admin/orgs/:id/demo | 4 | 0 |
| POST /admin/orgs/:id/email-switch | 5 | 0 |
| POST /admin/orgs/:id/internal-test-price | 4 | 0 |
| POST /admin/orgs/:id/kind | 6 | 0 |
| POST /admin/orgs/:id/mail-switches | 12 | 0 |
| POST /admin/orgs/:id/mail-test | 1 | 0 |
| POST /admin/orgs/:id/mark-onboarded | 3 | 0 |
| POST /admin/orgs/:id/privacy | 2 | 0 |
| POST /admin/orgs/:id/start-links | 19 | 0 |
| POST /admin/orgs/:id/support/open | 3 | 0 |
| POST /admin/orgs/:id/unarchive | 1 | 0 |
| POST /admin/orgs/x/archive | 1 | 0 |
| POST /admin/orgs/x/background-work | 2 | 0 |
| POST /admin/orgs/x/change-plan | 1 | 0 |
| POST /admin/orgs/x/clear-sample-data | 1 | 0 |
| POST /admin/orgs/x/custom-price | 1 | 0 |
| POST /admin/orgs/x/demo | 1 | 0 |
| POST /admin/orgs/x/email-switch | 1 | 0 |
| POST /admin/orgs/x/extend-trial | 1 | 0 |
| POST /admin/orgs/x/internal-test-price | 1 | 0 |
| POST /admin/orgs/x/kind | 1 | 0 |
| POST /admin/orgs/x/mail-switches | 1 | 0 |
| POST /admin/orgs/x/mail-test | 1 | 0 |
| POST /admin/orgs/x/mark-onboarded | 1 | 0 |
| POST /admin/orgs/x/menu | 1 | 0 |
| POST /admin/orgs/x/privacy | 1 | 0 |
| POST /admin/orgs/x/qbo-sync | 1 | 0 |
| POST /admin/orgs/x/reconcile-subscription | 1 | 0 |
| POST /admin/orgs/x/setup | 1 | 0 |
| POST /admin/orgs/x/start-links | 1 | 0 |
| POST /admin/orgs/x/support/open | 1 | 0 |
| POST /admin/orgs/x/unarchive | 1 | 0 |
| POST /admin/reconcile/run | 13 | 0 |
| POST /admin/start-links/stl_e97d7b3db885807b74c9/send | 2 | 0 |
| POST /admin/start-links/x/send | 1 | 0 |
| POST /admin/status/run-checks | 1 | 0 |
| POST /admin/tickets/x/reply | 1 | 0 |
| POST /admin/webhook-subscriptions/check | 1 | 0 |
| POST /auth/forgot-password | 9 | 0 |
| POST /auth/invite | 21 | 0 |
| POST /auth/invite/accept | 4 | 0 |
| POST /auth/login | 185 | 0 |
| POST /auth/logout | 5 | 0 |
| POST /auth/register | 4 | 0 |
| POST /auth/register-org | 38 | 0 |
| POST /auth/reset-password | 4 | 0 |
| POST /billing/band/agree | 7 | 0 |
| POST /billing/band/apply-now | 9 | 0 |
| POST /billing/band/move-down | 6 | 0 |
| POST /billing/cancel | 6 | 0 |
| POST /billing/cancel/:token | 3 | 0 |
| POST /billing/create-checkout | 9 | 0 |
| POST /billing/create-portal | 6 | 0 |
| POST /billing/donor-band/dismiss | 6 | 0 |
| POST /billing/trial-reminders/run | 7 | 0 |
| POST /billing/webhook | 3 | 0 |
| POST /billing/webhook checkout.session.completed | 18 | 0 |
| POST /billing/webhook checkout.session.expired | 1 | 0 |
| POST /billing/webhook customer.subscription.deleted | 1 | 0 |
| POST /billing/webhook customer.subscription.updated | 1 | 0 |
| POST /billing/webhook invoice.payment_succeeded | 5 | 0 |
| POST /inbound-email | 14 | 0 |
| POST /lost-and-found/benchmark | 7 | 0 |
| POST /lost-and-found/lead | 6 | 0 |
| POST /mailchimp/webhook/:token | 7 | 0 |
| POST /paypal/webhook | 11 | 0 |
| POST /public/checkout-signin | 6 | 0 |
| POST /public/checkout-signin/email | 2 | 0 |
| POST /public/signup | 6 | 0 |
| POST /resend/webhook | 2 | 0 |
| POST /stripe/campaign-link | 1 | 0 |
| POST /stripe/connect | 1 | 0 |
| POST /stripe/donation-page | 1 | 0 |
| POST /stripe/webhook | 2 | 0 |
| POST /stripe/webhook charge.dispute.closed | 4 | 0 |
| POST /stripe/webhook charge.dispute.created | 4 | 0 |
| POST /stripe/webhook charge.dispute.funds_reinstated | 2 | 0 |
| POST /stripe/webhook charge.dispute.updated | 1 | 0 |
| POST /stripe/webhook charge.refunded | 5 | 0 |
| POST /stripe/webhook checkout.session.completed | 8 | 0 |
| POST /stripe/webhook checkout.session.expired | 6 | 0 |
| POST /stripe/webhook customer.subscription.deleted | 2 | 0 |
| POST /stripe/webhook customer.subscription.updated | 1 | 0 |
| POST /stripe/webhook invoice.paid | 1 | 0 |
| POST /stripe/webhook invoice.payment_failed | 1 | 0 |
| POST /stripe/webhook invoice.payment_succeeded | 2 | 0 |
| POST /stripe/webhook payment_intent.payment_failed | 5 | 0 |
| POST /stripe/webhook payment_intent.succeeded | 40 | 0 |
| POST /stripe/webhook payment_method.automatically_updated | 1 | 0 |
| POST /unsubscribe | 3 | 0 |

## What this does and doesn't say

- A request counts as the same when this tree did what main did in either of its two runs. Main differs from itself on
  a few races the suites make on purpose (who writes the thank-you first, which of two bidders at once is paid first), and this tree
  did what one of main's runs did.
- Not compared: generated ids, tokens, times and ports (masked); what is inside a PDF, which carries the second it was
  made; one org list over 200,000 characters; the crash reporter's own calls.
- `numbers1-foot` is left out: it picks the gifts it refunds in the order of their random ids. CI runs it on every PR.
- No suite sends two cases, so only the source check speaks for them (`route-diff.js`: the moved text is main's, byte for
  byte): `charge.dispute.funds_reinstated` on a gift that was never reversed, and `invoice.payment_failed` to
  `POST /billing/webhook`.
- The diff was proven able to fail: one column dropped from a moved dispute write gave 9 differences.
