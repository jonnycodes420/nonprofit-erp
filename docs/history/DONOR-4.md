# DONOR-4 · Every page and email a donor sees is a full page that matches its mockup

**Why.** On staging on 20 Dec, Harborlight's GivingTuesday page was a flat teal band with the org's name over a form, and
the cards in Communications were gray bars. Two causes: every page that never chose a look (all pages made before DONOR-1)
fell through to the old Classic layout, and a look dropped any section the org had written no words or chosen no photo for.

**What changed.**
1. `shared/looks.js` `renderLook`: Classic is drawn as `ONE_FORM_LOOK` (Evening) at render time. Nothing is written, so a
   page moves the moment the code ships (on Ship), keeping its address, amounts, fund, goal, fee box and gifts.
   `lookPayload` returns `chosen` (what is stored) beside `key` (what is drawn).
2. Photos fill on the GET with `pickStartPhotos(..., { store: false })`: the org's library first, then Steward's photos for
   its mission group, as stock thumb URLs (a GET still writes nothing). The tiles fall back to the page's amounts, the quote
   to the org's mission. A page's own accent (Page theme) outranks the org's.
3. Membership, volunteer, peer to peer and event pages render in a look whatever they stored. The event ticket email gets
   a top photo, and so does its sample in Templates.
4. Cards: `OpenThumb` turns every page/email thumbnail into a button with "Open the page →". The gray-bar Classic sketch
   is deleted; every page picture is its look.
5. Preview takes `?look=` (server and client) and shows a read-only look switcher. A draft's card links to its Preview.
6. A page that can't take money shows "Not open yet" in the org's look at its public address.

**Prod read (READ ONLY, `scripts/ops/donor4-pages-that-move.js`):** 17 live giving pages and 9 events never chose a look;
every one belongs to a fixture or test org (org_give3, org_perfgive, org_mxa…). No customer page moves. The demo's pages
already chose looks.

**The test.** `tests/give3-pages.test.js` §12: the three pre-DONOR-1 fixture pages render as Evening with their stored look
untouched and every photo slot filled; a moved page keeps its amounts, fund and goal; a LookForm-shaped gift is charged the
button's total with the fee as the org set it, rides the page's fund to Stripe, and is recorded once by recordGift (twice
fired). Planted: the payload's fund dropped for a moved page (red), Classic left un-renamed (red).

## After the first CI run

- **The gift form lost its address.** The look form had no `id="give-form"`, so every `#give-form` link (the peer-to-peer "give to the campaign" anchor, GiveOther's link) and every check that waits for `#give-form button` found nothing. The look form carries the id again.
- **A receipt promised when none comes.** The look form's email error said "so your receipt has somewhere to go" for an org with receipts off, and it dropped the started-gift sentence under the email field. Both now come from `shared/giftStartWords.js` (MONEY-3 item 4), keyed on `pageTruth().receipts`.
- **No all-caps on a public page.** The looks drew eyebrows, the wordmark's town, the quote's speaker and Editorial's org line in capitals, which the public pages' rule (SWEEP-6) forbids. They are now in their own case, a little heavier. This differs from the mockups, which draw them in capitals.
