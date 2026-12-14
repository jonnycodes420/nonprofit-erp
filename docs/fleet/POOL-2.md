# POOL-2 · For the fleet

**Surfaces changed:**
- **Every page's frame:** when a page's read is still "busy" after its one retry, or never reaches Steward, a notice
  reads **Steward is busy** (or **Steward couldn't be reached**) with **Try again**. While a page is opening the notice
  takes the page's place, so an empty list is never drawn for "busy". On a page already open it sits above the page.
- **Reports → Retention, Annual, SYBUNT, Three-year, Year over year, and the Giving summary:** right after a change, a
  slow report may show its last figures with a line "Updating: these figures are from <time>, and something has
  changed since. The new ones appear here in a moment.", then the new figures replace them by themselves.
- **Home:** opening Home holds at most five database connections for one browser tab, however many of its reads go at once (the browser sends an `X-Steward-Tab` id with every request).
- **`/health` → `pool.waits`:** each wait counter per minute beside its total, a `state` (warming, normal, people
  waited) and one sentence saying which counter is normal and which is a problem. `pool.perRequest.personPeak` (the most one tab's bundles held) is new.

**Clicks to try for the next three nights:**
1. **(Read only, Harborlight.)** Open `/health` twice, a minute or more apart. `pool.waits.perMinute.capWaits` is a
   number (not null) and `pool.waits.state` is `normal` unless `busyAnswers` or `checkoutTimeouts` moved in the last
   minute. A big `pool.waits.total.capWaits` alone is not an incident: report it only when `state` reads
   `people waited`.
2. **(Read only, Harborlight.)** Sign in, open Home, then at once click Donors, Finance and Settings → Audit log, one
   after another without waiting. Each page draws its rows, or the busy notice with Try again. Never "0 donors" or
   "No one here yet" while the Donors tab counts reads more than 0, never a blank dark Home, never a bare "Failed to
   fetch". If the notice shows, press **Try again**: the page draws its rows and the notice goes.
3. **(Needs a write: org_stagewalk.)** Reports → SYBUNT, note the People figure. Record a gift for someone who gave
   last year but not this year. Back to Reports → SYBUNT: either the figure already reads one fewer, or the Updating
   line shows with the old figure and within about 15 seconds the figure drops by one and the line goes, with no
   reload. Off the path: switch to Annual and back while the line shows; the answer still settles on the new figure.
4. **(Needs a write: org_stagewalk.)** Refund that gift (or Undo it). Reports → SYBUNT settles back to the first
   figure the same way.
5. **(Read only, Harborlight.)** Open a donor's profile, then Home, then the profile again, quickly. Every panel fills
   (no panel stuck on its skeleton past 10 seconds).

**What could have broken nearby:** every page reached through the shell (the notice wraps them all), the Home
bundles and the profile's two bundles (their reads now share five connections per tab; two tabs, or two people, never share), Home's Giving summary
card and the Dashboard's (they read the same stored Giving summary, which can carry the Updating note's field), the
nightly stored-report pass and the per-org summary refresh (the same store).

**Needs a write:** clicks 3 and 4 only, in org_stagewalk.
