## SAFE-2 · Nothing goes public or gets lost by default (2026-12-03)

The invariant: a new giving page can't take a card until someone publishes it, and every field a person saves on a
gift is kept, shown and removable. Six fleet findings, each reproduced on staging with Playwright clicks as the walker
before it was fixed. (1) Pages were born `active`, and `orgs.stripe_connected` is set when the onboarding *link* is
made, so an unfinished Stripe setup read as "can take gifts": a new page is now a Draft, Publish asks Stripe itself
(`server/give/pageLive.js`, answer kept on `orgs.stripe_charges_enabled`; a GET only caches it in-process), and a
draft's public URL says "This page isn't live yet." (2) The gift edit form never loaded who to Tell and never sent a
removed tribute, so "Not a tribute gift" was a silent no-op: `tribute: null` now takes it off, the tribute is said one
way everywhere (`shared/tributeWords.js`), and `server/donors/giftEdit.js` writes the "Gift edited" line and skips the
audit row when nothing changed. (3) "That makes N gifts" counted every gift on the record: one function,
`giftsUpTo` in `shared/numbers/giftCount.js`, counts up to the thanked gift's day; the rail counts only its named year;
70 unsent drafts on staging were wrong (`scripts/ops/safe2-thankyou-counts.js`, dry run). (4) The public Lost & Found
needed two gifts to judge anyone; a one-gift donor past the lapse line is now Probably gone by `lapseRule.isLapsed`,
the in-app rule. (5) The workbook picker had no Pledges, and the Type column's word rule missed plurals
("Pledges"): `markPledgeSheets` reads the sheet name by that rule. (6) The check page counted only people an import
*created*, so a re-import that brought people back from the trash read "Steward 0": it now reads the run's created and
restored people and its own gifts, and the receipt says "Brought back from the trash" on its own line. Tests extended,
none new: giveedit1-pages §15, gifts1-money §5, thanks1 §4, real-shaped §I11.6 and §S6, six fleet files.

## After merge: the staging re-check found item 2 blank on screen (SAFE-2b)

The fleet's clicks on staging (build 0384546) showed the tribute stored right (type, name, linked honoree, Tell)
but on neither person's screen. Three plumbing drops between the API and the page: the profile's gift mapper
(`useProfilePipeline` `loadGiftsFull`) copied named fields and not `tribute_type`/`tribute_name`; `adaptDonor`
(`client/src/api.js`) did not carry `honored_by`; and the Activity tab's "nothing logged yet" rule ignored it, so the
honoree read "Start their story". gifts1-money §5's checks were green for the wrong reason: they proved the render
code existed, not that data reached it. §5 now reads both lines in a browser.
