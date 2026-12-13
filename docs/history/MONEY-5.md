# MONEY-5 · Every money record opens, and every page that reads it tells the same story

Brief of 13 Dec 2026. Report: `.claude/reports/MONEY-5.md` (main checkout). Class 1: one number, computed once.

## Why
- **The Stripe panel (item 1).** `GET /connections/:id/gifts` selected `g.fee_amount`, a column that never existed
  (it is `processor_fee_amount`), so every click on the card's "15 gifts, $260.00" button was a 500 (staging logs,
  Dec 11 to 13, org_stagewalk). The card and the panel also had two ideas of "a gift": the card counted refund rows'
  parents and deleted people's gifts; the panel would not have. Both now read `server/connections/connectionGifts.js`
  (KEPT: amount above 0, the person not deleted), and each row carries its Stripe payment id. So does the gift on the
  profile.
- **Adding a fundraiser (item 2).** SAFE-2 made every new giving page a Draft, and the add-fundraiser route still read
  only `status='active'`. The six peer-to-peer campaigns the fleet made from the tab in org_stagewalk on Dec 11
  and 12 were never published (staging SQL: zero publishes, no campaign row), so adding a fundraiser to any of them
  answered "That campaign could not be found." The two that worked (Dec 13, 04:35 and 04:36 UTC) were on an older page,
  made Nov 23 and published Nov 25. Separately, the Peer-to-peer tab made a giving page and no campaign, so a P2P campaign was never in the
  one campaigns list. `server/give/p2pCampaign.js` now gives a P2P page its campaigns row (on create, and when P2P is
  turned on for a page with no gifts yet), and Draft pages take fundraisers. Pages already stored are listed, and with
  `--apply` fixed, by `scripts/ops/money5-repair.js`.
- **Planned gifts (item 3).** About read only the designation flags, Home read the Planned tab's "signs" and hid the
  card when there were none, and the card printed the DATE column as the driver returns it (a moment at UTC midnight).
  `server/majorGifts/plannedOnFile.js` is now the one rule: a planned_gifts row, or a "confirmed" or "estate"
  designation, for a person not deleted. About, the card, Home ("planned-on-file", which opens) and the Donors filter
  all read it. W138 was not lost: the walker's own session deleted it with `DELETE /donors/:id` at 10:08:53 on Dec 12,
  70 seconds after adding the bequest, so it was unreachable and Home had nothing to count.
- **Rail facts (item 4). OPEN.** Not reproduced: every staging rail and profile read for the fleet's W7 and W138 records
  was a 200, and four local and staging attempts drew no error. The rail now reads each fact on its own, so one failure
  names itself (`unavailable`, drawn as "Not loaded just now: …") and the rest still show. The client retries a failed
  read once and never draws a read for a person the screen has left.
- **Editing a gift's fund (item 5).** An edit that sent the fund unchanged still re-stamped the ledger to the org's
  default whenever the body carried an empty fund, and the edit form labelled "no fund" as "Fund: General Operating
  (your default)", which is what a new gift means by it, not an existing one. The ledger now moves only when the fund
  changed, and the edit form says "No fund" (`client/src/lib/fundChoice.js`, plain JS so the suite reads the form's own
  rule).

## Tests
Extended, red on main, green on the branch: stripe-disputes §6 (item 1), flows18 §4 MONEY-5 (item 2), gifts2-split-goal
§6 (item 5; planted defect "an untouched save assigns the default fund" turns it red), real-shaped §M5 via
`tests/lib/money5ProfileChecks.js` (items 3 and 4: a soft-credited donor and a donor with an indicated bequest).
