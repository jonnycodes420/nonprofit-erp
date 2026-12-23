# FIX-82 · Nothing looks unfinished

**Why.** The fleet's walks of 21 to 22 Dec on staging found screens that looked half made: no photo, a pale green, an
inside fund code on a donor's page, a heading the page contradicted. Class: a screen that looks half made. Each item was
reproduced on main (36be2d47b) before it was changed, or is said here not to reproduce.

1. **A photo from day one.** Home's hero had a stock photo for an org with none chosen, but its "the org's own newest wide
   library photo" step picked files that failed to load, and the wallpaper dropped a failed `<img>` to the plain ground.
   Now the order is chosen photo, chosen landscape, the demo's landscape, else Steward's own photo for the org's kind
   (`server/org/brandUses.js stockPhotoFor`), and every non-stock answer carries that stock photo as `fallback`, which
   `HomeHero.jsx` swaps in on error. The org's own giving page drew no photo at all, open or not open: both now carry
   `photo` (`server/give/notOpenBrand.js donorPagePhoto`): the header image when there is one, else the same stock photo,
   at the API's full address (`publicApiUrl`), because the app's host doesn't proxy `/stock-photos`.
2. **No pale green.** Off buttons were emerald at part strength (Ask at 45%, the editor's Publish at 50% and 75%), which
   reads #92b6a6 on cream. The rendered guard (`tests/lib/looks.js`) read a fill without its opacity, so it now reads
   it through the opacity over the ground under it and flags a faded green of any lightness. Off is now the neutral:
   bg2 with ink3 words (`AskRail.jsx OFF`, `StewardEditor.jsx`), and GlobalStyles turns every disabled emerald button
   into it, so the sixty-odd `opacity: x ? 0.5 : 1` buttons are covered at once. `tests/brand-allowlist.test.js` §5c
   holds the three. The left menu's selected item, the look chips and the email editor's merge fields were already cream
   (#885); the guard passes them light and dark.
3. **A donor reads the public name only.** `fundPublicName` and `fundLabel` fell back to the inside name, and the org
   page, the giving page payload, the forms payload, the funds block, checkout's choice and the donor portal all read
   `fin_funds.name`. One seam now (`server/shared/publicFacts.js DONOR_FUND_NAME`, `fundsForDonors`, `offeredFunds`): a
   fund with no public name keeps its routing but is never named or offered. The editor says which funds have none, in
   one line under This page. `scripts/ops/fix82-fund-names-readonly.js` is the dry run; on staging it lists the walk
   org's own page (ADLIT, BFB, BLDG, GEN, UNR …) and two demo pages, whose funds the seed now names. A page whose
   questions address is a placeholder (`shared/placeholderCopy.js isPlaceholderEmail`: the reserved example and test
   domains, "your org" stand-ins) is refused at Publish, and a live page never prints one.
4. **Headings match.** An auction was closed only by its closing time; now also when it has lots and none is still open
   (`server/events/auctionCore.js AUCTION_CLOSED_SQL` / `auctionClosed`), for the list, its page and the public page,
   which says "Every item has closed." and stops its countdown. "Updating figures" stayed for good once five quick
   re-reads ran out; now the re-reads slow to every 15 s for five minutes and then the words say when the figures were
   worked out (`client/src/lib/storedAsk.js nextAskMs`, `staleSentence`), on Reports and the month's close. The
   Volunteers assign window listing a program twice did not reproduce: every volunteer picker lists each opportunity once
   by id, and no org on the local stack or the demo has two opportunities or programs of one name.
5. **Small things.** Escape clears the Donors search box. Profile totals after a gift did not reproduce: Add, edit and
   delete each re-read the header at once (the walk: Lifetime moved in 255 ms, no reload). Home's Mark sent and Skip
   waited for two round trips before the row moved, and Undo the same; the row now leaves and returns at the click.
6. **Public connections.** The page already reads the list Settings is built from (`publicList.js`); the four OAuth tools
   now also need `connectionsLive.isLive`, so Xero and Constant Contact can't appear where a server has keys for them.
   Mailchimp stays where Settings offers it: it is live (walked on the live site, October 2026), and prod lists it in both.

Also: Settings › Your data now says how to ask for erasure (one person from their record's More menu; the whole
organization by writing to us), and the public Your data page says where Erase this person really is (More, not the
bottom of the record).

## FIX-82b — Undo at the click (the staging walk, 23 Dec)

The staging walk after #899 found item 5 half done. Skip on a Home thank-you took the row away at the click, but
Undo waited for the server's answer, and the Thank-yous tab kept counting the row until Home re-read it. Undo is now
offered at the click: an early Undo waits for the first write, then reverses it. The tab counts the drafts list
itself. The smoke-walk leg `thanksUndoAtOnce` holds the skip for 1.5 s. On main it fails three checks (no Undo
within 400 ms, the tab still says "1 draft ready", the draft stays skipped); on the branch it passes.
