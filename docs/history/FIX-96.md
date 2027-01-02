## FIX-96 · Opening a donor stays quick with forty people working at once (2026-12-28)

**Why.** Opening one donor sent 265 statements to the database (201 for the first screen, 64 below it). About half came back
empty, and a quarter asked about the whole organization, again, on every open. With forty people at work a whole open took
over two seconds at p95. The wall was the web server's one thread, handing out and reading back small answers, not the
number of connections. The nightly load run was red from 22 to 26 December and green on the 27th on the same code: Donors
counts and Gifts by fund sat on their 500 ms limit at 30,000 people, and GitHub lends a different machine each night.

**Built.**
1. `server/core/personHas.js`. One statement per open asks which of 33 kinds of row this person has. A read whose kind they
   have none of is not sent. Each product registers its own check beside its reader; Core names no product's table. The check
   names the organization and the person and nothing else, lives for one request, and if it fails every read runs.
2. `server/orgs/orgFacts.js`. Facts about the whole organization (the start day, the giving levels, the settings row, custom
   fields, mail types, Insights' mark) are kept until a table they read changes, by the change log `orgSummary.js` already
   had. The log is asked once per open. No timer. `server/auth/whoAsks.js` asks who is asking once per request and never keeps it.
3. `isValidTimezone` remembers the names it has checked (1,000 at most), and the sign-in check's key is prepared once at boot.
4. The second request asks for `/journeys/pick` (names, steps, state) in place of the whole Journeys page. The email series,
   the campaigns and the organization's receipt setting are read when the Giving tab opens, which says "Loading" and never
   "none" until they arrive.
5. The Donors counts, Gifts by fund and the status list name the organization in each join, and count a page's gifts and their
   total in one pass.
6. The nightly tries forty people for three minutes after the twenty, says what machine it had, and a red night's issue
   carries the misses, their limits and the night before's numbers.

**Trap.** Insights' freshness mark must move with the answer it describes. In a trial it was held on a timer while the stored
answer moved on, and every open then read the whole organization's answer: twice as slow as before. The mark is an org fact
now, so the same change that makes the answer stale makes the mark new.

**Trap.** A household's members are read through the person, so a guest check on the person alone is too narrow for somebody
in a household. `requestMoves.js` skips the guest read only when they have no guest row and no household.

**Seen red.** Against main, the statement budget (265). Planted: a check that can never say yes for one kind (the gift in
their honor vanishes); the change log not looked at (the setting, field and mail type are stale); a users row kept between
requests (a removed permission still answers); a check kept from one open to the next (the first pledge is missing).

**Found by the separate review.** The count behind "has there ever been a thread" was kept for staff who see only the people
assigned to them, though a household changing hands changes it and the read didn't name households. It is read live for them now,
`orgFacts.js` refuses to keep any read narrowed to who is assigned, and the test opens a donor's page as somebody like that
(red before: `/threads` answered 500 on every page).

The first run on GitHub was fast enough and still red: the forty's ten sign-ins used up the limiter's twenty, so the 100,000-row
import after it was refused. The forty now uses the twenty's sign-ins. No limit moved.

**Found by a red CI run, and on main too.** A pledge recorded from an Atlas card could lose its Undo. The step that runs after a
save marks a waiting line whose pledge is on file, and when it got there before the tap marked its own card it read the tap's
pledge as somebody else's: "Already recorded", nothing to undo. A gift was told apart by its key and a pledge had none. The tap's
pledge now carries its card's key, as a gift's does. The key counts only when
her yes to that card is on file. `atlas-negative-never-writes` §5 makes that order happen every time.

**The night of Jan 1, 2027 (issue 1222).** Red at twenty people (a donor's page p95 1,079 ms) and at forty. FIX-301 had added what
stock and goods are called to the mark that says Insights are still true, and the read put every gift in the organization in order
to say it, on disk in the biggest one. Only gifts of stock or goods are put in order now; the mark is the same text. At 180,000
gifts: 196 ms before, 118 after, 65 before FIX-301. Forty people on one machine: a donor's page p95 585 ms before, 548 after, 531
before FIX-301. That night was three times slower than the one two nights earlier and no run here was, so this is a cause found,
not shown to be the whole of it. `fix96Page.js` fails if the sort comes back.

**The night of Jan 2, 2027 (issue 1270).** Opening a donor was back inside its limit (p95 932 ms with forty people; 1,594 the night
before). The Donors list was over (1,105 ms, limit 1,000) on a machine measured 1.6 to 2.5 times slower than usual. The list reads
each person's Drift answer kept for the day and saves none itself (LIST-2), so until something else had kept them every look read
every gift of the fifty people on it and worked each rhythm out on the web server's one thread. Production's job keeps them within
fifteen minutes of the day's turn; the load test runs no such job, so it paid on every look. The list now asks the worker for the same
job, once (`server/donors/driftAsk.js`), and the median every rhythm takes is five times quicker. Forty people on one machine, the
same mix: the list's p95 290 ms before, 237 after. Gifts by fund (563 ms, limit 500) has no slow part of its own: 130 ms here at
30,000 people. The 100,000-row import ran past its 120 seconds on that machine and is unchanged by this.
