# FIX-69 · For the fleet

**The sentence it makes true:** the page editor has everything the email editor has, every template starts with real
words, and nothing on a public page or in the editors shows a wrong count, a wrong photo, a test code or a control that lies.

**What staging showed before the build (opened first, as the brief asks):**
- Item 1: not true. The page editor had Layers and Add only, no Dark mode, no Preview as, no Undo, no facts panel.
- Item 2: the email Dark mode button was **already true** on staging at 9deae75b2 (pressed draws dark, off draws light,
  four presses each way, both OS colour schemes). Not rebuilt; the build moved Dark mode into the shell so both editors
  read one value (the canvas carries `data-dark` from the same prop the button shows).
- Item 3: not true. A new giving page opened with grey prompts; the email notice was two sentences.
- Item 4: not true. A look event page's "How many" stopped at the ticket's own places and ignored the event's limit; the
  old Classic branch offered 1 to 6 then 8; "Hall" printed alone with a map link.
- Item 4 (Atlas button) and item 5 were skipped as the brief says; F5 was still walked (below).

**Surfaces changed:**
- **Page editor** (giving, membership and volunteer pages): Layers · Add · Fields · Styles tabs; Desktop | Phone | Dark mode;
  Preview as; Undo and Redo (Cmd or Ctrl + Z); the facts panel at the top of the right pane.
- **Email editor and campaign editor:** the same tab row (the campaign editor gained Styles), and Dark mode and Undo / Redo
  now drawn by the shell. The starter-words notice is one line.
- **New pages:** a giving page starts with its story and look words written for the org; a membership or volunteer page
  with the line under its headline. Three email starters lost their [brackets].
- **Event pages:** "How many" offers 1 up to the smaller of the ticket's places and the event's places left; a place with
  no street address says "Address coming".

**Check lines (local, 20 Dec, on CREO, a tiny org and a $3M-shaped org; to repeat on staging after the merge):**
- **FIX-69-F1** · Open a giving page in the editor and an email template side by side. Right: both show Layers, Add,
  Fields, Styles, and Desktop, Phone, Dark mode, Preview as, Undo, Redo. Change the page headline, press Undo: the old
  headline is back in the box and on the page; Redo brings the change back. Local: PASS on all three orgs.
- **FIX-69-F2** · Press Dark mode, Desktop/Phone and Look three times each in both editors. Right: the pressed button and
  the preview agree every time (a light look darkens; Evening and Bold say they are already dark; the phone frame is 390
  wide; "Look: Morning" draws Morning). Local: 19 of 19 agree on each org.
- **FIX-69-F3** · In the tiny org, make a new giving page, a membership page and a thank-you email from templates. Right:
  no grey prompt anywhere on the page, the words name the org, the email has no [brackets] and its notice is one line.
  Local: PASS (Tidewater Reading Circle: "Tidewater Reading Circle does its literacy work because neighbors like you
  make it possible. A gift today keeps that work going.").
- **FIX-69-F4** · An event with a limit of 10 and a ticket with no limit of its own: How many offers 1 to 10. An event
  whose place is "Hall": the page says "Hall · Address coming", with no map link. Guarded by
  `tests/events2-checkout.test.js` §FIX-69 (red on main: max 5 and no "Address coming"; green after).
- **FIX-69-F5** · Fundraising, Public pages and both editors at 1440 and 1024 wide. Right: the Atlas button covers no
  button, link or tab (it is hidden over a full-screen editor). Local: no overlap anywhere.
- **Off the happy path:** in the page editor, turn on Preview as and pick someone. Right: the note says a page shows every
  visitor the same words and numbers, so nothing on it is that person's own (true since DONOR-4: a look page shows no
  "Signed in as" line and fills in nothing).
