# DONOR-2 · For the fleet

**The rule, said once:** every public page (giving, membership, volunteer sign-up, volunteer hours, events, peer to peer) is
edited in one editor organized by layers, wears the org's look, and is reached from the screen where that work happens. A page
publishes only when every line it prints is true; a warning never blocks.

**Surfaces changed:**
- **The page editor** (`/portal-editor?page=<id>`): left pane Layers · Add (and Shifts on a volunteer page), the live page in the
  middle with Desktop · Phone, the selected layer's settings on the right ending in **Before you publish**. Top bar: name and
  state, Look, Send me a test (giving pages), Preview, Publish. A volunteer or membership page in a look is drawn in that look.
- **Publish** refuses (409 `not_true`) a giving page saved by layers while one line it prints is false: today, the tax line with
  no legal name, EIN and receipt address on file. Pages saved before DONOR-2 publish as before.
- **Volunteer editor:** Sign-up page · Hours page · Confirmation email tabs; each shift's spots, time, ages and three switches
  (Text a reminder, Waitlist when full, Ask for hours); QR for the door; Copy link.
- **Public pages in a look:** membership (levels, "Most chosen", the member card line), volunteer sign-up (open spots, Join
  waitlist only when the shift's waitlist is on, mobile optional, no account), volunteer hours (`/volunteer/log` from the
  reminder link, no password), events (`/e/<slug>`: ticket types, a total, the deductible part from FMV), peer to peer
  (the supporter's page wears its parent page's look).
- **Fundraising → Campaigns & pages:** a decision sentence, a page tile on each campaign card (Live / Draft / Published, can't
  take a gift yet; Edit page; Copy link), a Public pages row, and the header button "Giving pages and emails".
- **Volunteers:** a decision sentence, Sign-up page and Hours page cards, and the two header buttons. It opens in four requests.

**Clicks to try for the next three nights:**
- **DONOR-2-F1** · Open a Harborlight giving page in the editor (After-school studio, Evening): Layers lists its sections, and
  dragging "Quote" above "What a gift buys" moves it on the page.
- **DONOR-2-F2** · Hide a layer: it disappears from Preview and from the live page after Publish, and stays in the tree, dimmed.
- **DONOR-2-F3** · Click the headline on the page: the right panel shows only headline settings; Ask Steward offers words and
  changes nothing until one is clicked.
- **DONOR-2-F4** · (needs a write) With no EIN, Publish shows the tax line as false and blocks; after adding an EIN, it publishes.
- **DONOR-2-F5** · Membership page: the levels and benefits match Settings, and the member card shows the real renewal.
- **DONOR-2-F6** · Volunteer sign-up: open spots match the shift data; a full shift shows Join waitlist.
- **DONOR-2-F7** · On a phone, the hours page from the reminder link logs 3.5 hours, and the volunteer's total goes up by 3.5.
- **DONOR-2-F8** · In the volunteer editor, turning the waitlist off on a full shift hides Join waitlist on the page.
- **DONOR-2-F9** · Fundraising: each campaign shows its page, and Edit page opens the editor on that page.
- **DONOR-2-F10** · Volunteers: Sign-up page and Hours page open their editors, and QR for the door downloads a QR code that
  opens the page.
- **DONOR-2-F11** · Every giving, membership and event link from before this build still opens and still takes a test gift.

**What could have broken nearby:**
- A giving page saved by layers with a tax line and no EIN can no longer be published: the fix is in Settings, or hide the line.
- Event checkout reads a look's ticket boxes (`q_<level id>`) as well as Classic's `levelId`; asking for two ticket kinds at once
  is answered in words and charges nothing (the checkout prices one level, as before).
- Volunteers' and Fundraising's first reads moved into the boot bundle (`routes/homeBundle.js` HOME_READS).
- A volunteer shift with its waitlist off refuses a public or self sign-up once full (409 `full`); staff may still waitlist by hand.
- Shift reminders drafted for a shift that asks for hours carry the volunteer's own hours link.
