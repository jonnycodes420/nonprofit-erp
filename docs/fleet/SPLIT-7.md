# SPLIT-7 · For the fleet

SPLIT-7 moves `routes/webhooks.js` into `server/webhooks/` and `routes/billing.js` into `server/billing/`, one
module per family. It is a move only: no screen, word, number, email or route changed. Every request the suites send
to these routes was replayed on main and on the branch, and the answers, the rows written and the audit rows were
the same. A difference you find on these screens is a regression from the move, so please report it.

## Surfaces changed

None on purpose. These are the surfaces whose server code moved, by PR:

- **PR 1, the other webhooks** (`server/webhooks/`): a bounce or spam report shown on a person, the unsubscribe page a
  donor opens from an email, mail filed to a person from the org's Steward address, Settings → Connections → Stripe
  (connect and its status), and what Steward's own Stripe tells it when an order is paid or a plan changes.
- **PR 2, Stripe's donation webhook** (`server/webhooks/stripe/`): an online gift landing on Fundraising → Money in, the
  person, Finance and Home; its receipt; a refund; a disputed charge; a monthly gift starting, charging, failing, changing and ending; a
  declined card in *Gifts started but not finished*; an event ticket or auction win paid online.
- **PR 3, sign-in and an org's plan** (`server/billing/`): signing in and out, a forgotten password, an invite; Settings →
  Billing (status, invoices, the agreement, the record band's move, cancel); the order page a close link opens and the
  sign-in it lands on; the public prices; Lost & Found's form.
- **PR 4, the super admin's console** (`server/billing/admin*.js`): the org list and one org's page (kind, trial, price, plan,
  mail switches, sample data), Metrics, and the checks on /ops. The fleet's admin and officer sign-ins do not reach them.

## Checks

- **SPLIT-7-F1 (reads only).** As an admin in org_stagewalk, open **Settings → Connections** and look at the Stripe card,
  then **Settings → Billing**. Right: Stripe says what it said the night before (connected, or the step that's left), and
  Billing shows the same plan, price and next charge. Reload each (second look): the same words.
- **SPLIT-7-F2 (needs a write: org_stagewalk only).** Open org_stagewalk's published giving page signed out and give **$12**
  once with Stripe's test card, under a made-up name at `example.org`. Right: within a minute it is on **Fundraising →
  Money in** for $12.00, on the person's timeline once, and in **Finance → Transactions**, and the day's received total is $12.00 more on each. Off the happy
  path: press Back on the confirmation page and reload it; there is still one gift, not two.
- **SPLIT-7-F3 (needs a write; uses F2's gift).** On that person's **Giving** tab refund **$5** of the gift, then the rest. Right:
  after the first, Money in, the person's Lifetime and Finance each read $7.00 for it, with one refund line of $5.00; after the second, $0.00
  and the gift says refunded. Off the happy path: open the refund again; it offers nothing more to refund.
- **SPLIT-7-F4 (needs a write: org_stagewalk only).** On the same page give **$9 a month** with the test card. Right:
  **Finance → Recurring giving** shows one active monthly gift of $9.00 and Money in shows its first charge once. Then cancel it from
  Recurring giving. Right: it reads cancelled, the first gift stays, and no second gift appears. Off the happy path: press
  Cancel twice quickly; one cancellation is on the timeline.
- **SPLIT-7-F5 (reads only).** Signed out, on the app's sign-in page, type the admin's address with a wrong password.
  Right: one plain line, "Invalid credentials", and the right password then works. In org_stagewalk open **Settings →
  Billing**: the plan, the price, the record count and any signed agreement show as the night before, and a reload says
  the same. The order page opens only from a close link, so it isn't clicked here: CI's staging walk signs a test order
  on it after every merge (its leg 9), and that leg should read passed.
- **SPLIT-7-F6 (reads only).** As an admin in org_stagewalk, open `/admin`. Right: it lands on Home, as it did the night
  before (the page is the super admin's), never a blank page or an error. Then Home, Fundraising → Money in, Finance and
  Settings → Billing each load with no error.

## What could have broken nearby

- Communications: who is left out of a send because they unsubscribed or bounced reads what these webhooks write.
- Mailchimp's and QuickBooks's screens call the one unsubscribe write through `routes/webhooks.js`, which now hands it to
  `server/webhooks/unsubscribe.js`.
- A new customer's first sign-in: the org a paid order makes is written by `server/webhooks/steward.js`.
- A gift's thank-you, its receipt email and the journeys a first gift starts all begin in the same webhook.
- The nightly money check, which compares Stripe's charges with the gifts this webhook wrote.

## Needs a write

F2, F3 and F4, in org_stagewalk only, with made-up names. Stripe's page challenges a robot browser: finish the card step
by hand, and leave a few minutes between checkouts (the page refuses a burst with a 429).
