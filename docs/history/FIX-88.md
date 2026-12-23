# FIX-88 (items 1, 2 and 4) · One thing said one way (2026-12-23)

**Why.** The fleet's morning report of 23 Dec. Built ahead of FIX-86 and FIX-87 at Jonathan's word. Items 3 and 5, and item
2's "back under Waiting" line (FIX-86 was in Finance), are left for later.

1. **The last pale green.** Four holes let it through: `marketing/` was skipped by the hue check as well as by the palette list;
   an SVG bar's `fillOpacity` was read by nothing; the wordmark's animation passed through a mint nobody wrote; and a tag's
   green words on cream read as pale green although the token was right. The guard (§5d of `tests/brand-allowlist.test.js`)
   reads all four now, across the app, the site, donor pages, emails and PDFs. It found sage (#8fa896) in seven emails, the
   offline page and the share images, and a mint (#a7f3d0) in the board pack's heading. All are warm neutrals now.
2. **The words.** A big import or undo is called by what it brought in ("your import of 10,000 gifts") and its sentence keeps
   the file's name. The Live giving pages card counts pages, and says the main donation form is live beside them. The
   questions email (`portal_settings.contact_email`) had no Settings screen: it has a box in Brand kit, Address and tax words,
   and the refusal opens it. The old link named a section that doesn't exist.
3. **The numbers** (item 4).
   - The Monthly Breakdown is the ledger's income and the gifts not posted yet; the chart is the gifts. On the demo the gaps
     are other income with no gift behind it: $12,000, $7,500 and $59,000. `fundBridge.js` has a fourth kind, `monthly`, and
     both screens read `shared/numbers/moneyInMonths.js`.
   - Reports' recurring list read each card's raw status with words of its own. It reads `recurringPlans.js` standings now.
     A plan past due is counted as running, as Fundraising always has.
   - Templates says how many sit under two kinds.
   - The migration sheet compared a gift's amount, day and fund with its row, so an edit to its campaign or note was never
     listed. The save already recorded it (`giftEdit.js` recordEdit); the sheet reads that. Works for imports from before
     Steward kept the file's rows.

**Found on the walk.** Every screen and public page was read once at 1440 and 390, light and dark. The first recolour left an
article cover's title cream on cream, and a white leaf at 90% over emerald drew a mint; both are fixed. The help article
said monthly giving counts only plans "charging successfully"; it counts the past due ones too, and says so now.
The undo wording is checked in `fix52-import-undo` as well as `fix71`, because `fix71` is quarantined until 4 Jan.
