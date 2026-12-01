# HONEST-5 · For the fleet

**Surfaces changed:** Settings → Connections (the line over the page; every card's own sentence for example
connections; the Gmail and Outlook card's line; the Zapier card and its panel; QuickBooks' "Where each gift lands"
line). Each source's **History** (the daily check rows). Home's **Connections** rail. **Where giving comes in**
(the tiles' word). The public **Connections** page (the example panel and the "Build your own" group), the help
assistant's answer about Zapier, **Book a call** (`/book`), **Lost & Found** (`/tools/lost-and-found`), any unknown
address (the new 404 page), the site footer, and **Forgot password**.

**Clicks to try for the next three nights:**
1. **(Read only, Harborlight.)** Settings → Connections. The line over the page reads "0 working, 0 need you,
   N examples, 2 file tools, M not connected." with a line under it defining each word. Click **N examples**: only
   the example cards show (Stripe, PayPal, Givebutter, Square, QuickBooks, Mailchimp, Gmail and Outlook). Click
   **2 file tools**: Statement imports and Bookkeeper file. Click the same number again: every card returns.
   Search the page for "Connected": it appears in no card's text, badge or sentence.
2. **(Read only, Harborlight.)** Givebutter's card says "hasn't sent a gift in N days". Press its button, then
   History: every daily check row says "nothing in N days, since <day>", the same N. Home's Connections rail shows
   Givebutter's line as "Example data: nothing real has come through it.", the card's own proof line. Off the happy
   path: come back tomorrow; the card, every history row and Home all say N+1.
3. **(Read only, Harborlight.)** QuickBooks → Review the mapping, closed: "X of 6 funds mapped; gifts with no fund
   aren't mapped". Finance lists the same 6 funds.
4. **(Read only.)** Settings → Connections → Zapier: the line and the panel say Steward's Zapier app isn't listed in
   Zapier's directory yet, with the API key steps. Ask the help assistant "Does Steward work with Zapier?": the same
   answer. The public Connections page's Zapier line says the same.
5. **(Signed out.)** `/book`: on staging the card says "Times aren't connected on staging." with the calendar link
   and no Retry. (When a read fails it says "Times didn't load." with Retry; press Retry twice: it asks again each
   time and Retry stays.) On production it says "Times aren't connected yet." until the token is added.
6. **(Signed out.)** `/tools/lost-and-found` at phone width: press **Run the free audit** with no file. The sentence
   "Choose a CSV or Excel file …" shows and is in view; press it again: the sentence is announced again. Open
   `/no-such-page`: a 404 page names the address with **Go to the home page**. Signed in, the same address shows
   **Go to Home**. The footer reads "Wilmore, Kentucky" and has "API keys and webhooks". `/forgot-password`:
   "← Back to login" is green on the white card.

**What could have broken nearby:** anything that reads GET /connections (Settings → Connections, Finance's
QuickBooks line, the setup steps' connection word, the help assistant), Home's rail, the daily connection check
(it now stores a day for a quiet source), the public status page, any old deep link that relied on an unknown
path landing on Home (`/app` still goes to Home).

**Needs a write:** none of the above. Anything that would connect, check or map a connection runs in
org_stagewalk, never Harborlight.
