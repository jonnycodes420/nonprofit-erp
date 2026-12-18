# DONOR-1 · For the fleet

**Invariant:** every public page an org runs lives under one Public pages entry; each giving page can wear one of four looks
(Evening, Morning, Editorial, Bold) in the org's own logo, colours and photos, Classic stays the default; and every line those
pages print is true: the tax line and EIN only with legal name, a real EIN and receipt address set, the fee line only with fee
coverage on at the org's real rate (the button total is the amount plus that fee to the cent), "100% goes to…" only in the org's
own wording, the bar and "N neighbors have given" from the page's or campaign's real figures.

**Surfaces changed:**
- The rail: **Raise → Public pages** (new, on by default) with Your pages · Templates · Brand and photos.
- **Your pages:** tabs Giving · Membership · Volunteers · Events · Peer to peer, each with a count and a decision sentence; each
  row's figure opens its rows; "Thank-you email: on/off" opens that email in Communications.
- **Templates:** search, "What are you making?" with counts, saved folders, Recommended (the four looks in the org's words and
  photos), More looks, Style and Made for filters.
- **Brand and photos:** logo and a light version, four colours with the contrast check, who signs, reply-to, the tax line, the
  "100% goes to…" line, the photo library. Uploading a photo now asks to confirm permission to post the faces in it (here and in
  every photo picker).
- **The public giving page** (`/give/<org>/<page>`) and the editor's preview, for a page wearing a look. The editor has a Look section.

**Clicks to try for the next three nights:**
- **DONOR-1-F1** · Open the rail. Right: Public pages is under Raise and opens to Your pages, on the Giving tab.
- **DONOR-1-F2** · On each tab, count the rows. Right: the tab's count matches its list. Open each row's figure: the rows add up to it.
- **DONOR-1-F3** · Press a row's "Thank-you email" link. Right: it opens that email in Communications (the org's own template, by its id), not a copy. Press it twice: still one template.
- **DONOR-1-F4** · (Needs a write: org_stagewalk.) In the editor, switch a Harborlight page from Evening to Morning to Editorial to Bold. Right: the words, fund, amounts and photos all stay.
- **DONOR-1-F5** · Open a page in each look. Right: the org's logo (or its name as a wordmark) and its colours, never Steward's.
- **DONOR-1-F6** · Open a page nobody has edited since this build (Year-end). Right: it still shows Classic.
- **DONOR-1-F7** · Templates: search "monthly". Right: the list narrows. Pick each choice under What are you making?: the section switches and its count matches what it shows.
- **DONOR-1-F8** · Templates, Giving pages. Right: Recommended shows the four looks with Harborlight's own headline and photo.
- **DONOR-1-F9** · (Needs a write: org_stagewalk.) Brand and photos: set the Button colour to #FFFF00 and save. Right: the Morning page draws a darker, readable button, and Brand says the colour is adjusted on donor pages. Put the colour back.
- **DONOR-1-F10** · (Needs a write.) Remove the logo. Right: pages show the org's name as a wordmark, no broken image. Put the logo back.
- **DONOR-1-F11** · (Needs a write.) Remove the EIN in Settings (Settings refuses an empty EIN while tax receipts are on, so turn receipts off first). Right: the tax line and the EIN vanish from the page, the Brand screen says what is missing, and with receipts off no receipt goes out at all, so none can carry a missing EIN. Put both back.
- **DONOR-1-F12** · (Needs a write.) Turn fee coverage off. Right: the fee line vanishes, and the button shows the plain amount. Turn it back on.
- **DONOR-1-F13** · With fee coverage on, pick $60. Right: the button total equals 60 plus the shown fee, to the cent.
- **DONOR-1-F14** · Each look at 390 wide and at 200% zoom. Right: nothing overlaps, and the give button is in view after one scroll.

**What could have broken nearby:**
- Classic giving pages: the trust panel's tax line and the donor-advised-fund line now need the receipt address too (the YEAREND-2 gate); the legal name alone still shows.
- Every photo upload (email builder, page editor, media library) now needs the faces box ticked.
- The editor's preview and the public page for any page with a look; the Stripe checkout total when fee coverage is on.
- The Giving pages list in Fundraising and the Communications template links it shares.

**Needs a write:** F4, F9, F10, F11, F12 on org_stagewalk, each put back after.
