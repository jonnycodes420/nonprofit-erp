# WINTER-DRIVE · An archived giving page is still on file (2026-12-27)

**Why.** `staging/atlas` on fe95029 read 15 of 16: "How much is left on Winter Drive?" got "I can't find a goal called Winter
Drive". FIX-92 did not cause it. The nightly walk had archived the page on staging on 26 Dec, between the two builds, and no
build landed in between to notice. Names were looked up among pages that aren't archived, while Fundraising goes on showing
an archived page with its gifts, so Steward denied something the app shows.

**What.** `campaignAsk.js`: with no campaign, fund or other page by that name, an archived page asked for by its whole name is
answered, and said to be archived. A page that isn't archived always comes first, and a loose match never brings an archived one back.

**Test.** `tests/atlas28-ground-truth.test.js` §2b archives the page and runs the staging check itself: red before, green after.
The check was not changed.
