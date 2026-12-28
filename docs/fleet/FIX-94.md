# FIX-94 · For the fleet

**The rule, said once:** the thank-you time counts every gift that came in, so a gift nobody thanked always shows.

**Surface changed:** Fundraising, Money in, Acknowledgments: the line at the top.

**Read this first:** gifts dated before the organization started with Steward are left out of the line on purpose. A newer organization's line says "since" its first day instead of "in the last 30 days". Gifts under "From before you used Steward" are not the "older gifts" in the line. Use dates on or after the organization's first day, or report BLOCKED.

- **FIX-94-F1** · Open Fundraising, Money in, Acknowledgments. The line says how many gifts came in, how many are thanked and how many are waiting. The two parts add up to the total. With no gifts in the window, "No gifts came in" is a PASS.
- **FIX-94-F2** · Add a $20 gift dated today and don't thank it. The total and the waiting count each go up by 1. The average, if there is one, doesn't change.
- **FIX-94-F3** · Add a $20 gift dated 10 days ago, or on the organization's first day if that is later, and mark it thanked. The line now says how long the thanked gifts took. Open that number. The gift reads the days from its date to today, not 0.
- **FIX-94-F4** · Add a $20 gift dated 40 days ago and don't thank it. The line says an older gift is waiting. If the organization started less than 40 days ago, report BLOCKED, not FAIL.
- **FIX-94-F5** · Click each number in the line. Each opens its gifts, and the rows match the number.
- **FIX-94-F6** · Mark one thank-you sent, then Undo. The line and the header agree both times, with no reload.
