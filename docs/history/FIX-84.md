# FIX-84 · Atlas's thank-yous name the gift (2026-12-22)

**Why.** The fleet asked Atlas for a thank-you by a donor's name and got "thank you for your generous gift" with no amount, an
ask ahead of an owed thank-you, lapsed totals that fell to "I can't answer that", a briefing that took 18 s before a word,
no way to change the org's time zone, and undos that left things behind. Jonathan added five small ones (items 8 to 12).

1. **The thank-you names the gift.** `server/atlas/draftGift.js forDraft`: a gift named in the words wins; else the newest
   gift still owed thanks (`server/donors/peopleByIds.js giftsOwedThanks`, `mayAsk` OWED, the steward start); else a plain
   note with no amount and a line that says no gift waits. Several waiting: the newest, and "N other gifts also wait". A
   message that records a gift for the same person is never told "no gift waits". AI on or off, the facts are code's.
2. **Thank before asking.** `server/atlas/todayAsk.js` reads `mayAsk.holdsFor` for every item and swaps an ask for the thank,
   check or wait line (`nextMove.stepLeads`). Today's plan, the briefing's call facet and Home's Ask go through it.
3. **Lapsed.** Four more phrasings in `populationAsk.js` (reversed order, FY, "last year's donors … missing", "from last year
   … not this year"); `multiPart.js` drops a "how much did they give" part that the population answer already says.
4. **Planned giving briefing.** `briefing.js looseTopic` takes "tell me about / where are we on / brief on planned gifts and
   bequests / … this year". The facets are read at once and the ready lines stream as status words. Measured in speed3 §8
   at the suite's 17 ms a statement: first words 637 ms, all 2.4 s; serial (main's shape) 3.9 s with nothing until the end.
5. **Time zone.** The one TimezoneCard moved from Giving pages to Organization, with plain names and a confirm that says what
   changes and that no gift date or issued receipt moves. Admins only (there is no owner role; PATCH /orgs/:id is admin).
6. **Undo.** An undone import has no card of its own on Home; a closed card is kept on the person's row
   (`users.big_jobs_closed`, Core) and stays in the list marked closed so no older card takes its place. /threads goes to
   Home. Merge undo did not reproduce on main (accept, compare with one gift, a group of three; API and browser); fix59 §10
   now says it.
7. **Erasure records on staging:** staging holds no erased person today, so the dry run and the apply for org_stagewalk both
   found 0. The fleet's 22 of 24 is prod's; the commands are in `docs/needs-jonathan/FIX-84.md`.
8. **Thank-yous tab** says the no-draft count once (`backlogWords` `undraftedSaid`, `/thank-yous backlog.besideUndrafted`).
9. **Connections on Home:** the files row is "Files you brought in", listed last.
10. **Restricted** is gone from the donor's fund choice and from both public payloads.
11. **Staging giving page** asks `beaconsWanted()` before Vercel's scripts.
12. **The walk removes its made org** (`server/core/walkMadeOrg.js`): staging only, its own run's archived internal_test org,
    one transaction, audit log kept. The 190 older ones were listed read-only and left.

**Tests.** New: `tests/fix84-thanks-name-gift.test.js` (9 red on main, 18 green). Extended, each red on main or planted red:
agent5-atlas §11, atlas16-every-path, atlas17-boundaries §4, speed3 §8, settings1-sections §3, fix71 §2, fix59 §10,
trust3Checks (items 8, 9), polish9 §1, stage2-strip §4, stage1-staging §13.
