# FASTLANE-1 · For the fleet

**Invariant:** a change to the marketing site reaches staging within ten minutes of merge without
the battery, and a change that touches anything else still runs the full battery.

This build changed CI and the staging deploy, not a screen. Nothing in the app reads different.

## Surfaces changed
- **The marketing site on staging** (`/`, `/about`, `/how-we-help`, `/steward-way`, `/book`): a
  marketing-only merge now reaches staging minutes after merge, including between 11:30 PM and 3:15 AM ET.
- **/ops → Ship to customers**: after a marketing-only merge inside the overnight window, staging's
  frontend is on the new commit and web and worker are not, until the 3:15 AM release. The card says
  "Staging's parts are on different versions" and lists the commit under held builds ("Frontend deployed; web and worker
  held until 3:15 AM ET").

## Clicks to try for the next three nights
1. **The front door opens** (Harborlight is not needed; no sign-in). On staging open `/`, then the
   tabs Who we are, How we help, The Steward way, then Book a conversation. Each page has its words and
   photos, no "Something went wrong", and `/book` shows times and the form.
2. **Book without the organization** (off the happy path). On `/book` pick a time and leave
   Organization empty: the card does not submit and says what's missing. Fill it: it goes on.
3. **Ship after a night marketing merge** (read-only). Before 3:15 AM ET, if a marketing merge
   landed, /ops → Ship says staging's parts are on different versions and names the held commit. After the release, web,
   worker and frontend are on one commit and Ship offers it once the walk is green.
4. **Sign in still works** (org_stagewalk, needs a write only to the session). `/login` with the walk
   account lands on Home. `/login` is not in the marketing lane, so a change to it runs the battery.

## What could have broken nearby
- The staging deploy and its walk (`deploy-staging`, `staging-walk`): a full merge must still deploy
  web, worker and frontend and be held overnight.
- The tree check on main: a squash of a PR that ran the battery must still skip the battery on main.
- Ship's held-builds list reads the `staging/deploy` status this build now also writes for a
  frontend-only night deploy.

## Needs a write
- Check 4 (sign-in) runs in org_stagewalk. Checks 1 to 3 read only.
