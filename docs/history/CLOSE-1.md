# CLOSE-1 · A deal moved to "Send close link" in HubSpot gets its close link from Steward (2026-12-09)

**Why.** Wes Doyle starts on 4 January as Director of Partnerships. Close links could only be made by a super admin (`POST /admin/close-links`), and super admin opens every customer's donor data, so he couldn't have it. Jonathan: "I would love for us to be able to close deals through HubSpot."

**What was built.**
- A move, landed alone first (PR #711): the route's body became `server/billing/closeMint.js` with the route as a thin caller. The ratchet's `--moved` mode carried the one org-specific line's baseline with it.
- The second door: `server/billing/hubspotClose.js` (the sync, the notes, the outcome) over `hubspotApi.js` (a private app token, `HUBSPOT_API_BASE` seam). It runs as the worker job `syncHubspotCloses` every three minutes, and as "Sync now" on /ops (`POST /admin/hubspot-close/run`, super admin).
- The billing webhook now also takes `checkout.session.expired`. Both completion and expiry mark the close_links row, and HubSpot hears about it in the background, so a slow HubSpot never delays Stripe's answer.

**Decisions made in the build.**
- *The amount actually paid* is written to a new deal property, `steward_amount_paid`: what Checkout collected at signing (the setup fee, because the subscription's first charge is thirty days later). The deal's own `amount` is neither read nor overwritten.
- *An existing org* can be closed from a deal by filling `steward_org_id`. That routes through the same existing-org branch /ops uses, which is where "already subscribed" and "an open link already" are refused.
- *An expired link* gets a note and stays in its stage. A deal gets one link from HubSpot, ever (the unique key). A second link is an /ops close. The sync also asks Stripe about any HubSpot link that has been open for more than 25 hours, so a missed expiry event still reaches the deal.
- *The stage* is found by its label in any pipeline. If no pipeline has it, the build tries once per process to add it to the default pipeline, just before Closed won.
- *A paid Checkout with no org* (the contact email already had an account, so provisioning refused) does not move the deal. It gets a note to resolve on /ops.

**Found on the way, not fixed (next brief).** For a close link aimed at an EXISTING org, Checkout's metadata carries `orgId`, so the billing webhook takes the generic `orgId` branch and never calls `provisionOrgFromCloseLink`. That close_links row stays `open` with `org_id` null after it is paid. The HubSpot outcome doesn't depend on that status (it reads `checkout_completed_at` and `target_org_id`), but /ops shows such a non-HubSpot link as "Waiting" after it was signed.
