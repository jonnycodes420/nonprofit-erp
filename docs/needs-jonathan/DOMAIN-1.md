# DOMAIN-1 · The move to stewardgives.com

**Part 1 (Steward works at both addresses): nothing to set before the Ship.** No production setting changes, no return address changes, and nobody is signed out. Keep stewardapp.dev and www.stewardapp.dev on Vercel, in DNS and at Resend.

- [ ] After that Ship: sign in once at https://www.stewardgives.com and open a giving page there.
- [ ] Only then ship part 2 (links in email, and sending the old address on). Part 2 must never ship first: rolled back alone, it needs a server that already accepts both addresses.
- [ ] Leave every return address registered with Google, Microsoft, Intuit, Xero, Square, Mailchimp and Constant Contact, and every `*_REDIRECT_URI`, as it is for both parts.
- [ ] PostHog: if the project lists the web addresses it accepts, add https://www.stewardgives.com.
- [ ] Google Search Console: add stewardgives.com and submit https://www.stewardgives.com/sitemap.xml. Use Change of address on the stewardapp.dev property only after part 2.
- [ ] Microsoft 365: GoDaddy runs that account, so ask its support to add stewardgives.com as a second domain, then jonathan@ and wes@ as second addresses on the two mailboxes.
