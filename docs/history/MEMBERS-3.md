# MEMBERS-3 · An org can put its membership page on its own website, and a supporter can join from it

Brief of 9 Dec 2026. Report: `.claude/reports/MEMBERS-3.md` (main checkout). Classes 6 (no unwired control) and 2 (permissions at the data).

## Why
- **"It wasn't working" was a dead end inside a frame.** On staging (org_stagewalk, admin, build 02b5310d),
  the only way to put memberships on a website was Share's plain iframe of `/give/<slug>?memberships`. Join
  set `window.location` to Stripe's Checkout INSIDE the frame, and Checkout does not draw in a frame: a grey
  skeleton, forever, with no error. Join now navigates the top window, with a `target=_top` link as the
  fallback when a browser refuses.
- **There was no embed for memberships at all.** `embed.js` knew only `data-form`. It gained
  `data-memberships` (and `data-level`), framing `/embed/memberships/:orgSlug`, a transparent page that
  takes the host page's background.
- **A supporter learnt that the org could not take payment only after filling the form.** The public page
  drew Join for an org without Stripe; the refusal came back from `/donate`. `joinState` is now the one rule,
  read by the public page, the embed and the staff screen.
- **The welcome after Stripe could not say what was bought.** The return address carried no session, so
  the page could not show the level or its dates. It now carries `s={CHECKOUT_SESSION_ID}` and the page it
  was framed on (`back=`), and the welcome reads the membership through the org's own Stripe account.
- **The `?level=` filter trusted the browser.** The public read ignored an unknown level id; it is now a
  404 unless the id is this org's for-sale, on-show level.

## What was hard
- Stripe's hosted Checkout challenges a robot browser (the payment column never draws, headless or headed),
  so paying in test mode on staging stays a human click. The local walk completed both a yearly one-time and
  a monthly auto-renew join through the signed webhook instead, and the staging walk stops at "Stripe opened
  in the top window".
- The officer leg could not run on staging (`STAGING_WALK_OFFICER_PASSWORD` is not set there); it ran locally.
