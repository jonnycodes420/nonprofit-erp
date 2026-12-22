# FIX-77 · The records answer what she asks

**Why.** The rest of Jarvis's fleet report for the night of 20 to 21 Dec 2026 (builds 311b7a7b, d0065f2e, 52fc2fc2), after
FIX-74, FIX-75 and FIX-76 took theirs. Each item was reproduced on staging (68f0a5df) as the walker before it was built. Items 1,
4 and 5+6 were built in their own worktrees (port blocks 6830, 6850, 6870) and merged in; items 2 and 3 by the lead.

1. **The migration sheet can be signed.** The walk org's DonorPerfect move compared Steward ($2,309,001.30) only with the old
   system's report ($116,144.52), which covered different gifts than the files. So 16 lines refused, 2,034 later edits read as
   "Changed since signed", and nothing could be signed. Now the first Totals line compares Steward with what the files
   imported, footed by the same parts. Edits since the import are their own line ("N gifts edited in Steward since the
   import"), and each line says whether it can be signed, why, and what fixes it. Sign off waits only for an import still
   running or a "What you imported" line that doesn't foot. It records the typed name and title, the signed-in user and the
   time. The sheet stays frozen while gifts, files, reports and counts match what was signed. A line that can't foot is signed
   as "Not signed", never as if it footed.
2. **Atlas briefs on planned giving.** AI off, "Brief me on planned giving" said "I couldn't find planned giving … Add them
   first". AI on, the model asked what planned giving meant. The fleet's "for our in" came from the staging question "Give me a
   briefing on planned giving for our board: what it is …": `shared/atlas.js`'s about-reader runs case-insensitive, so its
   NAME pattern took "planned giving for our" (backing off "board:") as a person, and `not_found` printed it. Now planned giving
   is a briefing topic (the Home card, each expectancy and its stage, the open conversations and the next step, and what Steward
   can't see). A topic ends at its colon, "for our board" names no one, a name never ends in a function word, and a planned
   giving briefing is read in code before the model (`firstReaders`), which has no tool for it. Other topics go the
   usual way, so a spent AI budget still says its sentence first (`atlas-agent-ground`).
3. **Atlas keeps the list it just gave.** Wave 14's "Name the sixth one." after 55 people answered from a fresh look-up of 26.
   On staging, "the first three" after 1,583 lapsed donors carried a look-up of 50 ("50 people, 47 more in the list"). The
   readers for these shapes existed but ran after the agent. `listFollow.js` reads a place on the list, its head, or its
   people in one city in code before any model, on the list as it was given and in its order, past the ten names shown. With
   no list in the conversation, a place or a head says so. "Only the ones in Lexington" with no list is a fresh
   question about everyone. Waves 27 and 44, and staging's history, showed the footer class wider: "the top 5
   donors this month" sat over "41 people, 36 more". An agent answer that names a ranking's head now carries it, and the footer
   reads "The top 5 of 41 people".
4. **The bell rings for money events.** Nothing turned a gift, a refund, a declined card or an import into a bell line, and
   there was no per-person switch. The bell now reads each event from the record it lives on (`shared/numbers/bellMoney.js`,
   `server/core/bell.js`), so nothing new is stored: a gift at or over the org's big-gift size (`call_gift_floor_cents`), a
   refund, a declined monthly card, and an import done or undone. Each opens its record, and Settings > Notifications turns each
   kind on or off per person (`users.bell_prefs`). Nothing emails.
5. **Search finds a gift by receipt number.** "2026-01105" was read as words, and the receipt check only took a bare number.
   It is now matched exactly through search's one receipts clause. Amount search already worked and was not rebuilt.
6. **The records say what happened.** Your Data shows Privacy's own erasure count and links its records. Each import commit
   (the four commit paths) gets one plain audit entry naming the file and its counts, written by the middleware's row
   (`req.audit`, or its insert for a spreadsheet job that finishes after its request).

**Three shapes.** The walk org (a big moved file, thousands of later edits), a tiny org (one erased person, one planned gift)
and a $3M org (the $2,500,145 gift found by amount and receipt, a top-50 list of 2,823).

**What was learned.**
- A case-insensitive name pattern reads any words as a name. Trim function words from a name before saying it.
- A follow-up must be read before the agent, or AI on answers it with a new search. That is the same lesson as FIX-76 item 6.
- Editing code while `npm run affected` runs reds it, because server modules load lazily and new routes don't exist yet.
