# PRICING-2 · For the fleet

## Surfaces changed
- **Settings → Billing** (admins only): Band, Price (with where it comes from), Billed (Monthly or Annual), Records with its sentence, Next charge, Setup fee, the "more records would put you in …" line, and the band notice.
- **The band banner** above every page, when records cross into another band.
- **Settings → Billing → Current Plan**: plans sold before PRICING-2 read "Earlier plan" (no Core, Team, Founding, Seed, Sapling or Orchard).
- **/ops → Pricing** (new tab, super-admins): every org's records, band, price, terms and any band change waiting for its renewal; "Set a term", "End", "Make its Stripe prices".
- **/admin → an org's panel**: the custom-price form is gone; a line points to /ops, Pricing. The plan list offers the trial and the three bands.
- **Invitation page** (a teammate joining an org): no price line.
- **"Start Steward again"** (the plan picker after a paid plan lapses): the three bands, "Annual, ten months for twelve".

## Clicks to try for the next three nights
1. **Billing reads one price** (org_stagewalk, as the walker): Settings → Billing. Right: Band "Up to 500 records"; Records 58 (or today's count) with "A record is a person or organization with at least one gift in the last 24 months…"; Current Plan "Earlier plan"; no "$499" and no "Team" anywhere on the page.
2. **The records line adds up**: same page, the line under Records (when shown) reads "Records N, plus … is the Donors tab's M." Open People → Donors and check M is the Donors tab's count.
3. **Off the happy path, a gift that leaves the window** (org_stagewalk, needs a write): open a person with exactly one gift, note Billing's Records, then edit that gift's date to 25 months ago and save. Billing's Records drops by one and the line under it gains "plus 1 person whose last gift was more than 24 months ago". Undo the edit: Records goes back up by one.
4. **No price on the public site**: open www.stewardapp.dev, /pricing, /whats-new. Right: no "$249", "$399", "$529", "$2,490", "$3,990" or "$5,290" as a price; the one action is Book a call. (/whats-new may say "$100 to $249" about a thank-you note: a donor amount, not a price.)
5. **/ops → Pricing** (super-admin, local or prod only: the staging walker gets 404 there): Set a term on a test org (Negotiated rate, $150, reason "fleet test"). Right: its price reads "$150 a month or $1,500 a year, a negotiated rate." End it: the band's price comes back. Press "Set term" with an empty reason: refused, nothing saved.

## What could have broken nearby
- The close link (/admin → Close a customer): it now sells only the three bands, at shared/pricing.js's prices.
- The seven-day trial reminder email's amount (it reads the same one price).
- Billing's "No platform fee … on a $X/mo plan" impact line.
- The admin console's plan column and MRR (MRR is still what Stripe bills).
- The plan picker after a lapsed paid plan.

## Needs a write
- Click 3 (edit a gift date) runs in **org_stagewalk only**, never Harborlight.
- Click 5 writes a price term: never on Harborlight or any real org.
