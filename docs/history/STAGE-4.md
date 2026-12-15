## STAGE-4 · The hold starts at 1:00 AM, and what lands mid-walk is named (2026-12-15)

STAGE-3 held staging's deploys from 11:30 PM. On 14 Dec HONEST-12 merged at 12:27 AM ET, was held a minute later, and reached staging at 6:12 AM (GitHub's own statuses on e97d16ec), so it got one hour of fleet time. Jonathan: "I hate this dumb 11:30 rule."

Choices and why:
- **The window is 01:00-03:15.** A build merged in the evening gets the whole night. The price is that staging can move under a walk before 1:00, so the fleet now checks `/health` at every segment (`docs/fleet/README.md`).
- **The landing time is a status, "Live on staging", written once staging serves the commit.** The status that existed, "Deploying to staging", is when the deploy starts, minutes before the SHA changes. Older deploys fall back to it.
- **A deploy names the fleet file of every merge it carries**, from the diff since the deploy before it. PR titles are sentences now, so the build's name often isn't in them, and one deploy can carry several merges.
- **The list is the latest night, not what is waiting to ship**, so it is still there after Jonathan presses Ship in the morning.
