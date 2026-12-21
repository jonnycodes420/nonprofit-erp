# DONOR-4 · For the fleet

**The rule, said once:** every giving, membership, volunteer, event and peer-to-peer page renders as one of the four looks
(Evening, Morning, Editorial, Bold) with every section its mockup draws: the full-bleed photo, the story, the gift card, what a
gift buys, a quote, the footer. A page that never chose a look is drawn in Evening, the one giving form. Every email carries a
top photo. Every card in Communications shows the real page or email and opens it on click. A page says Live only when it
can take a gift or a join.

**Mockups Jarvis compares against** (in `_briefs/`, not committed):
- The four looks: `DONOR-1-mockups/library/template-<evening|morning|editorial|bold>-<church|pantry|sanctuary|shelter|youth>.png`
  (sizes, type and spacing in `gen.py` / `orgs.py`).
- Other page types: `DONOR-1-mockups/library/membership.png`, `volunteer-signup.png`, `volunteer-hours-phone.png`,
  `peer-to-peer.png`, `event.png` (from `pages.py`).
- Emails: `DONOR-1-mockups/library/email-gift.png`, `email-member.png`, `email-volunteer.png`.
- Communications cards: `DONOR-4-mockups/comms-no-header.png` (real thumbnails, hover "Open the page →").

**Surfaces changed:**
- **Every public giving page** (`/give/<org>/<page>`): a page on Classic is drawn as Evening with its own amounts, fund,
  goal and fee box; nothing is written to it. Sections with no words of the org's own fall back (the tiles to the page's
  amounts, the quote to the org's mission). Photos fill from the org's library, then Steward's photos for its kind of work.
- **Membership, volunteer sign-up, peer to peer and events** render in a look whatever they stored; Classic is Evening.
- **Preview** (`/portal-editor?page=<id>&preview=1&look=bold`): a row of four look buttons, "Only a preview: your page keeps
  its own look." Nothing saves. A draft's Preview shows the page.
- **Not open yet:** a page that can't take money shows its state's reason on its card, and its public address shows a
  "Not open yet" page in the org's look (the org's photo, mission and footer).
- **Communications and the page buttons** (Fundraising, Volunteers, Events): the thumbnail is a button; hover shows
  "Open the page →" / "Open the email →"; click opens the editor. No gray-bar sketches remain for pages.
- **The event ticket email** carries the event's photo (or one picked for the org's work) under the header.

**Clicks to try for the next three nights:**
- **DONOR-4-F1** · Open one giving page's Preview, click each of the four look buttons: four full pages matching
  `template-<look>-*.png`, every section present (hero, gift card, what a gift buys, quote, footer), in org_stagewalk and Harborlight.
- **DONOR-4-F2** · Harborlight's GivingTuesday page (`/give/harborlight/givingtuesday-2027`): full-bleed photo hero, the gift
  card and every section; no flat colour band.
- **DONOR-4-F3** · Membership, volunteer sign-up, volunteer hours (phone and 1440), an event and a peer-to-peer page each
  render in all four looks (`?look=<key>` on the public address).
- **DONOR-4-F4** · Every card in Communications shows its real page or email; hovering says "Open the page →"; clicking the
  thumbnail opens its editor.
- **DONOR-4-F5** · `?look=bold` on a Preview shows Bold and the page's look is unchanged afterwards; a draft's Preview shows the page.
- **DONOR-4-F6** · (**needs a write**, org_stagewalk) With payments disconnected, no giving or membership card says Live; each
  says why; the public address shows "Not open yet" in the org's look.
- **DONOR-4-D1 to D6** · The design check from `docs/fleet/README.md` on every look and page type, at 1440 and at 390.

**Known differences from the mockups (named, not hidden):**
- With no form title of the org's own, the gift card has no heading line above the amounts.
- A page with no fund shows the org's name as its eyebrow.
- The quote, when the org wrote none, is the org's mission, signed with the org's name.
- Pages moved off Classic lose Classic's three layouts (story/campaign/simple), its trust panel and "other ways to give".
- The org-wide form (`/give/<org>`, no page) is still the Classic page; it moves in a later build.
- The card picture is the top of the page (the hero), cropped like the mockup, not a full-page miniature.
