# MAIN-FIX-PAGES-AND-SLOWED-NETWORK

Two things kept a version of main from being tested green.

**Three pages went a hair over their size limits.** Several merges crossed, each within the limit by
itself. `page-budget`, first load in KB, same container, main 5f87ece49, before and after:
Home 275.3 to 272 (limit 275), Donors 521.1 to 513.3 (520), page editor 305.5 to 302.3 (305), giving
page 133.5 both times (135). Small files that always load together are now one file
(`client/scripts/chunks.mjs`). No limit moved, no screen or sentence changed. Some other staff pages
load up to about 1 KB they do not use.

**The speed test hung, and it was the browser.** `perf-app` went red on "page.goto: Timeout 60000ms"
from 28 December, on 30 December twice in one run, with every script open and the servers answering in
4 ms. DevTools' slowed network in Chromium 149, the one CI uses, now and then holds every answer it has
already been given. Loading this build's pages with it: 42 of 4,980 visits stood still; with the slowing
off, 0 of 990; in Chromium 159, 2 of 1,800, so a newer browser is no cure. Sending the same conditions
again freed none of 15. Taking the slowing off freed 16 of 16, each page loaded within a second. Main's
own record of the network (`--log-net-log`) says the same: every answer had arrived and was read only
when the slowing ended.

`tests/lib/slowedNetwork.js` asks for that same proof. When nothing at all has arrived for eight seconds
and something is still open, it takes the slowing off. If most of them land within a second, the
visit measured the browser, so it is thrown away and made again, at most twice, under the same limits. If
they do not land, a page or a server really hangs, and the caller's own limit turns it red as before.
Four suites that slow the network for a time limit use it: perf-app, its seven pages, perf-giving and
pages1.
