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
