# FRESH-6 · The first thing on screen is never the last thing that was there (29 Nov 2026)

**Why.** The fleet, walking staging with FRESH-5 live: switching reports showed the previous report's table under the
new heading (7 of 9 switches), with a stray First-time row at the top of the Monthly table; the Donors list showed the
old order or the previous view's rows first; Activity was blank on first load; a new task or note waited for the next
read; Room to give and the Tasks count kept old figures. FRESH-4 and FRESH-5 were about a write not reaching a screen.
This was a screen showing what it showed last when its key changed.

**Measured first (staging, the walker, org_stagewalk, real clicks, a recorder on every animation frame).**
- Acknowledgment backlog → Monthly givers: 3 of 3 switches drew the backlog's rows under the Monthly heading for 67 to 134 ms.
- The stray row: by read-only SQL on Harborlight, the person's monthly plan is $40 and the largest $150; the $400 row was
  First-time's, kept on screen.
- Activity drawn empty for 250 to 610 ms on 3 of 3 profiles. A task and a note on screen 885 / 821 ms after the click.
- Last contact after a call delete (364 ms) and the badge after a task delete (443 ms) were right on stagewalk.

**What changed.**
- **An answer belongs to the key that asked** (`lib/liveRead.js`). `useLiveRead` stores the key with the answer and
  returns nothing (loading) for a key with no answer of its own, even for the render before its read starts; a late
  answer for an old key is dropped. `useAnswerFor(key)` gives the same rule to a view that reads on its own: the report
  run (keyed by report and page) uses it. Reports' tab reports draw only the answer for this report at these settings.
  The rule is in ARCHITECTURE.md ("A view shows its own key").
- **The Donors list's rows answer one question** (`dirQuery`, built once for the read and the render). Another view,
  sort, filter or page shows loading. Typing in search still narrows the loaded rows (FIX-45); a column change keeps them.
- **A create shows at its answer** (`lib/justMade.js`). api.js hands every `POST /tasks` answer to the views that list
  tasks; the profile's Coming up takes it. A note or conversation saved on the profile goes on the record from the save.
- **Activity says it is reading** until the record's first read lands.
- **Small figures**: Room to give re-reads on a gift or pledge change; the Tasks badge keeps only its newest read.

**The guard.** `tests/stale2.test.js` §O (`tests/lib/fresh6Walk.js`): three reports twice round, three pinned views and
two sorts, two profiles, each frame by frame with the switch's read held back 450 ms; a task and a note within 1.5 s of
the click with the profile's re-reads held 2 s; the badge with the made read held 1.8 s; Room to give after a gift delete.

**What was learned.** A frame is the unit. A check after the answer lands passes while the person saw the old rows for
a tenth of a second on every switch; record every frame and hold the read back so the bad frame is long enough to see.
