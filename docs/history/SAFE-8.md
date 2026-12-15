# SAFE-8 · An erased person appears nowhere: not as a row, a link, a queue item, an export line or a cached page

**Why.** Jarvis (night of 13 to 14 Dec, on a09defdf and e97d16e): SAFE-7 locked the erased profile, and the leak moved
to the listings. Home Recent gifts had a clickable "Erased person $5" row, Finance Transactions and the report builder
had named "Erased person" rows, Atlas's waiting queue held two "Which Erased person?" questions, Volunteers Records
showed an erased person's 3 h shift with Edit and Remove, donors.csv carried erased people flagged Erased=Yes, and
after sign-out one Back put the whole profile back on screen. The help article already promised gifts stay "as
anonymous gifts so totals match to the cent".

**Reproduced.** On staging (e97d16e) as the walker in org_stagewalk, on a made-up person with a $5 cash gift and a 3 h
shift, erased: Home 1 clickable row, Finance 3 linked rows, builder and the gifts figure 3 linked rows each, Atlas's bell
"Which Erased person?", Records "Erased person 3 h … Edit Remove", donors.csv 6 rows Erased=Yes. Item 5 did not
reproduce in Playwright (its Chrome never restores a page on Back, reason "masked"); it did in plain Chrome on a local
production build of origin/main: the profile came back whole, signed out (`pageshow.persisted`, no token).

**What changed.** One rule for a row's person (`shared/numbers/giftPerson.js`), applied in the figure engine's one
place and in the readers with their own SQL; queues and people exports leave erased people out; Atlas's questions and
bell lines read without them; shifts are hours with no Edit or Remove; the export says how many were left out;
sign-out clears through one function, every read and the app shell are no-store, and a restored page goes to
sign-in. Rules: `docs/decisions/people-and-records.md` "SAFE-8".

**Tests.** Extended `tests/fleet/W-1213-Erased-01.test.js` (§6 to §11) and `tests/auth-revocation.test.js` (§4).
Planted: `giftPerson.js` reading the name and id (and `hideErasedRows` a no-op) turned 7 checks red (the four gift
surfaces, the shift, the hours, gifts.csv). Against origin/main the suite was 45 passed / 16 failed, the auth suite red
on the POST header, the shell header and the client clear. With the fix 68/68 and 24/24.

**What CI caught.** no-store on every method left the AI stream's unread 503 in flight in Chrome, so page-budget and the
browser flows never settled and four shards hit 45 minutes. noStore stays GET/HEAD; a POST answer carries no freshness.
The truth check's export key counted erased people (TRUTH-2); it now matches the exports, which leave them out.

**Not moved.** The other inline `erased_at IS NULL` fragments stay as they are; the calendar's person rows are not in
this brief.

**The staging re-check (14 Dec, f0d596c4).** Items 1, 3, 4 and 5 passed as the walker. Item 2 did not: the bell still
said "Three people match: Erased person ($5), Erased person ($0) and Erased person ($0). Which one?" (vm_05f1…). Its
three people were erased, but whichPerson's "__all" ("All three") is a choice that is no person, so the question kept
waiting with the sentence frozen when it was asked; a question mixing live and erased people kept naming the erased one,
by the name it had then. Now a question that offered an erased person is asked again from the people left
(`givingQuestion`), and goes when no person is left. The fleet fixture was planted in the old, simpler shape, which is
why §7 was green; it now plants staging's shape (red before, 68/68 after).
