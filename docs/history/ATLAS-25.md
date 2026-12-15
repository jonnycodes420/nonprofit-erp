# ATLAS-25 · Every briefing and every counting question Atlas answers foots to the screen it names

Fleet, 14 to 15 Dec. Class 1 (divergence): each wrong answer was a second way of counting something a screen counts.

- **A briefing's topics come before names.** "Brief me on lapsed donors" was looked up as a person because
  `briefing.js` TOPICS had no such topic. New topics live in `server/atlas/briefTopics.js`; every line is a screen's read.
- **A digit in a name.** The name parser drops a word with a digit, so "W402" was nobody's first or last name.
  `shortName.leadWord` matches the first whole word; `briefAsk.js` reads it in code, so it works with AI off.
- **A dropped filter is the worst kind of wrong.** The period reader finds "this week" inside "between $10 and $25 this
  week", so the amounts vanished without a word. `giftFilter.js` reads the amounts first and `giftList.js` refuses a
  phrase with a `$` in it. The `gifts` figure source has `min`, `max` and `anon`.
- **`campaigns.status` is an email's status.** A campaign made on the Fundraising page is stored as `draft` for ever; the
  page reads its dates. Never count campaigns by `status`; ask `GET /fundraising/goals`.
- **An event's tab is `eventTab` (`shared/eventStatus.js`)**, moved out of Events.jsx so Atlas and the page share it.
- **Anonymous is one rule**, `shared/numbers/anonymousGifts.js`: marked so, or on the import's no-name record. An erased
  person's gift isn't one (they didn't ask to be anonymous).
- **A conversation belongs to a sign-in**, by its `user_sessions` row (`conversation.js`). Nothing is deleted.

Guard: `tests/lib/atlasFoots.js`, run as §13 of `tests/atlas16-every-path.test.js` with AI off and on, as admin and
officer. Planted: active campaigns counted by `campaigns.status` turned it red.
