# MAIN-FIX-FINISH-LATER · A test that looked for a button Home had rightly not drawn (29 December 2026)

**"I'll finish later" (`tests/lib/home3Greeting.js`; PR 1070, then main at f24d56c8).** When the setup checklist arrives after
Home's first frame, Home draws it in the rail for that visit (SHIFT-2), and that card has no "I'll finish later". The test
visited up to four times hoping for the other card. On a slow runner all four were late, the press found nothing, the error
was swallowed, and the red said only that the card hadn't moved. Reproduced word for word by holding the checklist back four
seconds on four visits. Now Home's own code waits in the test for the checklist's answer, so the card with the button is always
the one drawn, and a press or a save that fails is named in the red.
