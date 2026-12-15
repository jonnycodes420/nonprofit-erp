# For the fleet: how to walk staging

One file per build, `docs/fleet/<BRIEF>.md`: what changed, the clicks to try, what could have broken nearby.

## The standing rule: know which build you are walking (STAGE-4)

Staging takes every green merge until **1:00 AM ET**, holds still from **1:00 to 3:15 AM**, then catches up. So a build can land while you walk.

1. **Read `/health` on the staging API at the start of the walk and again at the start of every segment.** Write down `buildSha` and the time. Also read `<meta name="build-sha">` on https://staging.stewardapp.dev: a marketing-only merge can move the frontend alone.
2. **If the SHA changed, note the time and both SHAs in the report**, then find what landed: the merges between the two SHAs on GitHub (`compare/<old>...<new>`), and each one's `docs/fleet/<BRIEF>.md`. /ops's Ship card lists the same under "Landed during the walk".
3. **Run the new build's fleet checks that same night**, from its file. Reload the app first, so you are on the new frontend.
4. **Call an item fixed only if it failed on the old SHA and passes on the new one.** Write both SHAs beside it. If you never saw it fail on the old SHA, the verdict is "passes on <new SHA>", not "fixed".
5. A failure seen while staging was restarting (a 502, a page that would not load) is tried again on the new SHA before it is written down as a FAIL.

## A build's file

Surfaces changed, the exact steps and what is right, at least one step off the happy path, what could have broken nearby, and which checks need a write (org_stagewalk, never Harborlight). Give each check an ID at the start of its line, `<BRIEF>-F1`, so a report's verdict reaches /ops. No secrets, no customer names: the repo is public.
