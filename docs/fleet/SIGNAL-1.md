# SIGNAL-1 · For the fleet

This build changed CI and its reports, not the product screens, with two exceptions: a person's
page in Donors and the plan panel in Major Gifts no longer log an error when you leave mid-load.

**Surfaces changed**
- Donors: opening a person, then leaving before their record loads.
- Major Gifts: a person's plan panel, left before it loads.
- (Not a screen) the `test` check on every pull request, its merge report comment, and the
  `load` issues the nightly load run opens.

**Clicks to try for the next three nights**
1. Donors → click a person → while "Loading this person…" shows, click Home in the rail at once.
   Right: Home opens and the browser console shows no red error. Then go back to Donors and
   open the same person. Right: the record loads in full.
2. Donors → open a person with a plan of care → Major Gifts tab → leave for Reports before the
   plan shows. Right: no red console error. Come back: the plan shows. (Needs a write: run in
   org_stagewalk if you add a plan.)
3. Off the happy path: Donors → type a name that matches nobody in the search → clear it → open
   the first person, and press Back twice quickly. Right: no error banner, no blank screen.

**What could have broken nearby**
- Anything else that opens a person from a list: Cmd+K search, Top 100, a Group's members, the
  Thread. They share the person read in Donors.jsx.
- A real failed read must still say so. If the server is down, opening a person should show
  "Loading this person…", retry twice, then offer Try again (FIX-45). Only a read cut off by
  leaving is quiet now.

**Needs a write**
- Click 2 only if you create a plan of care: org_stagewalk, never Harborlight.
