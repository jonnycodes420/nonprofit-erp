# HOUSE-1 · For the fleet

HOUSE-1 changed where code lives and nothing it answers. Every move PR was proven
by `tests/house1-equivalence.test.js`: the same org, read by main's tree and the PR's,
gave the same answer on every GET route and every figure source, byte for byte.
So tonight's walk should find **nothing new**. If a number differs from last night,
it is a real difference, and the route map (`node scripts/ci/route-map.js`, then `.generated/route-map.md`) names the module that produced
each side.

**Needs a write:** none of the checks below writes. Run them anywhere; check 5's undo
is in org_stagewalk only.

## Surfaces changed
None on screen. No copy, layout, number or button changed. Under the screens:
- Home, Donors, Fundraising, Reports, Major Gifts, Finance, Settings: every figure source moved from
  `figureSources.js` into `server/figures/<domain>.js` (the one index is `server/figures/index.js`).
- 119 modules moved from the repo root into `server/<domain>/` (and three, Drift's engine, the
  lapse rule and the org's dates (orgTime), into `shared/numbers/`, because Lost & Found's page bundles them).

## Re-run every open number mismatch, by domain, with the module each figure now comes from
For each mismatch on record, open the figure, open its rows, and check that the rows foot to the
figure. Then look the route up in `route-map.md` to name the module behind each side.

- **Gifts and giving** (`server/figures/gifts.js`; money in `server/money/money.js`, the numbers in
  `server/numbers/numbers.js`, `shared/numbers/`): gifts, givers, LYBUNT/SYBUNT (`bunt`), top givers,
  household giving, historical totals from an old system, unthanked, undated gifts, the QuickBooks
  figures, giving change, concentration.
- **Donors** (`server/figures/donors.js`; the person record in `server/donors/`, tags in
  `server/donors/donorStatus.js`, stored totals in `server/donors/donorSummary.js`): a donor's lifetime,
  last gift, first gift, largest and average gift, soft credit, open ask, last met and last email,
  members, conversations, calls to make, group members, Ask, drifting.
- **Recurring** (`server/figures/recurring.js`): recurring, monthly, cards auto-updated, recurring change.
- **Events, pages, auctions, volunteers** (`server/figures/events.js`; `server/events/auctionCore.js`):
  an event's received, pledged, guests, raised, first-time, sponsors, attended, gave; a giving page's
  raised and views; auction raised, sold and bidders; volunteer hours.
- **Pledges and goals** (`server/figures/pledges.js`; `server/pledges/pledgeWrite.js`): pledges open, due,
  overdue, payments; goal raised and progress.
- **Grants and campaigns** (`server/figures/grants.js`; `server/grants/grantDocs.js`): grants due,
  awarded this year, won, win rate, deadlines, reports due; campaign goal, donors and grants.
- **Major gifts** (`server/figures/majorGifts.js`): the pipeline by stage.
- **Retention** (`server/figures/reports.js`): the retention rate, its kept and prior, the window figures, retained dollars.
- **Mail** (`server/figures/mail.js`; the send gate in `server/mail/sendGate.js`, the policy in
  `server/mail/mailPolicy.js`): emails sent, the officer's portfolio, mailbox emails and people, how an
  appeal did, survey answers.
- **Insights, Drift, data health** (`server/insights/`, `shared/numbers/drift.js`, `server/dataHealth/`):
  the Insights cards, Re-engage, early signs, the Data health notices.

## Clicks to try for the next three nights
1. Home: every figure on the page opens its rows, and each drawer's rows foot to the figure. Then
   Reports, Fundraising: the same three figures (raised this year, retention, givers) read the same
   on each page as last night.
2. Donors, any donor with gifts: Lifetime, Last gift and the tags under the name read as last night;
   open Lifetime and its rows foot to the cent.
3. Reports, the board pack and the board deck download, and their first page's figures equal
   Reports' figures for the same year.
4. Lost & Found (the free audit page): upload a small gift file; it judges each donor (Drift, lapsed,
   lapsing) exactly as last night. It runs Drift's engine in the browser, from its new folder.
5. Off the happy path, in org_stagewalk: import a three-row gift file, then Undo it. The figures on Home
   return to what they were before the import, and every drawer still opens.
6. Off the happy path: open a figure with no rows (a new campaign with no gifts). The drawer says it
   has no rows; it does not error.

## What could have broken nearby
- Anything that reads a figure by name: the drawers, the CSV export of a figure's rows, "Save these
  people as a group", Atlas's answers that cite a figure, the board pack and deck PDFs.
- Sign-in, two-step codes and support access (`server/auth/`), because every request passes through them.
- The send gate and the mail block (`server/mail/`): nothing sends differently; a send that was refused
  is still refused, with the same words.
- Lost & Found's in-browser worker (Drift, the lapse rule and orgTime now load from `shared/numbers/`).
