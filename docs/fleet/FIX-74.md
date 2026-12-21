# FIX-74 · For the fleet

**The sentence it makes true:** a tab opens on the tab you asked for, every word on Home reads clearly over its photo,
the demo org reads like a real org, a public giving page is usable in under 2.5 seconds on a slow phone, and connecting
a tool for the first time is marked once.

## Checks

- **FIX-74-F1** · Click each tab in Communications, Fundraising and Settings ten times: the first frame is always the tab you clicked. Back and Forward work.
- **FIX-74-F2** · Home on Harborlight and on each demo landscape: the greeting and date line read clearly. The Year-end card's two numbers each say what they count.
- **FIX-74-F3** · In the demo org: Tasks shows five or fewer overdue, the badge and Today card agree, and searching "fund a student" returns at most one person.
- **FIX-74-F4** · Open each public page type on a phone profile: usable in under 2.5 s.
- **FIX-74-F5** · Connect Stripe in the tiny org for the first time: toast plus confetti once. Disconnect, reconnect: toast only. **Needs a write.**

## What to know before walking

- F1: also try the addresses `/app/communications?view=templates`, `?view=brand`, `/app/fundraising?fr=majorgifts`,
  `/app/reports` (nothing asked for) and `/donors/<id>#gifts`. Each opened on another tab for a frame on main.
- F3 needs the demo re-seeded on staging after merge (`scripts/ci/seed-demo.js`). Before the re-seed, staging's
  Harborlight (seeded 23 Nov) still shows about 43 overdue: dated tasks that passed and tasks staging's own jobs added.
- F5: Stripe marks its first only once Stripe says the account can take cards. Any reconnect, or a second admin, sees
  "<Tool> reconnected." with no confetti. A screen a donor sees never shows it.
- F4: volunteer and membership pages are now served by the giving page's own file (`give.html`). The thank-you in every
  look shows the amount, fund and receipt number, and a monthly gift adds its next charge date; the membership page
  honors `?look=`.
