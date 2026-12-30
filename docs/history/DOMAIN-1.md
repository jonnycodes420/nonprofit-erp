# DOMAIN-1 · Steward moves to stewardgives.com

Links, the site map, the canonical tags and the app move to www.stewardgives.com. It ships and rolls back with the code:
a FRONTEND_URL that still names stewardapp.dev is read as the new address, so no setting changes.

- **The old address keeps SERVING** donors' pages, embeds, the API, webhooks and files. Only the site, the app and the
  connected apps' return addresses are handed on (vercel.json, first redirect). A redirect would break a POST or a script
  on a customer's own site.
- **The return addresses registered with Google, Intuit, Square and the rest stay as they are.** They come back to the old
  address, which hands them to the new one, where the person is signed in.
- **The hand-on is temporary (307) on purpose.** A browser remembers a permanent one, and after a roll back it would keep
  sending people to an address the older server refuses. Make it permanent once the move has settled.
- **stewardgives.com must be serving before this ships**, or everybody is sent to an address that doesn't answer.
- Left on stewardapp.dev: the mailboxes (jonathan@, privacy@, legal@, support@), the sending address, staging, the API
  host, inbound mail, Zapier's published app, and the wording of the terms, privacy policy and signed agreements.
- **Found while listing what must be true before the Ship:** the analytics door still named only the old address, so usage
  would have gone unmeasured; and a draft's video link at the old address was no longer checked against the donor it was
  recorded for. Both fixed, each with a check in `landing2-marketing` that was red first.
- **The staff session cookie** (SECURE-3) is set by the API host. Today the Bearer token decides, so nothing changes. Before
  Release B, the API needs an address under stewardgives.com, or the cookie is a third party's and browsers may drop it.
