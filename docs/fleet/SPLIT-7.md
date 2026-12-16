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
- **PR 3, sign-in and an org's plan** (`server/billing/`): signing in and out, a forgotten password, an invite; Settings →
  Billing (status, invoices, the agreement, the record band's move, cancel); the order page a close link opens and the
  sign-in it lands on; the public prices; Lost & Found's form.
- **PR 4, the super admin's console** (`server/billing/admin*.js`): the org list and one org's page (kind, trial, price, plan,
  mail switches, sample data), Metrics, and the checks on /ops. The fleet's admin and officer sign-ins do not reach them.

## Checks

- **SPLIT-7-F1 (reads only).** As an admin in org_stagewalk, open **Settings → Connections** and look at the Stripe card,
  then **Settings → Billing**. Right: Stripe says what it said the night before (connected, or the step that's left), and
  Billing shows the same plan, price and next charge. Reload each (second look): the same words.
- **SPLIT-7-F5 (reads only).** Signed out, open the price page and press through to the order page (stop before any
  signature or card). Right: it loads, with the plan and price the price page named. Then sign in as an admin in
  org_stagewalk, open **Settings → Billing**: plan, price, record count and invoices show as the night before. Off the
  happy path: sign out and sign in with a wrong password; the refusal is one plain sentence, and the right password works.
- **SPLIT-7-F6 (reads only).** As an admin in org_stagewalk, open `/admin`. Right: what an org's admin saw there the night
  before (it is the super admin's, so a plain refusal or Home, never a blank page or an error). Then Home, Gifts, Finance
  and Settings → Billing each load with no error.

## What could have broken nearby

- Communications: who is left out of a send because they unsubscribed or bounced reads what these webhooks write.
- Mailchimp's and QuickBooks's screens call the one unsubscribe write through `routes/webhooks.js`, which now hands it to
  `server/webhooks/unsubscribe.js`.
- A new customer's first sign-in: the org a paid order makes is written by `server/webhooks/steward.js`.

## Needs a write

None in PR 1.
