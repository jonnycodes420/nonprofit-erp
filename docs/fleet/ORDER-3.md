# ORDER-3 · For the fleet

**Surfaces changed:** the order page a customer signs (/start/<link>): reloading it never counts toward a limit; the
sign and card step are limited per order (20 an hour) with a sentence that says when to try again; if the card step
can't open after she signs, the page moves to "Card on file" with "Your signature is saved. We couldn't open the card
step just now. Try again, or Jonathan will follow up today." and a **Try again** button. Settings → Billing (Current
Plan and the Band line: on a signed order the plan is the order's, with no Band line and no band move). /ops → Ship
(a line above the buttons when billing can't take a card). /ops → Onboarding → Stuck (a "Signed, card step failed"
row). /health (`billing` now carries `missing` and `sentence`). The staging walk gained step 9, an order end to end.

**Clicks to try for the next three nights:**
1. **(Read only.)** Open /health on staging: `billing.ok` is `true` and `billing.sentence` reads "Billing is ready: every
   band's monthly, yearly and setup price is set and matches pricing.js, in Stripe test mode."
2. **(Read only, no order needed.)** Open https://staging.stewardapp.dev/start/ followed by any made-up 24 letters, and
   reload it 10 times. Every load says "This link can't be used" (it doesn't exist); none says "Steward has had a lot
   of requests from you… try again in about an hour". Before ORDER-3 the 6th load said that.
3. **(Needs a write: org_stagewalk, and a super-admin.)** If you can make an order: /ops → Sales → a deal with a yearly
   quote → Send to sign → open the link, reload it 8 times, sign as a made-up person, then on Stripe's page press Back
   and press "Save card and book setup" three times. No 429 at any point; Stripe's page opens each time. Off the happy
   path: close the tab after signing and open the link again: it opens at the card step, not the signature.
4. **(Read only, Harborlight by SQL or org_stagewalk.)** Settings → Billing for an org on a signed yearly order: Current
   Plan is the order's plan ("Steward, everything included"), Price "$1,788 a year ($149/mo)", Billed "Once a year, as
   your signed order says.", Records with its sentence. There is no "Band" cell and no "N more records would put you
   in…" line.
5. **(Read only.)** Settings → Billing for an org on a band price (no order): Current Plan and Band name the same band.
6. **(Read only.)** Check the staging walk's latest run on main: step 9 "an order" passed, and its last line, "cleanup:
   the Checkout expired, the test customer deleted, the order retired, the walk org's billing back to the snapshot",
   passed too. The walk does not type a card on Stripe's page (Stripe challenges a robot browser there); a person can:
   in org_stagewalk only, take an order to Stripe's page and use 4242 4242 4242 4242, any future date, any CVC. Stripe's
   page should read "N days free · Then $X per year starting <the start day>". Needs a write.

**What could have broken nearby:** the close link and the older start links (same Checkout code, same card-step
failure page); /ops → Pricing's plan names (now from `planLine`); the day-minus-7 reminder and Billing's price (both
read `priceFor`; a signed order no longer computes a next band); the sales Send to sign button (refuses while billing
isn't ready); /admin/billing-diagnostic (now the full readiness check).

**Needs a write:** clicks 3 (org_stagewalk only, never Harborlight). Everything else reads.
