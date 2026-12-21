# FIX-74 · the right tab first, words over any photo, a real-looking demo, quick pages, a first connection

**Why.** Jonathan's walk of staging on 20 Dec (after HUB-1, SPEED-5, SHIP-2 and DONOR-4) and the DONOR-4 perf-giving
numbers: Sending drew Campaign emails and then jumped, `?view=templates` landed nowhere, the date line on Home was lost
in a sunset, the Year-end card's two figures read as a contradiction, Harborlight showed 41 overdue tasks and one line
on four people, look pages took 3.6 s on a phone, a first connection was a plain toast, and a monthly gift's donor saw
only "Thank you!".

1. **A tab opens where you asked (the class).** Recorded every animation frame from first paint on every tabbed
   screen. What jumped, and why:
   - Communications · Sending: Drafts to review sits above Campaign emails and read after it drew. Sending now waits for
     that list (the panel's `onReady`) and the hub keeps the last draft count for the session.
   - Communications · `?view=templates|brand`: the Public pages word, read by the parser as `agentView`. `parseAppUrl`
     maps it to the tab and replaces the address.
   - Fundraising · `?fr=majorgifts`: `useCanMajorGifts` started at `false`, so the section was hidden for a moment, Overview
     drew and the address was rewritten to it. The hook is now three-way (`null` while unknown, remembered per session
     by `knownCanMajorGifts`), and Fundraising waits on a skeleton.
   - Reports with nothing asked for: drew Giving summary, then moved to Your dashboard once the saved list read. It now
     waits for the list and the move.
   - Donor profile `#gifts`: started on Activity and moved. `tabOfAnchor` gives the first tab.
   - Back and Forward: Fundraising and Settings replaced the address on a section click (FIX-14 chose that), so Back
     left the screen. A click is now a step; only the address a screen opened on is replaced. App reads the address in a
     layout effect, so Back never paints a frame of the old tab under the new address.
   - Donors and the rest of Settings had no jump.
   Guard: smoke-walk's `firstFrame` leg (`tests/lib/firstFrameLeg.js`), 10 red on main's client, 15 green after.
2. **Home over any photo.** The fade holds 60% ink down past the date line, then eases off. Worst pixel under the words,
   measured with the words hidden: 4.85:1 over a pure-white upload and 5.0 to 7.6:1 over the six landscapes, against
   2.0 to 3.3:1 before. The Year-end card's big figure is labelled "All giving since Nov 1, every fund" and the goal
   line leads with the campaign's name in bold.
3. **The demo reads like a real org.** `scripts/seed/fix74-own-words.js` fills call, meeting, note and email sentences
   so each finished sentence goes to one person. The seed stops itself if two people share a line or more than five
   tasks are overdue. The 41 overdue were never the seed (a fresh seed gives 3): staging's demo was last seeded 23 Nov
   and its jobs kept adding tasks, so it needs re-seeding, and it will drift again.
4. **Public pages under 2.5 s on the phone profile.** The give page was ~20 small chunks over HTTP/1.1, the looks loaded
   in a second wave, fonts came late, the hero was lazy and volunteer and membership loaded the CRM entry. give.html now
   has its own build (`client/vite.give.config.js`, `client/scripts/give-build.mjs`, one ~127 KB file), preloads its
   hero and fonts, and serves the volunteer and membership pages. perf-giving's budget fails CI now.
5. **A first connection, once.** `connection_firsts` (one row per org and tool, `INSERT … ON CONFLICT DO NOTHING
   RETURNING`), backfilled as already shown for every tool an org ever connected. Words in `shared/firstConnection.js`,
   the toast and confetti in `client/src/lib/firstMoment.js` (staff screens only, loaded lazily).
6. **The thank-you is one part.** The looks already shared it; the gift lookup missed a monthly gift saved before the
   checkout's own event (no page on it). It now matches a gift with no page, and the part carries amount, fund,
   receipt number and the next charge date. The membership page reads `?look=`; the Volunteers hub has a short subtitle.
