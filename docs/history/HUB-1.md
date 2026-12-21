# HUB-1 · Only Home has a photo behind it, as full-page wallpaper; every other screen opens on cream with its title

**Why.** COMMS-4 item 6 put the org's photo in a hero across Home and every hub (`PhotoHero.jsx`). Jonathan had approved a
photo on Home only; the hubs never had his OK or a mockup. His words, 20 Dec: "Why did pictures go everywhere without my OK or
mockups? Reverse everything except for Home." The mistake was in the brief, not the build. It was the second photo or colour
change to reach screens without a mockup, so the rule went into CLAUDE.md (two strikes).

**What changed.**
1. **Hubs on cream.** `PhotoHero.jsx` is deleted, with `EventsHero.jsx`, the `T.heroInk` gradient and Communications' prefetch of
   `/org/hero`. Communications, Fundraising, Volunteers and Events open with `components/HubTitle.jsx`: the serif title and its one
   line on cream. `tests/brand-allowlist.test.js` fails if a photo header, Home's wallpaper, its greeting or the photo read shows up
   in any file but Home's own (planted: `<HW.HomeWallpaper/>` on Communications, red).
2. **Home's wallpaper** (`home/HomeHero.jsx`: `HomeWallpaper`, `WALL_CSS`). The photo is an absolute layer behind Home's
   dash-root, `max(720px, 100vh)` tall, under two gradients: ink at the top for the greeting, cream (`T.ground`) by 70%. Home's one
   white panel became transparent on Home, so its columns and the rail's cards stand on the photo as white cards with a soft shadow.
3. **The photo.** `GET /org/hero` (`server/org/brandUses.js`) reads, in order: the org's choice (`orgs.home_photo`, a reference
   `media:<id>` or `landscape:<id>`, so a photo taken out of the library falls back), a landscape for a Kind=Demo org, the org's
   newest wide photo, else a stock photo for its kind of work. Six 4K Unsplash landscapes live in `assets/landscapes/` at full
   resolution, with rows and fingerprints in its `LICENSES.md`, and are served by `GET /landscapes/:id?w=` as WebP (about 58 KB
   at 1600 px against a 1 to 4 MB original). Harborlight's seed sets the mountain ridges, the staging walk org the wheat field.
   `checkLandscapes` (tests/lib/stockPhotosCheck.js, run by editor1 §9b) holds folder, licences and catalog together.
4. **Change photo** (`POST /org/home-photo`, `requireAdmin`): the picker from Brand and photos. The button is drawn for admins only.
   The picker loads when pressed, so Home's first look carries none of it.
5. **Editors fold the rail.** `StewardEditor` (every editor) says it is open with a `steward-editor` window event (a shared module
   for it put one more chunk name in the entry, and page-budget's 32 KB main chunk went over); App draws the rail folded
   while one is open, keeps the person's toggle inside the editor for that visit unsaved, and gives back their saved choice on leaving.
   The page editor (`/portal-editor`) is a full screen of its own with no app rail.
6. **The starter-words note's X** (`email-builder/StarterNote.jsx`): dismissal is kept in the browser per user and per template or
   campaign, and the note returns only when a layer it hasn't seen has starter words. The layer markers stay.

**Traps.** `shared.jsx` sits at its big-files limit: a new shared component goes in its own file. `products.js` reads the git tree,
so `git add` a new file before it. Opening an email editor does not change the address, so a walk that reloads must reopen it.
