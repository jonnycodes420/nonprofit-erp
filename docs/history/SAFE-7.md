# SAFE-7 · An erased person can't be found, reached, written to or briefed on from anywhere in Steward

**Why.** Jarvis's top fail (Dec 10 to 13, HIGH): erasure hid the person from lists, but their profile kept nearly
every control live (Log a touch, Add a task, Add email or phone, a journey, a pledge, Book a visit, Brief me), the
server accepted every one of those writes, top search returned the erased $5 gift, the report builder counted 162
people against Everyone's 159, and Reports Ask and Atlas named the erased records with amounts. Brief me wrote a full
brief from the erased record. Reproduced on staging (9d9e8f38) as the walker in org_stagewalk on a made-up person.

**What changed.**
- One server check, `middleware/erasedGuard.js`, mounted once right after the JSON body is read, above every router:
  a write or send that names an erased person (by path, or by a person id in the body) is answered 410 with "This
  person was erased on <date>. Nothing can be added to or sent from their record." Routes that describe a person
  (Brief me, the prospect brief, the call script) answer with the erasure alone. Left open on purpose: reads, the
  erasure itself, the trash (delete, restore, purge), the books by their own ids, and Atlas / Ask (they answer
  themselves). The sentences live in `server/erasure/erased.js`.
- Atlas and Reports Ask: no name resolves to an erased person (`NOT_ERASED` on every name lookup); a question about
  an erased record by id (the screen, a chip, a thread) is answered "This person was erased on <date>." and nothing else.
- Top search's gifts, the report builder's people, opportunities and conversations read `NOT_ERASED`.
- Suggestions: insights moves, the week's five, the thank-you backlog and its drafts and Thread steps, workflows,
  and journeys' qualifying, yearly and start checks leave erased people out. Their gifts stay in every money figure.
- Erasure also closes unsent journey emails, unused give links, video thank-yous, the week's five and journey skip
  lines, and stops portal links sent to their address. `scripts/ops/safe7-erased-leftovers.js` closes what older
  erasures left behind (dry run by default).
- The profile: `Donors.jsx`'s one profile door renders `profile/ErasedProfile.jsx` for an erased record: Back, the
  name "Former donor (erased)", the banner, and on the rail "Their gifts stay in your totals because your books must
  keep them." and "Never included: this person was erased." No control, no figure. The rail stays.

**Not moved.** The older inline `erased_at IS NULL` fragments across the codebase were left as they are (moving them
to `NOT_ERASED` is a move, and a move is never mixed with a change). New and fixed sites in this build use the shared
rule or the same inline fragment beside the query they guard.

**Test.** `tests/fleet/W-1213-Erased-01.test.js`. Planted: the guard's first line `return next();` turned all 19
route assertions red (17 passed, 23 failed); restored, 40 passed.

**CI, first run.** Three things this build caused, fixed in the same PR: the erased day was read through a Date
(now `to_char(erased_at AT TIME ZONE <org zone>)` in SQL); capture's confirm budget went 48 → 50 (the guard now costs
one indexed read by id, and the session's org is asked only when an erased row is found; budget 48 → 49, said beside
it); the erased view put the profile's marker in the Donors chunk (it is its own lazy chunk now).
