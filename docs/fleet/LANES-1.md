# LANES-1 · For the fleet

**The rule, said once:** a pull request that stays inside Programs, Outreach or Atlas runs that product's tests and Core's
contract; everything else, and every merge to main, runs the whole battery.

**Surfaces changed:** **Tasks → Select**: Reassign, Move, Mark done and Delete are off until a task is ticked, and say "Tick a
task first". The rest is how changes are tested, not what a person sees. One What's new entry was added.

**Clicks to try for the next three nights:**
1. Open **What's new** from the top bar. Right: the newest entries include "Small fixes can reach you sooner".
2. Open every tab under Events, Grants and Volunteers once. Right: each draws, with no error (a lane's walk opens these).
3. **(Needs a write: org_stagewalk.)** Tasks → **Select**, tick nothing. Right: the bar says "0 selected" and Move, Mark done and
   Delete are dimmed. Tick one, press **Move**. Right: it moves, with Undo. Untick it first and they dim again.
4. **Off the happy path:** in two tabs, sign out in one and then press any button on Volunteers in the other. Right: the
   sign-in page, not a blank screen.

**For Jarvis:** every merged PR's CI run names its lane in the `tree-check` summary and in the plan job's name (`plan (full)`
or `plan (product:programs)`). Check that each merged PR names one, and that main's run for a product-lane merge is named
`plan (full)`.

**What could have broken nearby:** a merge whose staging deploy never starts; a main run that skipped its battery after a
product-lane PR; a test missing from a battery.

**Needs a write (org_stagewalk, not Harborlight):** click 3.
