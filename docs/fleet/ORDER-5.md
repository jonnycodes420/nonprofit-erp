# ORDER-5 · For the fleet

**Invariant:** the order a director signs fits on one screen like a paper order form, points to the Customer
Agreement instead of pasting it, and leaves her with a password she chose, in her own org.

## Surfaces changed
- **The order page** (`/start/<token>` when the link carries an order): one page. Your organization (name,
  mailing address), Main contact who signs (name, role, email read-only, phone), Billing contact (optional;
  blank means the signer), Your plan (plan, record band, yearly/monthly price with the list price struck
  through and a reason label when lower, setup fee or "Waived", billed, first charge, term), "Charged today
  $0.00" and "On <date> $X", three required boxes (the Customer Agreement, linked, with its version; the
  renewal; the charge), a typed signature beside "Steward Software LLC, signed when this order was issued".
  The button is "Sign and add a card" and stays off until all three boxes are ticked. No agreement text on
  the page.
- **The card step**: "What happens with your card" (Today $0.00, the first charge, each year/month after),
  button "Add a card, $0 today".
- **`/agreement`** (public, new): the Customer Agreement as `GET /public/agreement` serves it, with its version.
- **`/setup` for a new order's signer**: first a welcome screen, "Choose a password so you can sign in next
  time" (8+ characters, Show/Hide), "Set password and start setup", "Skip for now" (once), and the order
  (number, plan, first charge with the card, Download PDF). After a skip, /setup carries a brass-bordered
  line "You haven't set a password yet." with the same field until she sets one.
- **The signed-copy email**: ONE, when the signature AND the card both exist (paper done), to the signer and
  the billing contact if different. Subject "Your signed Steward order, SW-…". No email at signing any more.
- **Customer words**: "your Steward contact" / "Steward" instead of Jonathan on Billing, Help, the support
  chat, the import check, quote and start links, setup steps and the help assistant. /ops and super-admin
  screens are unchanged.

## Clicks to try for the next three nights
1. **The form fits and refuses** (org_stagewalk, **needs a write**: the staging order walk makes the order).
   Open the walk's order link at phone width (390px). Right: no sideways scroll; tick two of the three boxes:
   the button stays off; tick the third: it turns on.
2. **The Agreement is linked, not pasted.** On the order page, press "Steward Customer Agreement". Right: a
   new tab on `/agreement` with "Version 2026-12-03"; the order page itself has no "## 1." heading and no
   price table rows.
3. **No signed copy to a test org** (org_stagewalk, **needs a write**). Sign the walk order and add the test
   card. Right: the staging mail capture has NO "Your signed Steward order" message, neither at signing nor
   after the card: the walk's made org is an internal test org, and Steward sends those no billing mail. (A
   customer's org gets exactly one, after the card; CI's tests/order1.test.js §5 and §8 prove that.)
4. **The welcome screen** (step 9b's made org, **needs a write**). After the walk's card goes in, land on
   /setup through the walk's sign-in link. Right: "Welcome to Steward, <first name>." and the password
   field; press Skip for now: /setup shows the brass line; set a password of 7 characters: refused; 8+: the
   line goes away. Sign out and sign in with it: you land in the made org, as its admin.
5. **Off the happy path: an existing admin or officer** (org_stagewalk, admin then the officer). Open
   `/setup`. Right: no welcome screen and no brass line for either.
6. **Off the happy path: the billing contact.** Sign a walk order with a billing email different from the
   signer. Right: the one signed copy goes to both addresses in one message.
7. **Words.** As the walk admin open Settings → Billing and the Help panel. Right: "Steward" or "your Steward
   contact", never Jonathan.

## What could have broken nearby
- Every open order reloads once on its next Sign press after the deploy (its snapshot now carries the
  Agreement link, the plan table and the boxes, so its sha256 changed). That is the stale check working.
- A signature now needs `boxes: {agreement, renewal, charge}`; the old single `agree: true` is refused for
  orders. Non-order start links (ONBOARD-1) still use their own "I agree".
- The signed PDF still prints the Agreement's full text, after the order, the boxes and both signatures.
- Steward's own trial and renewal reminders now go to the order's billing email when there is one.
- Quotes (SALES-3) that open an order: the order links the Agreement; the text is on the signed record.

## Needs a write
Clicks 1, 3, 4 and 6 make and sign orders: org_stagewalk and the walk's made orgs only, never Harborlight.

## Screenshots
CI's staging-walk job uploads `staging-walk-shots` (step 9b: the order form, the signed card step, the
Agreement, and the welcome screen when Stripe has completed the session).
