# DOMAIN-1 · Steward moves to stewardgives.com

**Two parts, on the separate review's word.** Part 1 lets Steward open at the new address too: the API accepts it, usage is
counted there, own-address lists and the draft video check know both, and the site map, page tags and Ship checks name it.
Until part 2, a connection's way back, Billing's and every emailed link still name the old address,
so somebody signed in only at the new one is asked to sign in there. Part 2 changes the links in email and hands the old address's site and app pages on.

- **Why two.** The first version did both. The review ran its website against main's server: a giving link at the new address
  said "Page not found", because the older server refuses that origin. So a roll back would have killed every new link already
  in donors' inboxes. With part 1 live first, rolling part 2 back lands on a server that accepts both.
- A days-old address inside receipts and appeals can be blocked by mail and office filters, so the year-end mail keeps the old one.
- The hand-on signs staff out once (a session belongs to its address) and leaves browser-kept drafts behind.
- **The old address keeps SERVING** donors' pages, embeds, the API, webhooks and files, in both parts and for good.
- **The usage door** named only the old address, so usage would have gone unmeasured; and a draft's video link at the other
  address was not checked against its donor. Both fixed, each with a check in `landing2-marketing` that was red first.
- **The staff session cookie** (SECURE-3) is set by the API host. The Bearer token decides today. Before Release B the API needs
  an address under stewardgives.com, or the cookie is a third party's and browsers may drop it.
- Left on stewardapp.dev: the mailboxes, the sending address, staging, the API host, inbound mail, Zapier's published app, and
  the wording of the terms, privacy policy and signed agreements.
- **Part 2.** A FRONTEND_URL that still names stewardapp.dev is read as the new address, so no setting changes. Site, app and
  oauth paths are handed on (vercel.json, first redirect), temporarily (307): a browser would remember a permanent one past a
  roll back. It ships only after part 1 is live on production.
