# MEMBERS-3 · For the fleet

Work only in **org_stagewalk**, as the walker, with made-up names. Run each item on three nights. Nothing in
this build sends mail. Paying on Stripe's page takes a human (it challenges a robot browser); everything up to
Stripe opening can be driven.

## 1 · The levels on another website
**Surfaces changed:** `embed.js` (`data-memberships`), `/embed/memberships/:orgSlug`, and the staging-only host
page at the API's `/embed-demo.html` (dark background, "The Guild of Made-Up Painters").

**Clicks:**
1. Open `<staging API>/embed-demo.html` at 1440 and at 390. The walker's for-sale levels draw inside the dark page,
   as cards in the org's brand colours, with no inner scrollbar. Each card shows the name, price, "a year" or
   "a month", the benefits, and the tax-deductible sentence.
2. Join on a card, fill a made-up name and email, and press the pay button. Stripe's Checkout opens as the WHOLE
   page, not inside the frame. FAIL if a grey box appears inside the frame.
3. With card 4242 4242 4242 4242 (a human), pay. The welcome reads "You are a member of …", shows the level and
   "Member from … through …", says where the member card is, and offers "Back to <the host page>".
4. Off-path checks:
   - `/embed-demo.html?org=<a slug that does not exist>`: the frame says "These memberships are not available."
   - Put `data-level` with another org's level id into a page (or open `/embed/memberships/org-stagewalk?level=nope`):
     "These memberships are not available." Never another org's level.
   - A hidden level never shows in the frame.

## 2 · "Put it on your website" on Members
**Surfaces changed:** Fundraising › Memberships (the setup box at the top), Settings › Giving Pages (the same box).

**Clicks:**
1. Open Members. The box shows four steps, each ticked or with its button: on the sidebar, a level for sale,
   Stripe takes payments, your page is live. Then Open page, Copy page link, the one line, Copy the line,
   a Phone/Desktop preview and a QR code.
2. Copy the line. It begins with the staging app's own address, not localhost or prod.
3. On a level, press Highlight. The preview's card shows "Recommended". Press "Highlighted · undo" to clear it.
4. Off-path checks:
   - Hide every level (write; restore after). The box and the public page each say one sentence: nothing for sale.
   - As the officer: the box reads the same, with no Highlight and no Add-a-level buttons. A direct
     `PUT /membership-levels/:id/highlight` answers 403.

## What could break nearby
- The giving page's own membership page (`/give/<slug>?memberships`) and the page builder's "member levels" block:
  same card, same Join.
- Share's plain iframe code: its Join also leaves the frame now.
- The donation welcome (`?joined=1`): it now polls for the membership for up to 30 seconds.

## Needs a write in org_stagewalk
- Item 2.3 (highlight) and 2.4 (hide every level): restore the levels afterwards.
- Item 1.3: a test-mode payment adds a membership and a gift to a made-up person.
