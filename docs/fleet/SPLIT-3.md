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

## Before you walk: what staging has (walked 8 Dec, after the last family merged)

The walk below was run on staging as the walker in org_stagewalk once all nine families were live.
Where staging differs from what the checks assume, do this instead:

- **The landing page has no request forms now** (only *Book a call*). For clicks 1-2 and F2, nothing on
  a screen reaches `/invitation-request` or `/demo-request`; skip them on screen. Both routes still
  answer as written (success, and the two refusal sentences word for word).
- **org_stagewalk has no peer-to-peer campaign** (its one giving page says "not peer-to-peer yet"). F3:
  open Peer-to-peer and check it loads clean; don't press *Turn it on* to make one.
- **Recurring is Fundraising → Money in → Recurring giving → Open Recurring Giving.** The roster's status
  filter, set to a status with no rows (Paused), shows the table header and no rows, with **no** empty
  sentence. That is how the screen is built (the empty sentence shows only when an org has no recurring
  gifts at all), not a move: right is "no rows, no error".
- **F4's duplicates questions have no screen**: nothing in the app opens them. Skip on screen.
- **Page builder (click 5, F6):** "Revert" is *Revert to published* (it drops an unpublished draft).
  History's *Restore* puts that version live at once, with no Publish after it. Restore the version
  just below *live now* (the one you replaced), not the oldest one.
- **Settings → Donor portal is hidden in a CRM org** like org_stagewalk, so F7 has no screen there. Its
  impact updates are recorded in **Settings → Audit log** (created, deleted), not in the portal audit,
  which holds donors' own portal events.
- **Donor accounts and network signup are switched off on staging**: `/giving` says "This page isn't
  available." F9 can't be walked on staging until they are switched on there.
- **F1's card step needs a person.** Stripe's page challenges a robot browser, and the giving page
  refuses a burst of checkout starts (429). Start one checkout, finish it by hand, and wait a few
  minutes before another. F8 needs F1's gift.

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

## One check per family (run from tonight)

Each check names the family it covers and is the same click whether or not that family's PR has merged
yet: the answer must not change when it does. "Before" means the figure written down just before the
check, on the same night. All checks that write run in org_stagewalk, signed in as the walker, never in
Harborlight. Use made-up names and `@example.org` addresses.

- **SPLIT-3-F1 · Public giving (checkout)** *(needs a write)*. Write down the Gifts list's count and total
  for this month, and Finance's received total for this month. Open org_stagewalk's published giving
  page, give **$10** one-time as a made-up donor with the Stripe test card `4242 4242 4242 4242` (any
  future date, any CVC), no fee cover. Right: the confirmation page names $10.00, the org and a
  reference; on Gifts the new gift shows $10.00, that donor, the page's fund and today's date, and the
  count is before + 1 and the total before + $10.00; Finance's received total is before + $10.00. Off
  the path: refresh the confirmation page; right: the same page, and still only one new gift.
- **SPLIT-3-F2 · Public requests.** Open the landing page and submit *Request a demo* with a made-up
  name and an `@example.org` email. Right: the success message, exactly as before. Off the path:
  submit with no email; right: "Name and email required".
- **SPLIT-3-F3 · Peer-to-peer.** Open a peer-to-peer giving page in Giving pages, then its
  *Fundraisers*, *Teams* and the event view. Right: every fundraiser's and team's raised figure is the
  same as the night before (plus any gift given since), and the event view's total equals the sum of
  its teams.
- **SPLIT-3-F4 · Connections and giving sources.** Settings → Connections. Right: every card loads with
  the same status and last-activity line as the night before; open one card's gifts and its log, and
  the counts match the card. Off the path: open Giving sources → the duplicates questions; right: the
  list loads (empty is fine), never an error.
- **SPLIT-3-F5 · Recurring (staff side).** Giving → Recurring. Write down the roster's count and monthly
  total. Right: they match the night before (plus or minus any change logged since), movement and
  exceptions load, and Failed-card recovery shows the same figure. Off the path: filter the roster to a
  status with no rows; right: the empty sentence, not an error.
- **SPLIT-3-F6 · Giving pages and the builder** *(needs a write)*. Open a giving page in the editor,
  change the headline, Save draft, Publish, then Revert. Right: each step says what it did, and the
  public page shows the published headline, then the old one after Revert. Off the path: History →
  restore the previous version; right: the restored headline shows.
- **SPLIT-3-F7 · Portal settings** *(needs a write)*. Settings → Donor portal. Right: the portal page,
  images and impact updates load as before. Add an impact update with a made-up title, then delete it;
  right: it appears, then is gone, and the portal audit lists both.
- **SPLIT-3-F8 · The donor portal** *(needs a write)*. Request a portal link for the F1 donor, open it.
  Right: the dashboard's lifetime giving equals the donor's profile, the $10 gift from F1 is listed, and
  its receipt PDF opens. Off the path: sign out, then open the same link again; right: it is refused
  (single use), never a second session.
- **SPLIT-3-F9 · Donor accounts and the network** *(needs a write)*. Sign up for a donor account with a
  made-up `@example.org` address. Right: the same "check your email" step and words as before (the
  address is never delivered; don't try to verify it). Then open the network directory; right: it loads
  with the same organisations as the night before. Off the path: sign in with a wrong password;
  right: the same refusal sentence as before, no detail about which part was wrong.

## What could have broken nearby

Everything that calls a giving route: the Giving tab, Settings (Connections, Giving sources, Donor
portal), the public giving pages and `/give/<org>`, event pages, the donor portal and donor accounts,
Communications (open counts), and the landing page forms. The suites `house1-equivalence`,
`tenant-matrix` and `route-diff --strict` compare every route against main on each PR.

## Needs a write

Clicks 3, 5 and 7, and checks F1, F6, F7, F8 and F9, change rows: run them in org_stagewalk, never in
Harborlight.
