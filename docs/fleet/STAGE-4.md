# STAGE-4 · For the fleet

**Invariant:** staging deploys every green merge until 1:00 AM ET and holds only from 1:00 to 3:15 AM; a build that lands after the fleet started is named in /ops and re-checked by the fleet from its `docs/fleet/` file.

**Surfaces changed:**
- /ops → Ship to customers (super-admins only): a new "Landed during the walk" list.
- When staging deploys. No screen a customer sees changed.
- `docs/fleet/README.md` is new: the standing rule for every walk. Read it first.

**Clicks to try for the next three nights:**
- **STAGE-4-F1** · Read `/health` on the staging API at the start of the walk and at every segment, and write down `buildSha` and the time. Right: a merge whose CI went green between 11:30 PM and 1:00 AM ET is on staging about ten minutes later, the same night. Wrong: it waits for 3:15 AM.
- **STAGE-4-F2** · Off the happy path: a merge whose CI goes green between 1:00 and 3:15 AM ET. Right: `/health` does not change until after 3:15 AM, and the merge's `staging/deploy` status on GitHub says "Held until 3:15 AM ET (overnight walk)". A marketing-only merge may move the frontend alone. If nothing merged in those hours, write "nothing merged", not PASS.
- **STAGE-4-F3** · If the SHA changed during the walk, run the new build's checks from its own fleet file and report both SHAs. Right: the report names the time, the old SHA and the new one.
- **STAGE-4-F4** · (Needs a super-admin: Jonathan or Jarvis.) Open /ops → Ship to customers the next morning. Right: "Landed during the walk" names each deploy between 11:30 PM and 7:30 AM ET with its time, and each fleet file link opens that file on GitHub. After a night with no deploys the list is not there.

**What could have broken nearby:**
- The rest of the Ship card: "Staging deploy held until", the walk's pill, and Ship itself, which stays off until staging's walk is green.
- The walk's status on a commit passes through one more pending step, "Live on staging; the walk is next".

**Needs a write:** none. Every check only reads.
