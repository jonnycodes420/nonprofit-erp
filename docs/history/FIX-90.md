# FIX-90 · After any change the screen is right, and a refusal says why (2026-12-24)

**Why.** The fleet's morning report of 24 Dec on 62d68818, which already had FIX-87.

1. **Nothing stays old after a change.** Eleven screens, three causes:
   - *A late row was marked as seen.* `changes.js` took every table that moved within 1.5 s of a press as covered by the
     press's own re-read. The worker finishes after that re-read, so its rows were announced to nobody. The marks are read
     the moment the write lands now, before any screen reads, and only what they hold then is covered.
   - *A screen read once.* Planned gifts, custom fields, events, relationships, a journey's steps, who the board pack goes to.
   - *Work outside the queue.* Data Health's re-check runs in the web process, and "pending" counted only the queue.
   **Why FIX-87's census passed.** It asked whether each removing route names a table some screen hears. Every one of these
   did. It never asked the screen, never asked about additions or changes, and a local worker is too quick to show a late
   row. §P of `tests/stale2.test.js` makes the change, compares the page with its own reload line for line, in front and
   behind another window, and writes a row late on purpose. `live-reads.js` names journeys, the board pack and planned gifts.
2. **Why it wasn't sent.** One line stood for email off, no mail service, a blocked address, a person who asked not to be
   mailed and a busy mail service. `server/core/whyNotSent.js` is the one place that says which. Only a busy mail service says to try again.
   A stranger starting a fundraiser is told only that the organization isn't sending email now, never the staff's reason.
3. **A membership's confirmation** is drawn by the giving confirmation's own rows. Both pages keep asking until the number to
   quote is there. A gift's page used to stop once the gift landed, before its receipt was numbered.
4. **One word for no fund**, `NO_FUND_LABEL`, in the twelve places that had their own. The fee line is `giftFooting.js` `feeLine`.
5. **Pledges in Reports.** The import was right and the report had them. The chip said "Pledges still owed", the report says
   "Pledges outstanding", and typing "pledges" answered "I couldn't read that". One name now, and the plain words open it.
6. **Small ones.** Spaces are refused as a name in `fieldCaps.js`, for every route. A date before 1970 or over a year ahead is
   asked about by the server, so every door asks; a gap over five years is no rhythm. **Giving strength 70 → 58:** the stored
   score was old. The address isn't in it, but any edit re-ranked that one person against today's givers while everyone else
   kept the last full pass. A person's rank now moves only when their own giving does, or on the full pass.

**Two good ways, and the one taken.** An old date is asked about, not refused: a real gift from 1962 can be typed.

**What CI caught.** Telling the profile about late rows made its two status reads leave together, so a person just merged away
was asked for twice (`flows1` §6). One status read per person is out at a time now, and what asks meanwhile shares the next.

**Found, not fixed.** A pledge sheet with both "Pledge Date" and "Due Date" takes Pledge Date as the due date and keeps Due
Date as a custom field, so the pledge reads as overdue (`shared/sheetRead/columns.js`, which FIX-89 has open). Next brief.
