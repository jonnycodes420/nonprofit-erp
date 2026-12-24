# FIX-88 (items 3 and 5) · One scale, and Atlas answers all the parts (2026-12-23)

**Why.** The fleet's morning report of 23 Dec. Items 1, 2 and 4 went in first (`docs/history/FIX-88.md`).

**Item 5, reproduced on staging (62d68818, the walk org).** Three questions, three different causes.
1. The full briefing got "Whose monthly gift?". `inContext/fixes.js` recurring() claims any text with a recurring word and
   a missed word anywhere in it: "everyone who **lapsed** … our **recurring** health". It now lets go of a question about every
   plan, and no fix reads a briefing. Behind it, yearEnd.js took the whole question for "year-end progress", and the briefing
   had no facet for the lifetime total, the top donors or a risk, and dropped what it didn't know without a word. A briefing
   whose parts she listed is read as one question before every single-part reader (`briefing.listed`), and an unknown part is
   named ("Not in this briefing: the weather").
2. "What is our biggest risk right now?" had no reader. `riskAsk.js`: money expected and late (Drift's At risk, pledges past due,
   recurring plans past due), each its screen's own figure, ranked by dollars and never added together. It ends on a person and
   a step, thank-you first, and says what Steward can't see. Drift's early signs are said and not counted, as Drift does.
3. "Who should I call today?" was right with AI off (FIX-84 fixed that path). With AI on the model answered it: it named three people
   whose gifts waited for thanks and said no gift did. Code answers it first now, in both modes.

**Item 3.** The list and the filter already read one computed word; the list hid it behind "Quiet" and "Not scored", the filter and
Groups called the scale Closeness, the profile left the word off an empty record, and two sentences said "Distant", a band no screen
shows. All read `CLOSENESS` in shared/engagementWeights.js, named Engagement. The stored key and the address (`closeness`) are
unchanged, so saved views, groups and links still work. The export's column was titled Closeness and printed "On_track".
Room to give was a sort with no column: whatever the list is sorted by from that menu is on the list now.

**A check that couldn't fail.** The first test of "Who should I call today?" passed on main: earlier failed looks stop the agent being
asked, so code answered. It also asserts now that code claims the question before any model, which is red on main.

**The red CI run that wasn't this change (#917, run 51503342267, shard 5).** reports-speed1-stored, 7 s on main, was stopped at 300 s.
ids1-new-ids, three suites earlier, boots server.js in its own process and ended with process.exit while that server's queue held a
donor's scores job. The row stayed "running" until the ten-minute reaper, and every write in every later suite waited its full 30 s
for the queue to empty. Before: 8 runs of 8 left a job behind. After: 0 of 12. `closeDb()` in tests/helpers.js, which all 26 such
suites end with, now stops the queue as a deploy does. The day before, comms2-statement-total and numbers9-agree stalled on another
branch right after the same suite. menu-deletes stalled that day too, in another shard, and its cause was not looked into.

**The second red run (51515662703), also not this change: the day of the week.** On Thursday 24 Dec, morning-email and
thread2-links found Home's five a person short, on main's code too: a gift "three days back" is inside the week from Thursday on.
#919 fixed both on main the same night, and this build takes its version. It adds one thing: morning-email waits for the scores job
before it counts writes, so "following every link wrote nothing" can't blame a link for a score.

**The third red run (51525360494) was a real bug in the search box.** list3-gaps timed out once and passed on its retry. The top bar's
box is a stand-in until the search's code loads (PHOTO-1, #906); the real box put the caret after what was typed in a `useEffect`, and
on a slow machine a letter typed first ended up behind it: "Marlowe" read "Mrlowea" and found nobody. 22 of 90 tries on a slowed
processor, 0 of 90 with `useLayoutEffect`. The new check makes the swap take 30 ms, because on a fast machine the gap never opens:
without that it passed on the unfixed build.
