# FIX-118, item 6 alone · "Secure your account" opens the Sign-in settings (2026-12-27)

**Why.** The email about a sign-in from a new browser linked to `/settings`, which is not a page, so the one link a worried
person presses opened "We couldn't find that page." It went ahead of the rest of FIX-118 (the bell), which waits for its pictures.

1. `server/billing/signIn.js` writes `/app/settings`.
2. `client/src/main.jsx` sends `/settings` to `/app/settings` with its query and hash, so the emails already sent work.
3. Two more staff emails write `/settings` ("Open the import" in `server/imports/bigJobs.js`, and the billing line in
   `server/webhooks/steward.js`). The redirect repairs both. Their own text is left for FIX-118, because FIX-95 is working in the first file.
