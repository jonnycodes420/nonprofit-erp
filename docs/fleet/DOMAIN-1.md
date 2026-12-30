# DOMAIN-1 · For the fleet

**The rule, said once:** Steward also opens at stewardgives.com, and nothing about stewardapp.dev changes yet.

Staging keeps its own address, so on staging check that nothing moved.

- **DOMAIN-1-F1** · Sign in, open a donor, record a gift. Nothing sends you to another address.
- **DOMAIN-1-F2** · Copy a giving page's link and open it. It opens on staging's own address.

**After the Ship, on production:** sign in at www.stewardgives.com and open a donor. Open a giving page at both addresses. www.stewardapp.dev still opens the app, still signed in. Known until part 2: connecting a service, coming back from Billing and every emailed link lead to www.stewardapp.dev, where somebody signed in only at the new address is asked to sign in.
