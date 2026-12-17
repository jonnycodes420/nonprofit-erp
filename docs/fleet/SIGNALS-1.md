# SIGNALS-1 · For the fleet

**Needs a write:** all of 1 to 6. Do them in org_stagewalk only, on a made-up person, never Harborlight. 7 and 8 only read.

## Surfaces changed
- A person's page, Activity: new lines (card declined, email opened, survey answered, thanked, membership lapsed, grant
  awarded, imported, merged, deceased), and an "Open the ..." link under a line. Hours read "Volunteered 3 hours".
- Atlas: "What's new with ...?", "Anything new with ...?", "What's happened with ...?". "What's going on with ...?" answers as before.
- Links to one row on a person's page (from search, Atlas, the timeline) scroll to that row and outline it.
- Fundraising, Started, not finished: a link can mark one gift. Communications, Surveys: a link opens one survey's answers.
- Engagement, Last contact, "why" answers: same rules, now read from signals.

## Clicks to try for the next three nights
1. Make a person. Log a touch, Call. Open an event dated today, add them, check them in. Volunteer tab, Add hours, 3.
   Decline a test card for them on the giving page (4000 0000 0000 0002). Open their page: four lines, each a sentence. Right:
   "Came to ..." opens the event; "Card declined, ..." opens the plan, or the gift they started.
2. Ask Atlas "What's new with" their full name. Right: all four, newest first. Press each: it opens that row.
3. Undo the check-in. Right: "Came to ..." is gone from the page and from Atlas's answer.
4. Make a second person with a call on them and merge the two. Right: both calls on the one kept. Undo the merge: each has
   their own again.
5. Import a small file of gifts, look at one person, then undo the import. Right: nothing from the file is left.
6. Erase the test person. Right: search, the event's guests, Atlas and Reports show nothing of theirs.
7. Off the happy path: ask "What's new with" a first name two people share. Right: it asks which. Ask it about somebody
   with nothing recent: "Nothing new with ... in the last 90 days."
8. Off the happy path: open a person from a search result for a note, then press other tabs. Right: the note is outlined, and
   the tabs stay where she puts them.
9. Do 1 and 2 again as the officer. The same lines.

## What could have broken nearby
- Any write that now saves a signal with its row: gifts, pledges, hours, check-in, touches, imports, thanks, surveys, the
  deceased mark. If one fails with an error, look at the server log for "signal".
- A person counted as having come to an event they were only invited to. That was wrong before and should be gone.
- The same thing twice on a timeline (a line and its signal side by side).
- Home and the profile opening more slowly.

## After an erase (the follow-up)

In org_stagewalk, with a made-up person: decline a test card as them, check them in at an event, then Erase this person.

- Their page shows no signal, though the event still counts them.
- Settings, Audit: the declined line reads "A $10 gift was declined", and the person "Erased person". Rows written before this are read the same way.
- **OPEN, older than this build:** an audit row for a task keeps the task's title. "Send personal thank-you to <name>" still names them after an erase. The log is append-only, so the title has to be stored without the name, and old rows read without it.
