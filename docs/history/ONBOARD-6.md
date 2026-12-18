# ONBOARD-6 · Before January 1, /ops shows whether each paying org's first day of the year will go right (18 Dec 2026)

January 1 is the first day Steward takes real money and the first week directors send year-end statements. A missing
card, a placeholder EIN or donors nobody can reach would only have shown up when something failed in front of a
customer. This build checks each org ahead of time, from the functions the real run uses, so the list of what to fix is
on /ops by Dec 28.

- **Six checks per org** (`server/onboard/januaryChecks.js`): Charge (BILL-1's `nextCharges` row, plus the card's expiry
  read from Stripe's own payment method, which Steward never stored), Statements (YEAREND-2's fields and the statement
  plan, and who can't be reached: no email the year-end decision lets through and no postal address), Data (MIGRATE-1's
  signed sheet and `changedRows`, else ONBOARD-3's `data_in_at`), Thank-yous (`thankBacklog`, from FIX-63's start
  day, Home's own count and rows), Mail (`orgMaySendEmail` for a receipt, tax receipts on, the receipt and year-end
  email types, the sending address, unreviewed hard bounces and spam complaints in 30 days), People (an admin signed in
  within 14 days, no invite expired or waiting).
- **Who is on the card** (`server/onboard/january.js`): every org with a January charge on BILL-1's list, and every
  org background work is for (not a demo) with at least one statement in the plan.
- **Products.** Core imports no other product (PRODUCTS-1's ratchet), so the Money, Outreach and Imports functions
  reach the checks through the boot wiring (`ctx.january`). The one read that didn't exist, an org's newest signed
  migration and what changed since, is its own Imports module (`server/imports/migrations/latestSigned.js`), a thin
  wrapper over MIGRATE-1's `loadMigration` and `changedRows`.
- **Worked on three shapes first (rule 1).** The staging walk org (read-only SQL): no January charge, Statements red
  (20 of 861 unreachable), Data amber (2,034 gifts changed since the Dec 17 signing), Thank-yous red, Mail red (donor
  email off), People green. A yearly $1,490 org: Charge red on a card ending 12 of the year before, green on a later
  card, red when Stripe's amount differs. A monthly org, setup waived, first charge 30 days after signing, 300 donors:
  180 with only an email are NOT counted, 60 with neither are; Mail red because a new org's receipt email is off.
- **What arch-check caught:** two donor reads that didn't ask whether a person was erased, a hand-made sum of the plan's
  totals (now the run's own `add`), and a `Number()` on an amount (now `centsOf`).
- **Item 7, added mid-build by Jonathan: the signer's mobile.** The order form's "Phone" is now "Your mobile number", required
  for the person signing (a 10-digit US number, stored "(859) 555-0142", one rule `usMobile` in
  `server/shared/phoneNormal.js`), with the sentence that it is only for the account, never marketing. The billing contact
  stays optional and the Agreement text did not change. People is amber when the newest order signature has no mobile,
  read through a new Money module (`server/billing/orderSigner.js`) because `order_signatures` is Money's. Signatures are
  append-only (a trigger refuses UPDATE), so a corrected number arrives on a newer signature, which is what the check reads.
