# HONEST-5 · One true word per connection, and the public doors open

From Jarvis's fleet report of 28 to 29 Nov (Section 7 and the public pass) and Muse's update of 29 to 30 Nov.

- **One word** (`shared/connectionWords.js`, read by the server, the app and the public pages). An example
  connection never says Connected: `server/connections/honest.js` `wordOf` rewrites an example's own sentence and
  flow through `exampleWords` ("Example data: …", with the "Connected" opening taken out). The demo's QuickBooks
  carried "Connected. Nothing has been sent this month yet." in its own text (cards.js) under an Example data badge.
  The client's example inbox said "Connected as …"; it now says it is a made-up inbox.
- **One silence number.** The card counted days from the org's today (70), the check history showed the count frozen
  on the day the check ran (69), Home showed the sync stamp ("Last read 6 days ago") and the public page a mockup's
  "none in 12 days". A check now stores the day the source went quiet ("nothing since Sep 20, 2026"); every read of
  the history (`recentChecks`) says the live count from the org's today with the day, and old rows ("nothing in N
  days") are read back to their day, so no row needs repairing. Home's rail shows the card's own proof line. The
  public mockup says it with `quietReason` and is labelled an example.
- **The header.** It counted in the browser from the old status: the demo's example cards fell in no bucket, and the
  two file tools (Statement imports, Bookkeeper file) were the "2 working". Every card is now in exactly one bucket
  (`bucketOf`: working, need you, examples, file tools, not connected), silent and waiting count as needing you,
  each number filters to its cards, and a line under it defines each word. GET /connections carries `header`.
  QuickBooks' "5 of 7 funds" counted the "Unrestricted (no fund)" row as a 7th fund; it is now named on its own.
- **Zapier.** `support/buildIndex.mjs` had crashed since HONEST-2 removed the table it read, so the committed help
  index froze with "waiting on Zapier's review". It now reads the public list; Zapier's one sentence (not listed in
  Zapier's directory yet, use an API key with Webhooks by Zapier) is said by the help article, the card and the page.
- **/book.** Staging and production both lack `CALENDLY_API_TOKEN`. The server says why ("Times aren't connected on
  staging.", no Retry); a failed or slow read says "Times didn't load." with Retry every time.
- **Public doors.** A real 404 page (signed in: Go to Home; signed out: Go to the home page); Lost & Found says what
  it needs and brings it into view before opening the picker; the footer's "Wilmore, Kentucky" is one text node
  (three nodes read as "Wilmore,Kentucky" to a reader that trims each); "API documentation" is renamed "API keys and
  webhooks", what it opens; Forgot password's "Back to login" is emerald on the white card.
