## FASTLANE-1 · A marketing-site change reaches staging without the battery (2026-12-13)

LANDING-6 was a website change. It waited about 40 minutes for the battery and then sat behind the
overnight hold. The website can't move money, touch donor data or send mail, so the battery bought it
nothing. Jonathan wants to change the site the way you'd edit a website. Everything else keeps the gate.

What changed: `scripts/ci/change-lane.js` replaced the inline docs-only step in `tree-check` and says
docs, marketing or full. A marketing PR runs the guards, semgrep and a new `marketing` job (the real
client build, onboard4 and `scripts/ci/marketing-pages.js` opening five pages in Chromium). `test`
judges those three. `tree-already-passed.js` now reads the lane a trusted run took from its jobs, and a
marketing-lane run vouches only for a marketing or docs push. That also closed a quiet hole: before,
any successful run vouched for any push with the same tree, whatever the run had tested.

The brief said a marketing merge should not redeploy staging's Railway. But Ship's card on /ops only
offers Ship when staging's web, worker and frontend are on one commit, so a frontend-only deploy
would lock Ship until the next non-marketing merge. Jonathan chose to redeploy staging's backend as
usual (it's about three minutes, still well inside ten). Inside the overnight window a backend restart
would interrupt the walk, so there the frontend deploys alone and web and worker follow with the
3:15 AM release. Ship stays locked only during the night.

`git diff --name-only` without `--no-renames` reports only a rename's destination, so a server file
moved into `client/src/marketing/` would have read as marketing. The classifier counts both sides.

The proof merge (#728, c70eac32) found one more gap. It landed on fb0b81b5, another build's merge
whose own battery was still running on main. #728's queue run tested the one-word change on top of
fb0b81b5, so main trusted c70eac32's tree without the battery. The deploy turnstile made it wait for
fb0b81b5, but if fb0b81b5 had gone red, c70eac32 would have carried its untested code to staging.
Now a marketing or docs run is trusted only when main's run for the commit under the push passed.
