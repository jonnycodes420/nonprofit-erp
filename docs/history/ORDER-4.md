# ORDER-4 · A new customer can sign an order before she has a Steward account (4 Dec 2026)

Invariant: from any deal, Jonathan can send an order to an organization that has never used Steward, and signing it
gives her a working account on the order's terms, with nothing sent that he didn't press.

## Why
A food pantry said yes, and its yearly quote was ready ($1,788, billed once from Jan 1, 2027), but the deal said "Send to
sign isn't ready: Link this deal's organization to its Steward org first". The pantry had no Steward org and nothing on
the deal could make one: public signup is closed (ONBOARD-4), and the super-admin close link sells only band prices.
Every new customer from here on would have hit the same wall.

## What changed
- **Make their Steward org** (`server/admin/sales/makeOrg.js`, routes in `routesI.js`, the button in `MakeOrg.jsx`): in the
  deal's Steward account section when the primary organization isn't linked. One press makes the org with the
  organization's name and links it, and stops: no user, nothing sent, in onboarding with every mail switch off,
  receipts off, no journey on. `sales_made_orgs` records who pressed it; its partial unique index makes two presses one
  org. Undo while nothing is signed stops the org's open orders first, then unlinks and archives it.
- **Send to sign** works for that org unchanged (ORDER-1, ORDER-2, AGREE-1): the signer is the deal's contact. Its
  "isn't ready" sentence now names Make their Steward org. It refuses when the org has nobody in it and the signer's email
  is already an account in another org (emails are unique, so she couldn't become its admin).
- **Signing gives her an account** (`server/onboard/orderSignin.js`): the card step's Checkout carries FIX-32's one-time key
  (hash only, on the order and on the session's metadata, so a second tab's Checkout still lands her). When her card goes
  in, the signer becomes the org's first admin. `/signed-up?…&o=1` trades the key once for a session and sends her to
  /setup. An expired key gets "Set your Steward password" by email when she presses for it, to her only.
- **Money** is ORDER-2's path untouched: trial_end at noon on the start day, the setup fee on the first real invoice, $0
  today.
- **The staging walk** (step 9b) runs the whole path on staging, in Stripe test mode.

## What only the walk caught
The first local walk showed the freshly made org as "(trialing)" with "Trial or beta ends: Jan 3, 2027": the orgs
table's column defaults (`trialing`, now + 30 days) said she had a trial before she had signed anything. The org is now
made with no subscription status and no trial; §8 asserts both. The Quote panel also kept saying "Send to sign isn't
ready" after the press until the page was reloaded; it now reloads with the header.

## Tests
`tests/order1.test.js` §8. Planted defects: `ORDER4_PLANT=twice` (a second press makes a second org), `ORDER4_PLANT=keeporder`
(after Undo her order still signs, for an org that is gone), `ORDER1_PLANT=chargeearly` (the new org's Checkout has no
trial_end). Each turns §8 red; against main's server §8 is red at its first line (no route; Send to sign stops).

## Existing rows
None: no org was ever made from a deal before this build, and no order was signed for an org without an admin. Nothing
to repair. The real pantry deal was not touched.
