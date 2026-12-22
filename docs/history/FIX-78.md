# FIX-78 · Home opens on its photo, never on grey

**Why.** Jonathan, prod, 21 Dec 2026 4:46 PM: Home opened on the plain grey ground with the right column in its skeleton,
and about a second later the photo and the cards arrived. `Dashboard.jsx` gave `HomeWallpaper` `wait={!railReady}`, so the
photo was not drawn until every rail read was back (threads, task counts, recurring health, setup): as slow as the slowest.
And `railReady` read `threadsData != null && taskCounts != null && recurringHealth != null`, so a read whose answer was empty
would have held the rail in its skeleton for good.

1. **The photo waits for nothing.** `wait` is gone. `GET /org/hero` rides in the shell's bundle (`lib/homeReads.js`
   SHELL_READS, so app.html's preloader sends it with the page) and its answer is kept in `lib/heroPhotoEarly.js`, which
   `lib/orgPhoto.js` reads for Home's first frame. When the app opens on Home, the picture starts downloading as soon as its
   address is known, at low priority (`fetchPriority = "low"`, and `fetchpriority="low"` on the `<img>`), so Home's numbers
   go first on a slow phone. It fades in as it decodes; one already in the browser's memory is drawn at once with no fade.
   The sizing rule (`photoWidth`, `sizedPhoto`) moved into `heroPhotoEarly.js` so the warm-up and the `<img>` ask for the same
   address. brand-allowlist's HUB-1 guard lists the three files that only read the photo's address.
2. **The rail can't sit in its skeleton.** Threads, task counts and recurring health each set a finished flag (`railIn`) in
   `.finally`, and `railReady` reads the flags. After `RAIL_WAIT_MS` (4 s, `HomeRail.jsx`) the rail draws what it has: Home's
   rail shows a Today card saying "Still loading" while `/home/cards` is out (`RailWaiting`), the Today card says "Still
   loading" while the task counts are out, and the older rail's Today card does the same. `data-ready` stays "0" until every
   read is in. CallsToMake now picks up the rail's calls and goal when they land after it mounted.

**Test.** smoke-walk's Home leg (homeSaysNothingWrong) runs `tests/lib/homePhotoLeg.js`: with `/recurring/health` held 3 s
the wallpaper `<img>` is in the page under the greeting before the read answers, and with it held 6 s the rail draws by 5 s
with "Still loading" and fills in after. Red on main 2dbb35d (no `<img>`, the skeleton at 5 s), green on the branch.

**perf-app.** The photo now downloads before Home is ready, so the first CI run measured Home's first look on a phone at
381 KB against a 334 KB bar. The ~47 KB is the photo. perf-app now leaves the wallpaper's own address out of `firstKB` and
prints it beside it (`+ photo 48 KB`): the bar is the code, fonts and reads the first look waits for. Measured on one machine:
main 332 KB, branch 333 KB plus the photo. Phone usable: main 4,633 ms, branch 4,643 ms. To confirm with Jonathan.

**The staging walk found the photo second on a cold cache.** On staging (fd6a41b) the greeting drew at about 1.1 s and
the photo began to fade in some 200 ms later. The photo's address rode in the shell's bundle, which answers last of the
boot's bundles (1.0 to 1.5 s against 0.5 to 0.7 s for the first). The greeting waited for that bundle, up to the 800 ms
cap, and the photo only started downloading as the greeting drew. The address now rides in the first bundle
(`BOOT_BUNDLE`), and the photo starts downloading as soon as that answers. `homePhotoLeg.js` §shell holds the shell's
bundle 2.5 s and checks that the photo is in the page in the frame the greeting first draws: red on main's build
(`{"img":false}`), green with the fix.
