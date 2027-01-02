# DOMAIN-1 · The move to stewardgives.com

**Both parts go in one Ship, on January 1, 2027 or later.** Production's `CORS_ORIGIN` already holds both new addresses, so a roll back lands on a server that accepts them. No return address changes. Staff sign in once more at the new address. Keep stewardapp.dev and www.stewardapp.dev on Vercel, in DNS and at Resend.

- [ ] After that Ship: sign in once at https://www.stewardgives.com and open a giving page there.
- [ ] Keep both new addresses in `CORS_ORIGIN` on production until the oldest version you would roll back to holds part 1.
- [ ] Leave every return address registered with Google, Microsoft, Intuit, Xero, Square, Mailchimp and Constant Contact, and every `*_REDIRECT_URI`, as it is.
- [ ] PostHog: if the project lists the web addresses it accepts, add https://www.stewardgives.com.
- [ ] Google Search Console: add stewardgives.com and submit https://www.stewardgives.com/sitemap.xml. Use Change of address on the stewardapp.dev property only after that Ship.
- [ ] Microsoft 365: GoDaddy runs that account, so ask its support to add stewardgives.com as a second domain, then jonathan@ and wes@ as second addresses on the two mailboxes.
