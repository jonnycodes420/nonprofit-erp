# ACCESS-4 · Staff sees what the Team table says, and nothing more (2026-11-29)

Jarvis's fleet report (28 and 29 Nov, "HIGH, permissions … unchanged from Nov 28"): a staff member opened
Settings → Billing and saw the plan, its price and the records count; Home showed them the full Major gifts
card (the open asks, the people, the amounts) though Major Gifts was unticked for them on Team; the Donors
list showed them Giving strength with its parts; Tasks' Everyone showed a colleague's whole list, which the
Team table didn't say. Class 2 of Jarvis's seven: permissions are enforced where the data lives.

Reproduced first, in a local production build (`NODE_ENV=production`, the built client) on a made-up org
shaped like the fleet's: an admin, a staff member without the tick, one with it, a viewer, two open asks
($10,000 and $25,000). Signed in through the sign-in page, real clicks: Settings → Billing read "Team ·
Active · Price $499/month · Records 3"; Home's card read "$35,000 in open asks across 2 people" with both
names; "Open the pipeline" on that card did nothing for staff (App hides the Major Gifts page from them, so
the click had nowhere to go); the Donors list drew Giving strength in three cells; Tasks → Everyone counted
the admin's task. By the API, the same staff token read `/billing/records-gap`, `/major-gifts/dashboard`,
`/pipeline` and `/proposals`.

What changed, and why:
- **One more rule in the one door.** `server/auth/roleRules.js`, called from `requireAuth` after the route
  matched, beside the coordinator (VOL-1), the viewer (ACCESS-1) and the portfolio (ACCESS-2). It reads the
  route's pattern, so a new `/billing` or `/major-gifts` route is refused the day it is added. The Major gifts
  tick is read live with the portfolio row (`portfolio.accessFor` now also reads `can_major_gifts`), so no
  request pays a second query for it.
- **Billing** is an admin's. The app's chrome reads `/billing/status` and `/billing/donor-band` on every page,
  so those two still answer everyone, cut to the banners' state (no price, records, band, card, signed date).
  The Billing tab is `adminOnly` in Settings, and the section won't draw for anyone else even by its address.
  The banner said "71 recurring gifts" and the plan card "71 recurring donors" for the same count of
  subscriptions; both say gifts now.
- **The Major Gifts page** (the board, its dashboard, `/proposals`, portfolios, the Top 100 and care plans,
  Room to give, screening, filings, prospect briefs) needs the tick on the server, as the Team page's
  checkbox has always said. Home's Major gifts card is computed only for those who have it (and its read of
  the dashboard goes through the door as the asker, so it is held twice). Fundraising's own "Major gifts"
  section (At a glance, Proposals) is hidden without the tick. Kept with staff on purpose: a person's own asks
  on their profile, a stage change (the Team table's "Bulk edit: Stage and tags") and `/portfolio/officers`
  (the list of people who can own a donor, read by Donors, Import and Welcome). Home's five ("Major donor
  slipping") is drawn from giving history and the one ask rule, not the pipeline, so it stays.
- **Giving strength** follows the tick, as the brief asked. Strictly it is not wealth-derived (it is the
  donor's own giving, ranked); it follows the tick because the brief says so, and Jonathan may want to
  reverse that. The door takes `generosity`, `generosity_score`, `generosity_parts` (and their camelCase
  spellings) out of every JSON answer for someone without the tick, as a copy (a first cut deleted the keys in
  place and threw on a frozen object: the profile's scores answered 500). A sort by it is a 403. The list's
  column is a `majorGifts` field like Room to give, the profile's scores card and its "See why" leave it out
  when it isn't there, and the profile's next step no longer says "generosity 80 or more" to them.
  **Engagement stays**: the Team table gives staff every page but billing.
- **Tasks' Everyone stays** for staff. `docs/decisions/accounts-and-billing.md` was silent, so as the brief
  said, the Team table's words now say "everyone's tasks".
- **Atlas** refuses in one sentence a question about a page the asker can't open (the pipeline, open asks,
  Room to give, screening, Giving strength; billing, the plan's price), before any read or model. Its other
  reads already went through the door as the asker.

Tests: `tests/access4-roles.test.js` (the build's one new suite; it guards security). It boots the server
in-process and walks the live router (1,870 routes): §1 every billing and Major Gifts route, for each role in
`ROLE_CAN` and with and without the tick, serves or refuses as the suite's own hand-written reading of the
Team table says, and no route outside them refuses with a rule's error (740 GETs); §2 the chrome's two reads;
§3 `/home/cards` and the whole boot, shell and rail bundle scanned for the asks' total; §4 every param-less
GET and every GET on the fixture's person scanned for Giving strength for staff and a viewer, with the
admin's as the control; §5 Atlas; §6 the table's words and Tasks' Everyone.

Planted and watched red: the Billing leak (`/billing` out of `ruleFor`): §1 named `GET /billing/records-gap`,
§2 named the price, records, band and card on four roles' `/billing/status`, §3 the price in the bundle; 9
checks. The Home card leak: dropping the tick from `homeCards.js` alone stayed green (the card's dashboard
read is refused by the door as the asker); dropping it there and `/major-gifts` from the rule turned §1 and
§3 red, naming the card's $35,000 and the dashboard; 6 checks.

No rows carry the old state: this was who may read, not what was stored. Nothing to repair.

Not done here: Reports' dashboard reads open asks for its own pipeline figures (`server/reports/dashboard.js`);
the Team table gives staff Reports, so it stays, and is a question for Jonathan if Reports should follow
the tick too. A viewer's app still asks `/billing/donor-band` (refused for viewers since ACCESS-1); a console
403, not a leak. `/finance/funds-detail/rows` answers 500 to a request with no params (seen in the walk of
every GET); next build.
