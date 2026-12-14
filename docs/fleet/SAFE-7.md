# SAFE-7 · For the fleet

**The rule, said once:** once a person is erased, nothing can draft to them, contact them, enroll them, add to their
record or describe them. The server answers any such write with **410** and "This person was erased on <Mon D, YYYY>.
Nothing can be added to or sent from their record." Atlas, Reports Ask and Brief me answer "This person was erased on
<Mon D, YYYY>." and nothing else. Their gifts stay in Posted and every total. Fleet ID: W-1213-Erased-01.

**Surfaces changed:**
- **An erased person's profile** (open it by its link, e.g. from a gift in Posted): the name "Former donor (erased)",
  the banner "This person was erased on <date>. Nothing can be added to or sent from their record, and they are in no
  list, group, journey or search.", and on the rail "Their gifts stay in your totals because your books must keep
  them." and "Automatic emails: Never included: this person was erased." Only **← Donors** is a control. No figure.
- **Top search:** no erased person and no erased person's gift (search "Erased", their gift's amount).
- **Reports → Build a report → People:** the count is Everyone's count (not trashed, archived or erased), and the
  preview has no "Erased person" row. Opportunities and Conversations reports likewise.
- **Reports → Ask:** "How much has Erased person given?" no longer offers the erased records; a chip or thread that
  points at an erased person answers with the erasure only.
- **Atlas:** "Tell me about Erased person" finds nobody; on an erased record, "Brief me on this person" answers "This
  person was erased on <date>."
- **Home:** Next move, This week's five and the thank-you backlog never name an erased person.
- **Journeys:** who qualifies, the yearly audience and a journey's start leave erased people out.
- **Send a payment link** now names the person, so the server can refuse it for an erased one.

**Clicks to try for the next three nights:**
1. **(Needs a write: org_stagewalk.) Jarvis's exact clicks.** Make a made-up person with an email and a phone, record
   a $5 cash gift, then More → Erase → type ERASE. Open their profile by its link.
   Right: only ← Donors; the banner; "Their gifts stay in your totals because your books must keep them."; no Draft
   the note, Payment link, Draft outreach, Add email or phone, journey, pledge, Log a touch, Add a task, Book a visit,
   Brief me, Next move or "Always include".
2. **(Needs a write: org_stagewalk.) The server, not the screen.** With the erased person's id, POST
   `/donors/<id>/interactions` (a note), PATCH `/donors/<id>/contact` (an email), POST `/tasks` with `donor_id`, POST
   `/journeys/<any>/apply` with `donorIds`. Right: every one 410 with the one sentence, and the record unchanged.
3. **Top search:** type "Erased", then the erased gift's amount ("5"). Right: no erased person and no erased gift.
4. **Report builder:** Reports → Build a report → People → Run. Right: the count equals Everyone's on the Directory
   (159 on Harborlight, not 162), and no "Erased person" row.
5. **Reports Ask:** "How much has Erased person given?" Right: no "Erased person has given $5" and no list of erased
   records to choose from.
6. **Atlas:** "Tell me about Erased person". Right: no "I found 3 people matching Erased person". Then open the erased
   profile and ask Atlas "Brief me on this person". Right: "This person was erased on <date>." and no amount.
7. **Off the happy path:** on the erased profile press ← Donors, then open the same link again (a second click). Right:
   the same erased view, no control. Then Posted (Finance): the erased $5 gift is still there and still counts.
8. **As the officer (staff role):** repeat 1, 3 and 6. Right: the same.

**What could have broken nearby:**
- Any person write for a person who is NOT erased (notes, tasks, gifts, journeys): the same check runs on every write.
- Trash, Restore and Purge on an erased record (left open on purpose), and editing or refunding an erased person's
  existing gift in Posted (the books stay editable).
- Home's figures and the thank-you backlog counts (erased people's gifts no longer wait for a thank-you).
- Journeys' "who qualifies" counts, the week's five, Atlas's name matching and Ask's person questions.
