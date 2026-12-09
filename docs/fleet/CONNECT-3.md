# CONNECT-3 · For the fleet

**Surfaces changed:** Settings → Connections → Point of sale → **Square** → **Connect**, Square's consent screen, and
the page Steward lands on after it (the "Not connected" / connected card at `/oauth/square/callback`). The sentence on
that page when any provider refuses a sign-in (Square, Xero, QuickBooks, Mailchimp, Constant Contact, Gmail, Outlook),
and the sales mailbox's Connect in /ops.

**Staging cannot walk Square's swap yet:** staging has no Square app secret, so Connect on the Square card answers
"Square isn't available yet. We'll let you know when it is." That is the expected result on staging until
`docs/needs-jonathan/CONNECT-3.md` is done. Prod is where the swap is checked.

**Clicks to try for the next three nights:**
1. **(Needs a write: org_stagewalk, or prod after Ship.)** Settings → Connections → Square → Connect. On Square's screen,
   the address bar has no `code_challenge`. Press Allow. Steward lands on "Square is connected. Steward asked for 5
   permissions and holds the tokens encrypted." Back on Connections the Square card reads Connected and offers Manage,
   not Connect.
2. **(Needs a write.) Off the happy path: a used code.** Do 1 up to Square's screen and press Allow; copy the landing
   address (it has `code=` and `state=`). Disconnect Square. Press Connect again, and on Square's screen do NOT press
   Allow: instead paste the copied address but swap its `state=` value for the one in the new Square address. The page
   reads "Square refused to finish the connection: <Square's own words about the code>. Nothing was connected." It never
   reads "the provider did not accept the request", never shows a number like 400, and never shows a secret.
3. **(Needs a write.) Reloading the landing page** after a success reads "That sign-in has already been used or has
   expired. Start again and it will take a moment." That is Steward's own one-use rule, before Square is asked, so it is
   right that it does not quote Square.
4. **(Read only.)** As an officer (staff), Settings → Connections: the Square card shows Not connected with no Connect
   button. Unchanged, and correct.

**What could have broken nearby:** every other Connect (Xero, QuickBooks, Mailchimp, Constant Contact, Gmail and Outlook
mailboxes, the sales mailbox in /ops): they share `tokenRequest` and the error reader, so a refusal now quotes them too;
Xero still sends PKCE with its secret. A connected Square's daily read renews its token through the same refresh path.
Setup's Connect step (`/setup`) starts the same flow.

**Needs a write:** 1 to 3 must run in org_stagewalk (or on prod by Jonathan), never Harborlight.
