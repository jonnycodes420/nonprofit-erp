# For the fleet: how to walk staging

One file per build, `docs/fleet/<BRIEF>.md`: what changed, the clicks to try, what could have broken nearby.

## The standing rule: know which build you are walking (STAGE-4)

Staging takes every green merge until **1:00 AM ET**, holds still from **1:00 to 3:15 AM**, then catches up. So a build can land while you walk.

1. **Read `/health` on the staging API at the start of the walk and again at the start of every segment.** Write down `buildSha` and the time. Also read `<meta name="build-sha">` on https://staging.stewardapp.dev: a marketing-only merge can move the frontend alone.
2. **If the SHA changed, note the time and both SHAs in the report**, then find what landed: the merges between the two SHAs on GitHub (`compare/<old>...<new>`), and each one's `docs/fleet/<BRIEF>.md`. /ops's Ship card lists the same under "Landed during the walk".
3. **Run the new build's fleet checks that same night**, from its file. Reload the app first, so you are on the new frontend.
4. **Call an item fixed only if it failed on the old SHA and passes on the new one.** Write both SHAs beside it. If you never saw it fail on the old SHA, the verdict is "passes on <new SHA>", not "fixed".
5. A failure seen while staging was restarting (a 502, a page that would not load) is tried again on the new SHA before it is written down as a FAIL.

## The standing rule: post the report when the walk ends (SHIP-2)

At the end of every walk, post the report to https://www.stewardapp.dev/fleet/report with the fleet
key (or let the runner post it: `docs/needs-jonathan/SHIP-2.md`), for the commit staging served
while you walked. It lands on /ops's Ship card for that commit and on the board, as an import
does. Check the commit and the counts it reads back, and fix or re-post anything in "not read".
Ship asks Jonathan for a reason before shipping a commit with no verdict or a FAIL, so a walk
that isn't posted holds him up. "Import a walk report" on /ops still works as a fallback.

## A build's file

Surfaces changed, the exact steps and what is right, at least one step off the happy path, what could have broken nearby, and which checks need a write (org_stagewalk, never Harborlight). Give each check an ID at the start of its line, `<BRIEF>-F1`, so a report's verdict reaches /ops. No secrets, no customer names: the repo is public.

## Which fleet files need somebody who isn't an admin (28 Dec 2026)

The walk's people are on staging after every merge (`docs/decisions/staging.md`, "The walk's people"). Sign in as them in a separate window, with the Walk Account's password. When you have a staff window open, repeat these files as staff.

- **Staff (Walk Officer), 54 files besides FIX-135:** ACCESS-4 (with and without Major Gifts), AGENT-6, AGREE-1, APPEAR-1, ATLAS-11, 14, 15, 16, 17, 18, 19, 20, 22 and 29, AUDIT-3, BILL-1, BOOKS-1, BUILDER-2B, BUILDER-3, CONNECT-3, 4 and 5, DATA-1, FIX-61, 62, 63, 64, 66 and 118, GATE-1, GUARD-1, HONEST-7, 8, 9, 10, 13 and 16, HOUSE-2, MEMBERS-3, MIGRATE-1, MONEY-3 and 5, NUMBERS-13, ORDER-5, ORG-1, QUEUE-1, SAFE-4, 5 and 7, SETTINGS-1, SIGNALS-1, SQUARE-1, TRUST-3, YEAREND-1.
  - ATLAS-29 needs somebody who sees only their own people. The admin sets that for Walk Officer on Team, and the next merge sets it back. ACCESS-4's tick works the same way.
  - A few were walked in part as Harborlight's officer (FIX-72). That person's stored role is the older word `member`, not `staff`, and nothing may be written there, so it doesn't replace this one.
- **Viewer, 3 files:** CONTACT-1, FIX-101 F6 and FIX-102. The walker's Harborlight seat is a viewer.
- **Volunteer coordinator (Walk Coordinator), 1 file:** FIX-172.
- **Somebody in two organizations:** FIX-172. The walker is an admin at home and staff in the fixtures organization. If a check turns on two-step sign-in there, turn it off again before signing out, or the shared accounts are asked to set it up.

## The design check (every walk, from 18 Dec 2026)

A screen that works but looks unfinished is a FAIL. For every screen a build changed, and for any donor page you open, open the build's mockups (`_briefs/<BRIEF>-mockups/` or the PNGs Jonathan attaches) and check, at 1440 wide and on a phone:

1. **Pictures.** Home shows the org's own photo. No other screen gets a photo header unless Jonathan approved a mockup of that exact screen. Pages, emails and templates a donor sees always carry a real photo. Every page, email and template card has a real photo where the mockup has one. An empty slot, a flat color block or a text-only card where a picture belongs is a FAIL, and so is a photo header on any screen but Home that has no approved mockup (HUB-1).
2. **Matches the mockup.** Same sections in the same order, same tabs, same buttons. A missing section, tab or button is a FAIL; a small spacing difference is a note.
3. **Colors.** Only ink, white and cream, emerald (buttons and Live), brass, and in dark mode warm black and espresso. Any mint or pale green, any blue, any color from outside the brand is a FAIL.
4. **Words.** No placeholder text ("A sentence or two about why this matters"), no test codes or random letters in a name a person can see, nothing that reads like a developer wrote it. A FAIL if a director would be embarrassed to show it.
5. **Nothing broken.** Nothing clipped, cut off, overlapping or hidden under the Atlas button; every column that should scroll scrolls; no padlocks; every button works on the first click.
6. **Feels premium.** Would a director proud of her nonprofit show this page to her board? Say yes or no in one line, and why. "No" is a FAIL.
7. **Speed.** Time each main screen from click to usable. Over 2 seconds is a note; over 4 is a FAIL.

Report each as `<BRIEF>-D<n>` (D for design) with PASS, PARTLY or FAIL, a screenshot, and one line: what you see and what the mockup or rule says. Put the design results at the top of the verdict, next to the numbers.
