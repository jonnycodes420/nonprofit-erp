# WINTER-DRIVE · An archived giving page is still on file (2026-12-27)

**Why.** `staging/atlas` on fe95029 read 15 of 16: "How much is left on Winter Drive?" got "I can't find a goal called Winter
Drive". FIX-92 did not cause it. The nightly walk had archived the page on staging on 26 Dec, between the two builds, and no
build landed in between to notice. Names were looked up among pages that aren't archived, while Fundraising goes on showing
an archived page with its gifts, so Steward denied something the app shows.

**What.** `campaignAsk.js`: with no campaign, fund or other page by that name, an archived page asked for by its whole name is
answered, and said to be archived. A page that isn't archived always comes first, and a loose match never brings an archived one back.

**Test.** `tests/atlas28-ground-truth.test.js` §2b archives the page and runs the staging check itself: red before, green after.
The check was not changed.

**Found by CI.** `real-shaped` §F70 failed once and passed on its retry. It read every download's compressed bytes as text, and
bytes that happen to spell "$3M" looked like an unconfirmed gift leaking. It also meant a real leak inside the zip was invisible. It
now opens a zip or PDF and reads what is inside; `gifts.csv` may list the gift only on a row marked "Gift waiting to confirm".

`give3-pages` §10 stopped three times that evening on two branches ("Target.createTarget: Not supported", then "browser has been
closed"). It presses Give and closed the tab while it was still on its way to checkout. With CI's exact Chromium
(149.0.7827.55) that hangs the close in 10 of 296 tries, and in none of 498 when the tab arrives first, so it now waits to arrive. A
newer Chromium never showed it. Keeping a second tab open was tried first and changed nothing.

`gift-summary` (§room, §store) went red on main and on this PR that night. The kept ranks treat a write as new until every
transaction open beside it has ended, so a suite sharing the Postgres made a look re-read people nothing had changed. The answer was
right; the count of work was not. With a transaction held open on purpose it failed the same 5 checks as main; the test now waits for
what was open to end before those looks, and passes with the transactions still coming. Only the test changed.
