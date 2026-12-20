# FIX-71 · Find anyone, see every change, know when a big job runs

**Why.** The fleet's walk of 18 to 19 Dec 2026: an exact email found nobody, a $2,686 gift could not be searched, a deleted report
stayed in the sidebar, undoing 100,000 rows took 72 minutes in silence, a "Total" row became a person, a verification sheet said
$6,372,395.31 was not explained out of a $2,192,856.78 difference, and a phone edit left nothing in History.

1. **Search.** The email rule was right. It folded eight columns for every person and read two more tables for everyone who did
   not match: 900 ms for 30,000 people, and on a busy server the search ran out of time, which the box showed as "No matches".
   A person is now looked at closely only when every word typed is somewhere on their line, and a search that failed says so.
   Second emails and mobiles are searched too. An amount with no cents finds every amount shown as, or starting with, those dollars.
   The Trash uses the same rule; its own had been a plain match on the name.
2. **Stale screens.** 92 surfaces read their own data once and never listened. They are on `useLive` now, and the hard check
   `live-reads` (scripts/ci/live-reads.js) fails a component that shows people, gifts or tasks without it. What is left out, with
   a reason each, is in `live-reads-allowed.json`. The list is at the end.
3. **Big jobs.** The undo put each person back with one or two trips to the database. It now works in batches
   (`server/core/importPutBack.js`, `server/pledges/afterUndo.js`). A file over 5,000 rows is read on its own thread, so other
   people's pages are not held up. `server/imports/bigJobs.js` is the one answer to what is running, how far, and how long is left:
   Every screen asks it through `server/core/bigJobs.js`.
4. **Total rows.** One rule (`shared/totalRows.js`) for every reader. A name that only contains "total" is a person.
5. **The verification sheet.** Not explained was worked out apart from the lines above it. `foot()` now does the sum once: it can
   never be more than the difference, and when the parts contradict each other the sheet names the line and can't be signed.
6. **History.** The audit log leaves out a person's own details on purpose (it is kept seven years and can't be edited). So the old
   and new values go to `person_changes`, written by a trigger whoever makes the change, and an erasure deletes them. Found on the
   way: an erasure had left `donor_address_history` behind. It goes too.

**Worth keeping.** "No matches" and "the search failed" must never look the same: one sends her to add a duplicate. A trigger that
logs edits has to leave out the last update on the way to the Trash or into a merge, or the log points at somebody who is gone.

## The surfaces moved to useLive

- Data health: each line's count and its names
- Data health: the groups that may be one person
- Data health: merges that can be undone
- Data health: addresses to tidy
- Data health: couples written as one name
- Data health: pledges dated from the event's day
- Data health: names to tidy
- Data health: a person and their business
- Data health: families at one address
- Data health: an event's guests who may be one person
- Data health: people who moved
- Data health: emails to look at
- Data health: people with no way to reach them
- Drift: everyone drifting and the counts
- The profile's History: every change, who and when
- The profile's emails received
- Starter groups and how many each holds
- A group: its members, count and giving
- Groups: each group's count
- The profile's groups
- Calls to make: the gifts waiting for a thank-you call
- Started, not finished: gifts begun and not paid
- Recent changes: what can be undone
- Finance: the month-close list and its counts
- Finance: a fund's balance under its transactions
- Finance: funds that look alike
- A funder's grants, totals and documents
- Deposits: each deposit and its gifts
- Acknowledgments: the gifts waiting for a thank-you
- Average time from gift to thank-you
- How a campaign did, beside another
- Insights: what worked
- The profile's proposals, as every part of it reads them
- The Proposals panel on its own
- The profile's cultivation plan and its steps
- Major gifts: the tiles and stage counts
- The plan of care: touches done and planned
- The top donors still to be staged
- The profile's membership
- Memberships: members, the status counts, levels and the lapsed list
- The rows behind any number, and their foot
- The panel a number opens: its figure and first page
- Today's meetings and the ones to log
- Meetings by staff member
- A fundraiser's gifts and total
- Peer-to-peer: teams, fundraisers and what each raised
- Monthly givers with no plan linked
- Failed cards and what was recovered
- Recurring giving on the dashboard: what needs a look
- A saved report on screen: its rows and totals
- A survey's answers and counts
- Volunteers: the counts card
- Volunteers: the filtered list and its count
- Roster mode: the week and who can be placed
- Volunteers: the drafts waiting to be sent
- Volunteers who give
- A volunteer's panel: hours, shifts and notes
- A volunteer group's people and hours
- What changed: each import's readout
- Re-engage: who the Directory's filters hold
- Re-engage: who moved since yesterday
- An event's volunteer team
- The profile's "merged from" line
- Your dashboard: every tile's figure
- Settings: the receipts issued and voided
- Settings: the people marked staff or board
- Pinned answers: each one's number
- A journey: who its emails go to tomorrow
- Before your meeting: the facts
- A journey's batches that can be undone
- A campaign's progress to its goal
- Sequences and how many are enrolled
- A built-in dashboard: every tile
- Going out: who gets what in the next 7 days
- To confirm: the gifts read from mail and photos
- Tidy campaigns: drafts, look-alikes and their gifts
- Finance: Stripe's totals
- Grants: every deadline ahead
- A grant's deadlines, done and ahead
- A grant's documents
- A grant's reports and what was sent
- A funder's reports and sends
- A grant's checklist and how much is done
- A grant's conversations
- Restricted money: what is spent and what is left
- The profile's automatic emails line
- One shift, opened from elsewhere
- A shift's people and their reminders
- An event's ticket types and how many sold
- Home: whether there are pinned answers
- A campaign's plan and its steps
- The kiosk: who is here
- Home: the big import or undo card (new)

## What the staging walk found (20 Dec)

- **A failed read answered "nothing to do".** The release script caught every error from GitHub's comparison and called the
  merge "not newer". A 235-file merge passed Node's 1 MB limit for a command's output, so staging stayed two merges behind and
  the script said it was current. A catch may say "unknown"; it may not pick an answer.
- **A line with no author was read as hers.** The automatic move to Lapsed wrote a timeline line with no `created_by`, and Undo
  keeps anyone a person has touched since. Importing people who last gave years ago, then undoing, left up to 200 of them.
  The mover signs its line now (`system:stage-move`), and Undo knows the unsigned ones already on file.
- **A poll that waits for a new answer stops at the first failure.** Home's card asks again once a read settles, either way.
