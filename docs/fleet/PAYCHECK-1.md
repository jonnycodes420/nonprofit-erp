# PAYCHECK-1 · For the fleet

**The rule, said once:** every order and invoice a customer gets from Steward carries one line offering a mailed check as a
normal way to pay, and nothing a customer pays through asks for a code sent to a phone they don't know.

The line, from one constant (`shared/billing/payByCheck.js`, which reads the name and address from `shared/legalEntity.js`):
"Prefer to mail a check? Make it out to Steward Software LLC, 101 W Main St Apt 3, Wilmore, KY 40390."

**Surfaces changed:**
- **The order link page** (`/start/<token>`): a "How you'll pay" card with Card, Bank account and the check line, one radio
  each, same type and colour. Choosing the check swaps the third box for the check box and the button to "Sign and pay by
  check". The card step offers "Pay by check instead"; the done page says "You're paying by check".
- **/ops sales › a deal's orders**, the **onboarding board** (paper gate reads "Paying by check"), **Next charges** (the
  card column reads "Paying by check"), and **Settings › Billing** for a check-paying org ("How You Pay").
- **Steward-sent billing emails, all six** (each carries the line): the order's request to sign, the signed copy, the
  billing receipt, the 7-day trial reminder, the close-link welcome, the existing-org close confirmation. `invoices.js`
  holds the only `hosted_invoice_url`; it is the Settings invoice list, not an email, and the line is on the invoice it opens.
- **Stripe's own invoice email, hosted page and PDF:** every Stripe customer Steward creates has the line as its
  `invoice_settings.footer`; an older customer gets it at its next checkout, payment or 7-day reminder.

**Checks:**
- **F1.** On staging /ops, make a made-up order (sample names only) and open its link. Right: Card, Bank account and the
  check line sit together in one card, the same size and colour, nothing grey. Pick the check, fill in, tick the three
  boxes, sign. Right: no Stripe Checkout opens; the page says "You're paying by check" and shows the line; the onboarding
  board's paper gate says "Paying by check" and its next step is not about a card; Next charges says "Paying by check".
- **F2.** In the local Resend sink: the order email and a receipt email. Right: the line is there, under the button, in the
  same type as the text around it. (`tests/order1.test.js` §9 and `tests/bill1-first-charge.test.js` §4 check the same.)
- **F3.** In Stripe **test mode**, open the customer the F1 order made. Right: Invoice settings › Footer is the line. Make a
  one-off test invoice for that customer, finalize it, open its hosted page and its PDF. Right: the line is the footer on
  both. Never in live mode.
- **Off the happy path:** open an order's card step (Checkout), go back, press "Pay by check instead". Right: one
  subscription in Stripe test mode, sent as invoices; the Checkout you opened is expired and cannot be paid.

**Locally walked (21 Dec):** the three ways render in one style (ink, 15px, the body font); "Sign and pay by check" signs
with no card; Stripe got one customer with the footer and one `send_invoice` subscription; the board read "Paying by check"
with "Chase the export" next; Next charges read scheduled, Jan 20, 2027, $149, payBy check, no problems. The walk caught the
done page saying the signed copy was on its way when it had not been sent; it now says so only when it was.
