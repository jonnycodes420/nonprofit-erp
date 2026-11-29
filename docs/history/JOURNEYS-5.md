## JOURNEYS-5 · Ready-made journeys, year-end statements with hours, and a gift left unfinished (2026-11-28)

From Jarvis's competitor report (Fri 27 Nov: quick wins 5, 11, 12 and the campaign page). Four items, one PR.

- **Three journeys ready to use.** New donor welcome, First gift thank-you by amount and Bring back a lapsed donor are
  presets marked `lifecycle`, shown as "Ready to use" under "Create a journey". Each arrives off. Email steps draft from
  the org's own saved copy of an EMAIL-1 starter (first_gift_welcome, thank_you, impact_report, event_invitation),
  signed by whoever made the journey; every other step is a task. The by-amount journey is one journey with three
  steps, each carrying a `giftBand`; the engine keeps the one the gift is in (`server/outreach/journeyBands.js`), so a
  $300 first gift gets the call and nothing else. The lapsed ask names the last gift ("Ask for $250, what they gave
  last time", lastGift.js). "Turn it on" now opens a confirm built from GET /journeys/:id/turn-on: who is in it, what
  starts it, and each step's day, kind (draft or task) and whose Thread it lands on. Before this it was one click.
  Person-kind thank-you words (thanks_first) were considered and not used: FIX-30 keeps person_* templates out of
  journey drafts.
- **Volunteer hours on a statement.** "Include volunteer hours", off by default, on the person's and the household's
  year-end statement: one sentence under the tax lines from the record's own `volunteer-hours` figure. COMMS-2's "Your
  year with us" printed hours by default; it now keeps only events, so a statement made without the tick has no hours.
- **A gift left unfinished becomes a step for a person.** The hourly `giftStartSteps` job opens one task per start
  open for a day whose email is a person on file (`tasks.gift_start_id`, unique per org). The Thread row reads "Started
  a $100 gift on the Year-End page and didn't finish yesterday. Next: send the drafted note, or dismiss it.", and "Read
  the note" opens the Fundraising list's own note dialog, now with Dismiss. Nothing sends on its own. Help already said
  "Nothing is sent until a person presses Send" and claimed no recovery; it was not regenerated because
  `support/buildIndex.mjs` crashes on main since HONEST-2 (connections.js no longer exports CONNECTIONS).
- **A campaign's page.** Top donors (`campaign-donors` rows), new donors (`appeal-why` part `newcomers`) and three
  one-click files (`/figures/:source/export.csv`), on one grid under the thermometer. No new figure.
- Tests: `journeys4-triggers` §5 (14) and `comms2-statement-total` §7 (5). Planted and seen red: the band filter off
  (§5 by amount, and the $40 draft), the sweep marking the note sent (§5 nothing reached the send path), hours added to
  the deductible (§7 tax figures, $312.39 against $270.39).
