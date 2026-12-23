# PHOTO-1 · Home's photo, there and sharp

**Why.** Jonathan, 22 Dec: Home's photo was slow and soft. Staging's server took 1,903 ms to answer for one landscape,
because sharp cut each size on its first request and kept it only in memory, so every deploy threw the cuts away. Steward's
own stock photos were 1,400 px wide and stretched to 2,880 on a laptop; an org's own was cut again on every request from a
1,600 px copy. Class: a screen that looks half made. Reproduced on main (2aa6a6585) by the new perf-app leg before anything
changed: a restarted server answered the default photo in 2,067 ms and a landscape in 1,686 ms; the org's own drew 1,600 px.

1. **Steward's photos are cut ahead of time.** `scripts/ops/photo-cuts.js` cuts every landscape and every Home stock photo
   once, in the repo, to AVIF at 60 (800, 1600, 2400, 2880, 3840, never enlarged) in `assets/home-photos/`; the client build
   copies them to `/photos/home/` (`client/scripts/home-photos.mjs`), so Vercel's CDN serves them, cached for good, the hash of
   the source in each name. They live under `assets/` because arch-check's big-images rule refuses an image over 500 KB
   anywhere else, and `.railwayignore` keeps them (and the originals) off Railway, whose upload has a size limit and which
   never serves them. The morning email's landscape and the donor pages' stock sizes are cut the same way (JPEG, on Railway:
   `server/shared/photoCuts.js`). `--check` says when a cut is stale.
2. **An org's own photo is cut on upload.** `POST /media/photos` cuts Home's sizes from the uploaded bytes (WebP at 82, up to
   3,840 long edge, `server/shared/homeCuts.js`) into `media_items.home_cuts`; the 1,600 px library copy stays as it was for
   email. `/org/hero` points at the cut assets, which `/portal-assets/:id` serves under the same rule as before. A photo cut
   before PHOTO-1 has none and is served the old way until `scripts/ops/photo1-home-cuts.js` (dry run first, `--apply`) cuts
   it; run on staging in this build, prod in needs-jonathan. A GET never cuts.
3. **The size Home draws.** `heroSrc` (`client/src/lib/heroPhotoEarly.js`) takes the first cut at least as wide as the real
   pixels the wallpaper covers. AVIF beat WebP at 82 on the gradient sky (mountain-ridges 251 vs 302 KB, no banding where WebP
   showed blocks under a contrast stretch), but encodes five times slower, so uploads are WebP. Steward's Home photos are now
   originals of 3,840 px or more (`assets/stock/originals/`, sources in LICENSES.md); two groups changed photo because no
   original that large exists: Animals (the meadow photo's page is gone) and Kids (the balloon photo's original is 3,472 px).
   A chosen photo under 2,000 px gets one line under Change photo, never a block.
4. **Something on screen in the first frame.** `/org/hero` carries a tiny blurred copy (~300 bytes, a data URI) drawn under
   the sharp one. The browser remembers the last photo's address for its org (`steward:hero`, cleared on sign out) and starts
   the download as the page opens; low priority on a phone, so the phone's first look stays inside its limit.

**Guards.** perf-app's `tests/lib/homePhotoSharpLeg.js` restarts the server and opens Home at 1440x900 at 2x three ways
(default, landscape, own upload): the photo's request answers in under 150 ms and draws at least the screen's real pixels.
Red on main (5 of 7), green here. `tests/lib/stockPhotosCheck.js checkHomePhotos` refuses a Home photo under 3,840 px, one too
far from its row's fingerprint, or a missing or stale cut (planted: Kids back on the balloon photo, a deleted cut; both red).

**Traps.** `/health` answers before the boot gate opens; wait on `/ready` before timing a request. A browser leg pointed at a
second API port trips the app's CSP for the server's own absolute photo addresses (`bypassCSP`). unsplash.com refuses curl,
but images.unsplash.com serves originals.
