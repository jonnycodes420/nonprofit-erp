# LOGO-1 · The new logo, everywhere (2026-12-28)

**Why.** Jonathan replaced the S badge with a one-line house beside "Steward" in cursive. The old look was two things: a badge drawn as an S
(favicon, app icons, preview image, LinkedIn cover, the loading and offline screens, Admin Console, unsubscribe page) and the word "Steward"
typed in Besley or DM Sans in about 35 places, each with its own size and spacing.

**What.** One way to draw it on a screen (`StewardLogo.jsx`) and one for Steward's own mail and papers (`server/shared/stewardLogo.js`).

1. **The screens load the file, not inline code.** The drawing is about 8 KB; inline, every page's first download would carry it.
   `offline.html` is the exception: with no network there is no file to load.
2. **Icon addresses changed.** Browsers and phones keep an icon for weeks, so the links carry `?v=2`, the PNGs have new names, the service
   worker's cache moved to v6, and `vercel.json` sends the four old addresses to the new files.
3. **Donor-facing pages keep the org's logo.** Only pages that already showed Steward's name got the new one (your giving account, a
   fundraiser's broken link, joining the network). "Powered by Steward" is still a line of words.
4. **The dark look's top bar is cream now,** not brass: the logo has no gold.

**Checked.** `tests/brand-allowlist.test.js` took FIX-88's line about the name over a photo and now reads the logo's colours, the typed name
and the old files. Red against main; red again with a typed name put back on ClosePage and with a second fill in the on-dark file.
