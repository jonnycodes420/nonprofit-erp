## SAFE-5 · Every path that writes a gift asks before recording an outlier or a likely duplicate, and every dialog, button and form either does what it says, lets the person leave, or refuses bad input in words (2026-12-06)

The invariant is the title. Class 5 (money written once) and Class 2 (every control does something). Six fleet findings
(5 to 6 Dec, on 8785f1e). Each was reproduced first with real clicks on staging as the walker in org_stagewalk, before
it was fixed.

(1) **The outlier check, on every path.**
- **What happened:** No merge removed it. On staging, Record a gift on a person with a $50 history still asked about
  $750,000. The far-outside rule (`shared/numbers/giftOutlier.js`) needed the person's own usual gift, so a new
  person's $500,000 (+ New person, also quick add's door) passed in silence. The deposit commit had no check at all.
  Atlas's Confirm never passed `confirmFarOutside`, so its 409 was a dead end.
- **The rule now:** An org with a pattern (`ORG_PATTERN`, ten money gifts or more) asks about any gift at least 10
  times its largest gift (`ORG_TIMES = 10`; SAFE-6 corrected this line, which said 25), whoever gives it. The person rule is unchanged. A young org still asks nothing of a first
  large gift. Imports pass no org count, so their preview warning reads exactly as before.
- **The deposit sheet:** `server/imports/depositFar.js` asks before the commit writes, naming each line.
  `confirmFarOutsideLines` answers it.
- **The routes:** `routes/atlas.js` and `routes/voice.js` pass `confirmFarOutside` through.
- **The client:** `lib/farOutside.js sendAsking` is the one loop for both questions. RecordGiftDialog (both doors),
  the profile's Add gift and Atlas GiftConfirm use it.

(2) **A duplicate on the gift form.** The form had no duplicate rule.
- **The rule:** `server/donors/giftOnFile.js` applies the deposit sheet's rule: same person, cents and date, live gift,
  not a refund. It answers 409 `already_on_file` with "Already on file: $25 from <name>, Dec 5. Record it anyway?",
  using `onFileWords`, now exported from `shared/depositSheet.js`.
- **When it asks:** Only when the form asks (`askIfOnFile`). An API caller is unchanged.
- **Replays:** A replayed press (its idempotency key already a gift) returns the first gift and is never asked.

(3) **Make the board deck.**
- **What happened:** Staging answered 200 every time (`railway logs --http`). The button gave no on-screen outcome and
  dropped any error.
- **The download:** `lib/downloadFile.js` is now the one download. It says "Downloaded <file> (N KB)…" with an Open
  link, or the server's sentence. The deck and the board pack both use it, and the pack's `alert` is gone.
- **The period:** `boardPackWindow` takes `period=quarter_so_far`: from the quarter's first day to the org's today,
  labelled "Oct to Dec 2026, so far (to …)".

(4) **No dialog traps the person.**
- **What happened:** New campaign asked through `window.confirm`. A blocked or automated browser answers that "no"
  unseen, so every way out did nothing.
- **The fix:** `lib/modalGuard.js` sits in the shared Modal, so the fix reaches every dialog drawn by it.
  - Escape (topmost dialog only), the backdrop, the ✕ and any button inside reading Cancel or Close (or marked
    `data-dismiss`) ask "Leave without saving?".
  - They ask once she has typed (dirtyGuard's typing, no code in the form) or when the dialog says `dirty`.
  - CampaignModal passes `dirty` and lost its `window.confirm`.
  - **What the first CI run caught:**
    - Choosing a file, or typing a name into a box that finds someone (Merge with…), counted as typing, so
      closing the import preview or a picker asked. Only typing Leave would lose counts now: dirtyGuard notes the
      fields typed into and `modalGuard.js` judges them when it asks. fix55 and stale1 went red on this, and green after.
    - A file dropped inside the import reader also reached the Donors page's drop zone through React's portal
      bubbling, which opened a second reader underneath. On main one Escape closed both. With Escape answered
      only by the top dialog, the second one stayed and blocked the page. `SheetDropTarget` now ignores a drop
      inside a dialog.
    - Atlas, a task's sheet and a new shift now ask after typing, so atlas5, flows17 and flows5 answer the
      question. pledges2's $7,300 fixture is 29× its org's largest gift, so it now confirms the far-outside
      question.
    - perf-app's phone first look read 328 KB (bar 327). The guard now loads with the first dialog
      (`lib/useModalGuard.js`), the search-box test moved into it, and What's new got shorter: about 550 bytes
      gzipped over main, down from about 720.

(5) **Saved reports.**
- **What happened:** The rail label read `saved_reports.schedule`, the old Monday-email flag. REPORTS-6 schedules live
  in `report_schedules`, and removing one never touched the flag, so the Monday email kept going and the label kept
  saying weekly. Delete existed on the server and erased the row, with no screen.
- **The label:** `GET /saved-reports` reports the first live schedule's frequency, else the flag, and
  `reportsRail` shows any frequency.
- **Removing the last schedule** stops the Monday email (`server/reports/scheduleLegacy.js`), and its Undo puts it back.
- **Delete:** It goes through the removal registry (kind `saved_report`, owner or admin). It soft-deletes the report's
  live schedules with it, and Undo restores all of it.
- **The button:** ReportRunView has Delete with the plan's confirm and Undo.

(6) **Impossible input.**
- **The checks:** `shared/formChecks.js` holds the four, each answering one sentence: event end before start, task
  due before 1970 or more than ten years out, grant amount below zero (read by `shared/numbers/amount.js`), and an
  invalid email.
- **The server:** `server/forms/refuse.js` answers 400 `impossible_input` with that sentence. It is middleware on the
  task and grant writes, and on `/volunteer-hub/people` and `/volunteers`. It is an inline check on
  `POST`/`PUT /events`.
- **The forms:**
  - New event and Add a grant check before they send.
  - The grant form showed nothing on a refused save (`console.error`). It now says it.
  - Tasks and Add a volunteer already showed the server's sentence.

**Tests and size:**
- **Tests extended, none new:**
  - real-shaped §S5 (with the truth check), for items 1 and 2.
  - reports6-schedule §6 and §7, for items 3 and 5.
  - smoke-walk's leg `safe5Dialogs` (`tests/lib/dialogLeave.js`), for item 4.
  - sweep4-events-pledges, tasks2-thread, grants1-system and parity3-volunteers, for item 6.
  - Six fleet files (W-1206-*).
- **Red on main:** Every one was red on main 8785f1e with the server swapped back. The dialog leg and
  W-1206-Dialogs-01 were red with main's shared.jsx and Fundraising.jsx rebuilt in, showing the fleet's exact symptom:
  the native "You have unsaved changes" dismissed and the dialog stayed open.
- **The size ratchet:** Events.jsx and smoke-walk sat at their ceilings, so the event check lives in `lib/checkInDay.js`
  (`confirmNewEventDates`) and the dialog leg joins `LEGS`.
- **The leftovers:** `scripts/ops/safe5-leftovers.js` lists (READ ONLY) saved reports still on the Monday email after
  their last schedule was removed. Stopping those emails is a person's decision, and REPAIR-1's.
- **Next build:**
  - Saved dashboards still use `alert()` for filters, delete and PDF.
  - The other event-create doors (Calendar, EventsDesk) rely on the server's sentence.
