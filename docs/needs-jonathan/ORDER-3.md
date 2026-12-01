# ORDER-3 · needs Jonathan

- After you press Ship for ORDER-3, open prod's /health: `billing.ok` must be `true`. If it is `false`, `billing.missing` names each variable to set in Railway production (or each price to fix in Stripe live); /ops shows the same line above Ship, and Send to sign stays off until it's fixed. If it names `STRIPE_PRODUCT_R500`, `_R2500` or `_R10000`, set each to that band's product id from Stripe live → Products (only needed when the live prices you made on 30 Nov have no `steward_<band>_*` lookup keys).
