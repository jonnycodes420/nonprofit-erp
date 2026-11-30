# ORDER-2 · For the fleet

**Needs a write** on every check below: run them in org_stagewalk's own test deal, never Harborlight. Never sign an
order on staging with a real card; stop at Stripe's card page. /ops → Sales needs a super-admin: the staging walker gets
403 there, so checks 1-3 and 5 are for a super-admin walk; check 4 (her order page) is public.

## Surfaces changed
- /ops → Sales → a deal → Quote panel: a **Billing** field (Monthly, Yearly) beside Term; "Yearly price ($) · list $X a
  year"; each version reads "$1,788 a year ($149/mo)".
- /ops → Sales → a deal: the header's Price tile and ARR tile, the board card's price and subline, the Steward account
  panel's MRR and ARR rows, Send to sign / Make a new link.
- Her order page (/start/<token>) and the signed PDF: the plan line, the first-charge line, the short terms, and a
  "replaced by this one" note on an old link.
- Settings → Billing in the customer's app (Price, Billed, the first-charge sentence) and the email a week before the
  first charge.

## Clicks to try for the next three nights
1. On the walk org's test deal, New version → Billing: Yearly. Type 149 in the price first, then switch: the price
   becomes 1788 and the label reads "Yearly price ($) · list $… a year". Save. The version reads "$1,788 a year
   ($149/mo)" and "Billed once a year from <day>".
2. Send to sign, copy the link, open it in a private window. The plan line starts "$1,788 a year, billed once on <day> ·
   that's $149 a month." The first-charge line ends "Then $1,788 every year on <day>, when it renews. Term: …". The
   short terms name the term, not "Month to month". Download the PDF: the same words.
3. Off the happy path: back on the deal, press **Make a new link**. The answer names a new order number and says it
   replaces the first one. Open the FIRST link again: it shows the new order with "Order SW-… was replaced by this one,
   SW-…". The Orders panel lists the first as "replaced by a newer order".
4. Off the happy path: switch a version back to Monthly: the price becomes the year ÷ 12. Save and Send to sign: the
   order reads "$149 / month" exactly as before ORDER-2, with "Month to month. No long contract."
5. The deal header's Price tile reads "$299/mo deal value" with "$1,788 a year ($149/mo) quote sent <day>, not signed";
   the board card's subline says the same. "Use $149 as the deal value" sets $149; Undo puts the old value back.

## What could have broken nearby
- Any order made from a quote (Send to sign, "Open your order" on an old quote link): the order now follows the
  quote's billing. A monthly order's page must read exactly as before.
- Settings → Billing for any org with a signed order: the price now comes from the signed order (source "order")
  rather than the band, for monthly orders too. An org with a negotiated rate on /ops still shows the rate.
- The /ops pricing page and the impact report read the same one price (priceTerms.priceOfOrg).
- The forecast, the scoreboard and the price check read customerPrice.js: a yearly order counts as the year ÷ 12 a month.
