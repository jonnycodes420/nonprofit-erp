# DOMAIN-1 · The move to stewardgives.com

**Before the Ship that carries it**
- [x] stewardgives.com answers and serves the website (checked in a browser, Dec 29).
- [ ] Leave every return address registered with Google, Microsoft, Intuit, Xero, Square, Mailchimp and Constant Contact as it is, and every `*_REDIRECT_URI` on production too. They come back to the old address, which hands them on. Changing only one side breaks connecting.
- [ ] No production setting has to change. `FRONTEND_URL` and `CORS_ORIGIN` may keep naming stewardapp.dev. Don't remove www.stewardapp.dev or stewardapp.dev from the Vercel project.
- [ ] Stripe: nothing to register. Each payment names its own return page, and the webhook addresses don't move.

**With the Ship**
- [ ] Everybody signs in once more at the new address. Tell anyone who would be surprised.
- [ ] Walk the production lines at the end of `docs/fleet/DOMAIN-1.md`, then connect or reconnect one Google mailbox.

**After**
- [ ] PostHog: if the project lists the web addresses it accepts, add https://www.stewardgives.com.
- [ ] Google Search Console: add stewardgives.com, submit https://www.stewardgives.com/sitemap.xml, then use Change of address on the stewardapp.dev property.
- [ ] Microsoft 365: GoDaddy runs that account, so ask its support to add stewardgives.com as a second domain, then jonathan@ and wes@ as second addresses on the two mailboxes.
