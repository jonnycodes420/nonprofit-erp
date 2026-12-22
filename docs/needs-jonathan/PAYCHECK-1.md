# PAYCHECK-1 · Paying Steward by check: four things only you can do in Stripe

- **(a)** Stripe **live mode › Settings › Payment methods**: turn **Link** off (your decision, 21 Dec), and leave **ACH Direct Debit** on.
- **(b)** Optional: Stripe › Settings › **Invoice template › Default footer**: paste the line below, so an invoice you make by hand in the dashboard carries it too. Every customer Steward makes already has it on its own invoices.
  `Prefer to mail a check? Make it out to Steward Software LLC, 101 W Main St Apt 3, Wilmore, KY 40390.`
- **(c)** When a check arrives: Stripe › the invoice › **Mark as paid › Paid out of band**, so no reminder or dunning goes out. Steward records the payment from Stripe's `invoice.paid` event.
- **(d)** Stripe › Developers › Webhooks › the **platform billing** endpoint: add the event **`invoice.paid`** (live, and test for staging). Without it, a check you mark paid never reaches Steward's Next charges or the receipt.
