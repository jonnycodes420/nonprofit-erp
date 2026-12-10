# CLOSE-1 · For the fleet

**Surfaces changed:** /ops → Close links → "Links handed out, and signups": a new **HubSpot** line under the heading (whether the sync is on, what its last read did, and a **Sync now** button). In the table, a link HubSpot asked for shows **HubSpot · <deal name>** and the deal owner in the Source column. The Status column can now read **Expired unpaid**. Behind them: the billing webhook (`checkout.session.completed`, and now `checkout.session.expired`) and the worker job `syncHubspotCloses`. Minting a close link on /ops is unchanged; it now runs through `server/billing/closeMint.js`.

**Clicks to try for the next three nights:**
1. **(Read only.)** /ops → Close links. The HubSpot line reads either "not connected (HUBSPOT_PRIVATE_APP_TOKEN is not set)" or "a deal moved to "Send close link" gets its link here…". Nothing else on the page moved: the plan readiness rows, the form and the table still show.
2. **(Needs a write: org_stagewalk, staging only.)** Mint a close link from /ops exactly as before: a made-up org name, a made-up `@example.org` email, the smallest band, monthly. You get a Checkout URL and the sentence "Your first charge is $… on …". The row lists as Waiting, with your name as its source. Then mint once more with the walker's own sign-in email: refused, "That email is already the … account", and no new row appears.
3. **(Needs a write, and only if HubSpot is connected on staging.)** Press **Sync now** twice in a row. The second read says "0 made" and the table gains no new row for any deal. A deal in "Send close link" with a missing plan shows in HubSpot with one note naming the empty property, and no second note after the second press.
4. **(Off the happy path, read only.)** As an org admin who is not a super admin, open /ops: no Close links panel and no Sync now. `POST /admin/hubspot-close/run` answers 403.

**What could have broken nearby:** every close-link mint (/ops form, existing-org close, the sales quote and order flows that read close_links), Settings → Billing for an org closed by a link, the onboarding board's "via close link" signals, and the billing webhook's other events (invoice paid and failed, subscription updated and deleted). The webhook now also accepts `checkout.session.expired`; a donation Checkout's expiry still goes to `/stripe/webhook`, which is untouched.

**Needs a write:** checks 2 and 3 run in org_stagewalk on staging, never Harborlight.
