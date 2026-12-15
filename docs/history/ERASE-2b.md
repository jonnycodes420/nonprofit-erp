# ERASE-2b · Work that lands while an erasure is being saved (15 Dec 2026)

ERASE-2's trigger stores work about an erased person closed. After it shipped to staging the repair's dry run went from
2 open thank-yous to 3: a walk recorded a gift and erased the person, and the thank-you landed 66 ms after the erasure
began and before it was saved. The trigger read the person as they still were. No screen showed the draft, but the row
was open and its text still began "Dear" and their name.

The trigger now reads the person FOR KEY SHARE, the lock a foreign key takes anyway, so it waits for an erasure in
progress and then sees it. The repair script also takes the words out of what it closes; before, it only closed it.

Its first CI run found a second lock, older than this build: moving several people to the trash updated their rows in
file order, and deadlocked with a totals recompute taking the same people in id order (`numbers1-foot`, "delete answered
500"). `trashPeople` now locks them in id order first, as `donorSummary.js` already did.
