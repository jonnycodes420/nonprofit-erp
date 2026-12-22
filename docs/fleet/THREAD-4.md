# THREAD-4 · For the fleet

**The rule, said once:** the morning email is Home's five calls, ranked by dollars, with one computed fact we noticed and
up to three quick wins. Every link is a GET that writes nothing. It never goes from an org whose Kind is Demo or Fixture.

**Surfaces changed:**
- **The morning email** (`server/mail/morningToday.js`): photo, greeting on ink, Something we noticed, Your day, Five calls,
  Worth doing today, Open today in Steward, the quiet line. A plain-text part goes with it.
- **Settings → My email:** the preview and Send me a test are the new email. "What goes in it" has one tick, Your day.
- **Setup list:** "Pick a photo for your Home" opens the picker on Home: six landscapes, Use your own
  photo, or Skip (Home and the email use one landscape). Settings › Your email says the email carries the Home photo.
- **Deep links:** `/dashboard?panel=thanks` opens Home on Thank-yous; `/app/volunteers?giving=never` opens Never given.

**Clicks to try for the next three nights:**
1. **THREAD-4-F1 (staging walk org; the email goes to the staging capture only).** Sign in as the walker, Settings →
   My email → **Send me a test**. Open it in the capture. Right: the photo on top, "Good morning, <name>." on ink below,
   the five in the same order as Home's This week's five for the same day, the quick wins with counts and dollars, and
   every button opens the page it names (the profile of that person, Home on Thank-yous, Volunteers on Never given,
   Settings' Your email), signed in, or after sign-in.
2. **THREAD-4-F2.** The same email in Outlook on the web and in Gmail on the web, light and dark. Right: no black band
   anywhere, the photo shows (it is a JPEG), the greeting is white on ink, and every line is readable in dark mode.
3. **THREAD-4-F3.** An org with no calendar connected and nothing to notice (a fresh test org with three recent gifts).
   Right: no Your day, no Something we noticed, and no line anywhere saying "none" or "nothing".
4. **Off the happy path:** press Send me a test on a Kind Fixture org. Right: it comes to your own address only; the
   morning run itself sends nothing from that org (`/nudges/run` answers `fixture_org`).
5. Setup list → Pick a photo → Skip. Right: the step is ticked, and Home shows the same landscape as the morning email.
