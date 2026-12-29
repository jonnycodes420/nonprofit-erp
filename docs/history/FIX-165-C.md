# FIX-165 · An older page never replaces a newer one (part C, items 3 and 4)

29 Dec 2026. The page editor saves by itself, so a tab opened before a colleague chose a fund put the old page back with its next save, and its Publish could send gifts to no fund with nothing changed in it. Nobody was told.

**What it does.** Each open page has two marks, one of its settings and one of its blocks (`server/give/pageVersion.js`), and every save, Publish, starting point, Discard and Restore sends the ones it started from. They are compared under the page's row lock. A newer version means nothing is written, and the answer says who saved it and what is different. The editor asks once, and if she says Not now it keeps her words on the screen, says so at the top, and sends nothing more until she opens the newer page. The organization's own donation form does the same with one mark.

**What was chosen.**
- Any save from an older version is refused, even when it is about something else on the page. Part A let such a save through beside the newer fund; the approved pictures show it refused, so she always knows the page moved. Part A's screen checks were changed to ask for more, not less.
- A save that would change nothing is accepted. Her own save sent twice is the common case.
- The editor sends a save whose answer was lost once more, exactly as it was, before her next one. Otherwise her own words, which did land, read as somebody else's. This happens only when she saves again, never by itself.
- Publish asks before anything else that can stop it, then again under the lock. Without the first, a tab with nothing waiting was told "Nothing to publish" and not that the page had changed.
- The trail named a published or restored page by the id of the version it made. It now names the page, so it can say who published it.
- A starting point's blocks and its layout are one change now, and its layout shows on the screen at once.

**What the review found (round 1).** Two of them were one person working alone.
- After Publish the page was read back beside the save line and put over the screen. A word typed or a fund picked meanwhile was lost (on main too), or the older mark came back and her next word was refused as her own newer version. The page is now read in the line, and what she changed since stays hers. If somebody else saved in that moment her marks stay old, so her next save asks.
- After a save whose answer was lost, Discard, Restore and a starting point were refused as her own newer version, because a lost save was sent again only before the next save to the same address. Every act on the whole page now sends it first.

**Traps.** A save's answer may move only its own mark. Publish fills in a design's empty choices and the database reorders keys, so both sides are filled in and sorted before they are compared. A save that changed nothing keeps the whole record on both sides of its line in the trail, so ask whether a field differs, not whether it is there (the first version named the wrong person). The question gives the cursor back to the box she was in, so it is taken out before the newer page is drawn.

**Not covered.** The looks list (`TemplatesView.jsx`), a new fundraiser (`PeerToPeer.jsx`) and Settings (which sends only what she changed) send no marks and save as before. Neither does a tab opened before this shipped. Merging two funds is FIX-170.
