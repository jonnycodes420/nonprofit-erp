# ATLAS-16 · Every Atlas answer reads the app's own queues, in every phrasing and every mode

4 Dec 2026. Class 1 (one number, computed once). ATLAS-15 put the screens' counts behind `screenCount.js`, and the
fleet still saw 109 overdue tasks against the page's 75 by the end of the night.

- **Why 75 became 109.** Nothing changed in the data or the deploy. Only the wording changed. `screenCount` reads a
  fixed set of shapes ("How many tasks are overdue?"), and "…for me?", "Overdue tasks?" and "how many of my tasks…"
  missed them. They went on to POST /ask, and its query plan (AI on) or catalog (AI off) counted its own way: deleted
  people's tasks, and every gift with no thank-you. Reproduced on staging at a353a9b in the walk org.
- **The plan, not the words, decides.** `server/atlas/planBridge.js` reads what /ask *planned* before using its
  sentence. A count in a screen family (tasks, unthanked gifts, recurring, people/donors, LYBUNT) becomes that
  screen's step, run as the asker. A count in the family that no screen holds (tasks titled "call") is refused with
  "I can't count that the way your screens do yet." Both modes plan, so both land there. `screenCount` also reads
  more shapes, so the common ones never leave code.
- **Lapsed is LYBUNT.** A bare "lapsed" was the Donors list's rolling 12 months, which no fiscal-year screen shows
  (155 against the Fundraising page's 465). Now it is LYBUNT in the fiscal year, said so, and the rolling count is
  named after it. "Gave in 2025 but not 2026" answers the fiscal list first and then the calendar years, each named.
  ATLAS-6 §7/§9, ATLAS-15 §1 and the truth check (`surfacesAgree`) pinned the rolling read and now pin this one.
- **Goals.** Two campaigns matched "year-end" (one with no goal), so Atlas asked which. A goal question narrows to
  the campaigns with a goal, and the percent form ("what percent of the goal…") is read.
- **Recurring.** `recurring.csv` read the card table only. It reads `recurringPlans.PLANS` now
  (`server/org/recurringExport.js`). The waterfall read `recurring_change_log`, which only card plans write;
  `server/give/offlineMovement.js` adds offline starts and stops in the org's month.
- **Names and follow-ups.** `server/atlas/orgNames.js` matches a name by its key (no punctuation, no Inc/LLC/
  Foundation). One match briefs, two are offered. `server/atlas/periodFollow.js` counts and lists the gifts behind the
  last figure in its period and says the period.
- **Proven.** `tests/atlas16-every-path.test.js`: 16 of 22 red on main, 22 green here. With the bridge planted off,
  the AI-on legs answered "5 tasks match" against the page's 3. Seven fleet repros are `tests/fleet/W-1204-Atlas-01..07`.
