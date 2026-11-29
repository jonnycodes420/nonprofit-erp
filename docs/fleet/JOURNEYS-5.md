# JOURNEYS-5 · For the fleet

**Surfaces changed:** Journeys (a "Ready to use" row with New donor welcome, First gift thank-you by amount and Bring
back a lapsed donor; the "Turn it on" button now opens a confirm; a step for one size of gift shows "for a gift of …"
under its name). A person's record → Giving → Year-end statement ("Include volunteer hours", and the household
statement). Home → The Thread (a row for a gift started and not finished, with "Read the note"). The note dialog on
Fundraising → Money in → Started, not finished (now has Dismiss). Fundraising → Campaigns → a campaign's page (Top
donors, New donors, Reports).

**Clicks to try for the next three nights:**
1. **(Needs a write: org_stagewalk.)** Journeys → under "Ready to use" click **First gift thank-you by amount**. It opens
   off, with three steps: "Call to say thank you · for a gift of $250 or more", "Write a handwritten thank-you note ·
   for a gift of $100 to $249", "Send the thank-you email · for a gift under $100". Click **Turn it on**: a dialog says
   "Nobody is in it yet.", names the trigger ("they give for the first time"), lists each step with a date two days
   from today and where it lands (a step on the Thread, or a draft in Drafts to review), and ends "Nothing in it is sent
   without a person pressing Send." Press **Not yet**: the button still reads "Turn it on". Then Turn it on → confirm:
   the button reads "Turn it off".
2. **(Needs a write.)** Click **First gift thank-you by amount** in "Ready to use" a second time: "You already have this
   one" with Open and Make a copy, never a second silent copy.
3. **(Needs a write.)** Record a first gift of $40 for a new made-up person, then put them in the journey with "Apply to
   people who already qualify" (or wait for the gift's trigger). Their Thread step is "Send the thank-you email" and
   Communications → Drafts to review holds one draft for them; nothing is in the sent list. A $300 first gift gets only
   "Call to say thank you".
4. **(Needs a write.)** A person who has hours this year (Volunteers → Add hours) → their record → Giving → **Year-end
   statement** → tick **Include volunteer hours** → Make the statement: the preview ends "You also gave N hours of your
   time this year." and the total and tax-deductible lines read exactly as they do with the box unticked (make it again
   unticked: no hours line, same dollars). Off the happy path: tick it for someone with no hours: "No volunteer hours
   in 2026 on their record, so no hours line was added."
5. **(Read only, Harborlight.)** Fundraising → Campaigns → open a campaign with gifts: under the thermometer, "Top
   donors" (largest first; its count opens the donors drawer and matches the "N donors" figure above), "New donors"
   (its dollar figure opens the people whose first gift came through it) and "Reports" (three files; "Each donor and
   what they gave in all" downloads a CSV whose rows match Top donors).
6. **(Needs a write.)** On a giving page in org_stagewalk, choose $100, give the email of a person already on file,
   continue, and close the page. The next day (the sweep is hourly, after 24 hours) Home → The Thread shows that person:
   "Started a $100 gift on the <page> page and didn't finish", with **Read the note** where other rows have Done.
   **Read the note** → **Dismiss**: the row leaves the Thread and nothing is sent. An email that matches nobody on file
   appears only on Fundraising → Money in → Started, not finished.

**What could have broken nearby:** the other journey presets and "Create a journey" (the same preset list, now
filtered); journey previews on a person's rail (they read the same steps); every journey start (the engine now narrows
steps per person); Tasks (a new task kind with `gift_start_id`); the Fundraising "Started, not finished" list and its
note dialog; the year-end statement PDF for orgs with "Your year with us" on (hours left that section); Reissue on a
statement; the campaign page's thermometer and How did it do.

**Learned on the way (for the next build):**
- A new component that reads the server must read through `lib/liveRead.js` (`useLiveRead`) and name its surface in
  `client/src/lib/surfaces.js`. Otherwise stale2 §E2 fails on CI (`npm run affected` does not map to it). A role check
  reads the signed-in user from the session, not from `/me`.
- Home's Thread is HOME-8's one-line row (`home/threadCompact.jsx`), separate from the full Thread rows
  (`home/threadRows.jsx`). A step kind that must not be closed with a bare Done needs its action in both.
