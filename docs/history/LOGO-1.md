# LOGO-1 · Every place Steward shows its name shows the new logo, and the old S badge is gone (2026-12-29)

**Why.** Jonathan has a new logo: a one-line house beside "Steward" in cursive, all one colour. The serif S badge is retired.

**What changed.** The site's header and footer, sign-in and every sign-up, invite, order, agreement and setup page, the app's
top bar, phone header and loading screens, /admin, the "Powered by" line on donors' pages, Steward's own emails, its order,
agreement, verification and data-agreement PDFs, the unsubscribe and cancel pages, the link preview, the favicon, the phone
icon, the web app manifest, the offline page and the phone alert's icon.

**Decided while building.**
- **Old addresses still answer.** The four old icon addresses redirect to the new files (`vercel.json`), because browsers and
  installed copies ask for them long after a page stops naming them. The icons and the preview image carry `?v=house`, and
  the service worker's cache has a new name, so a kept copy of the S is dropped.
- **Email gets a PNG on a filled ground**, 600 pixels wide. Many mail apps show no SVG, and in dark mode an ink logo on
  nothing would disappear. The picture is served by the site, so it shows once the site that serves it has this build.
- **Home downloads nothing more.** One shared component was 1.9 KB on Home, nearly all of it a request's headers, and Home has
  0.7 KB to spare. The shell has its own small file, folded into the app's, and "Powered by" sits in a file those pages have.
- **Left alone:** the organization's own logo wherever it shows, sentences that name Steward, and /about's dictionary word
  "steward" filled with a photo, which is a word and not the logo.

**The guard.** Two checks in `tests/brand-allowlist.test.js`, which every client build runs. Red with an old icon file put
back, and red with the name typed in the top bar; green without.
