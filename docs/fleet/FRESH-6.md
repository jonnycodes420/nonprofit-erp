# FRESH-6 · For the fleet

**Surfaces changed:** Reports (every standard and saved report: switching between them, and a paged report's range
and page). Reports' own tab reports (Giving summary, LYBUNT, Top donors and the others drawn on the Reports page) when
the period or a filter changes. The Donors list (pinned view tabs All, Mine, No owner and saved views; column sorts;
pages). A person's record: the Activity tab's first load, Add a task, Add a note, Log a conversation, Room to give in
the engagement card. The sidebar Tasks count.

**Clicks to try for the next three nights:**
1. **(Read only, Harborlight.)** Reports → Acknowledgment backlog → Monthly givers and status → First-time donors
   this year → Monthly givers and status, three times round. Right: under each new heading the card says "Running…"
   until that report's own rows appear; no frame shows the previous report's rows, and the Monthly table has no row
   from First-time (no $400 row at the top).
2. **(Read only.)** Reports → Acknowledgment backlog → Next page → then Monthly givers. Right: Monthly opens on its own
   first page, not the backlog's page number.
3. **(Read only.)** Donors → click the tabs No owner, Mine, All in turn, then click the Donor column header twice.
   Right: between each click and its answer the list shows its loading state; never the last tab's rows, never the
   old order. Off the path: type a name into the search box; the loaded rows narrow as you type (that is kept on
   purpose), then the server's answer replaces them.
4. **(Read only.)** Open five people's records from the Donors list. Right: the Activity tab says "Reading
   <name>'s record…" for a moment and then shows Coming up and the months; it is never an empty pane.
5. **(Needs a write: org_stagewalk.)** A record → Add a task (default date, a week out) → Create Task. Right: it is in
   Coming up within a second, and the tab counts move. The sidebar Tasks count does **not** move (it counts tasks due
   today or overdue). Then on Tasks → Upcoming, open it and Delete: the sidebar count stays where it was.
6. **(Needs a write: org_stagewalk.)** Add a task due **today** → the sidebar count goes up by one; delete it at
   once → the count comes back down and stays there (wait 5 s).
7. **(Needs a write: org_stagewalk.)** A record → Add a note → Save the note. Right: the note is on the record within a
   second, before any reload. Then ⋯ → Delete on it, and Undo: it leaves and comes back.
8. **(Needs a write: org_stagewalk, a person with two gifts.)** Giving → delete a gift → Undo. Right: Room to give in
   the engagement card changes after the delete and changes back after the Undo, each within a second or two.
9. **(Needs a write: org_stagewalk.)** Conversations → ⋯ → Delete on the latest call. Right: the header's Last contact
   moves to the previous contact on the same read (this one is still OPEN: not reproduced on stagewalk).

**What could have broken nearby:** every screen that reads through `lib/liveRead.js` (Communications' Recent sends and
Sent, a campaign's people, Thank-you drafts, a journey's Turn on, an audience view): a change of what it shows now
shows "loading" briefly instead of the old list. Saved dashboards and Your dashboard (they open reports). The Donors
list's search narrowing, its "Updating…" line and its paging. Everything that makes a task (Insights cards, Home's five,
Plan a follow-up, a pledge reminder, the Tasks page): each now shows on an open record at the answer.
