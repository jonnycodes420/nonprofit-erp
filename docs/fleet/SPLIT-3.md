# SPLIT-3 · For the fleet

SPLIT-3 moves `routes/give.js` into route families under `server/give/`, one PR per family. It is a
move only: no screen, word, number or email changed, and every giving route answers byte for byte as
it did. The walks below are there to catch a move that broke something anyway (a route that now
answers 404 or 500, a page that no longer loads, a button whose request fails).

## Surfaces changed

None on purpose. These are the surfaces whose server routes moved, by family:

- **Public requests** (PR 1): the landing page's *Request an invitation* form, *Request a demo*, and
  the open pixel in campaign emails (Communications, a campaign's opens).
- **Peer-to-peer** (PR 2): a giving page's *Fundraisers* and *Teams* tabs, the org's event view of a
  peer-to-peer campaign, and a fundraiser's own *Manage your page* link.
- **Connections and giving sources** (PR 3): Settings, *Connections* (every card, its gifts, sales and
  log), *Giving sources* (connect, test, sync, the duplicates questions), the register (POS) mapping.
- **Checkout** (PR 4): the public giving page and `/give/<org>` (Give now, cover the fee, the
  confirmation page), an event page's ticket checkout, paying for an auction win, *Gifts started but
  not finished*.
- **Recurring, staff side** (PR 5): Giving, *Recurring* (roster, movement, exceptions, unlinked
  sustainers, pause, resume, cancel, change fund, proposals), *Failed-card recovery*, *Payment
  methods*, *Matching employers*.
- **Giving pages** (PR 6): Giving pages list, the page builder and editor (draft, publish, revert,
  history, starters), campaign templates and plans, the embed code, the org-wide donation form.
- **Portal settings** (PR 7): Settings, *Donor portal* (its page, images, impact updates, engagement,
  audit).
- **The donor portal** (PR 8): the portal sign-in link, a donor's portal dashboard, receipts PDF,
  recurring self-service (pause, resume, amount, cancel, update card), express giving.
- **Donor accounts** (PR 9): donor account sign up, sign in, reset, change email, aliases, the
  account dashboard and tax summary, the network directory and network signup.

## Clicks to try for the next three nights

1. **Request an invitation.** Open the landing page, fill *Request an invitation* with a made-up name
   and an `@example.org` address, submit. Right: the thank-you message shows. Off the path: submit it
   again with the email left blank; right: "name, email, and organization are required".
2. **Request a demo.** Submit *Request a demo* with a name and an email. Right: the success message.
   Off the path: submit with no email; right: "Name and email required".
3. **Give on a giving page** *(needs a write: org_stagewalk)*. Open a published giving page, choose an
   amount, tick *cover the fee*, Give now (Stripe test card). Right: the confirmation page names the
   amount, the org and a reference. Off the path: press Give now a second time from the back button;
   right: a second, separate checkout, never a 500.
4. **Recurring roster.** Giving → Recurring. Right: the roster, movement and exceptions load with the
   same counts as the night before. Off the path: filter to a status with no rows; right: the empty
   sentence, not an error.
5. **Page builder** *(needs a write: org_stagewalk)*. Open a giving page in the editor, change the
   headline, Save draft, Publish, then Revert. Right: each step says what it did and the public page
   shows the published headline. Off the path: open History and restore the previous version.
6. **Connections.** Settings → Connections. Right: every card loads; open one card's gifts and log.
7. **Donor portal** *(needs a write: org_stagewalk)*. Request a portal link for a test donor, open it,
   view the dashboard, open a receipt PDF. Right: the same figures as the donor's profile.

## What could have broken nearby

Everything that calls a giving route: the Giving tab, Settings (Connections, Giving sources, Donor
portal), the public giving pages and `/give/<org>`, event pages, the donor portal and donor accounts,
Communications (open counts), and the landing page forms. The suites `house1-equivalence`,
`tenant-matrix` and `route-diff --strict` compare every route against main on each PR.

## Needs a write

Clicks 3, 5 and 7 change rows: run them in org_stagewalk, never in Harborlight.
