# FORMS-1 · Money forms guard unsaved work

**Invariant:** no form that records money or changes the organization throws away typed work without asking, and
every list shows the result of a save the moment it succeeds. Class 6 (no unwired control). A change, not a move.

## What was wrong, and why
- **Item 1.** The profile's Record a gift and Add pledge forms open in place, so SAFE-5's shared Modal guard never
  covered them. Their only guard was `useOpenFormDirty` (lib/formDirty.js), which takes the first 400 ms after
  opening as "what the form opened with". The fleet types at once, so its amount became the starting value: refresh,
  Cancel and Back all left without asking. Cancel never asked at all. Settings → Organization's name editor had no
  guard. **Fix:** `lib/formLeave.js` (useFormLeave) and `components/inputs/LeaveGuarded.jsx` make an inline form a
  guarded box (`data-form-guard`, the HONEST-12 / dirtyGuard rule): any keystroke in it arms beforeunload, Back and
  rail links, and Cancel and Escape ask "Leave without saving?". A click outside an inline form does not close it,
  so it loses nothing. The 400 ms rule stays for what the screen fills in as it opens.
- **Item 2: OPEN.** The anonymous gift, the deleted event and the Trash count all updated at once on staging
  (org_stagewalk), headless, and again with the tab forced to report "hidden". See the report for what was tried.
  The one shared mechanism that would explain "until reload" on every screen: `useChanged` (lib/changes.js) waits
  while `document.visibilityState` is "hidden" and re-reads when the page is shown. A browser window that never
  becomes visible would stay stale. Not proven, so no change.
- **Item 3.** `PATCH /groups/:id` always took a name and description; only the page had no way in. Now
  `groups/RenameGroup.jsx` does, with Undo.
- **Item 4.** A Steward-kept meeting could be cancelled only from the profile, and the cancel was a hard DELETE.
  Now the cancel trashes the row (`server/tasks/meetingCancel.js`, `calendar_events` is RESTORABLE). The Calendar
  card has Cancel meeting (`lib/cancelMeeting.js`), and Undo restores the row and lays its effects out again
  (`meetingEffects.applyMeeting`).
- **Item 5.** The grant page's Edit form state was seeded once at mount, so Move Stage left it on the old stage. It
  now follows `grant.status` and is reseeded when Edit opens.
- **Item 6.** The browser's datetime-local runs typed time digits into a six-digit year. Auctions now use
  `inputs/DateTimeInput.jsx` (the app's DateInput + TimeInput), with the same value shape.

## Test
`tests/money4.test.js` §6 FORMS-1: amount typed at once into Record a gift, then a refresh. Red with main's
GiftForm (refresh left, Cancel did not ask), green with the fix.
