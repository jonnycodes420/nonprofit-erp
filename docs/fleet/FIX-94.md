# FIX-94 · For the fleet

**The rule, said once:** the thank-you time counts every gift that came in, so a gift nobody thanked always shows.

**Surface changed:** Fundraising, Money in, Acknowledgments: the line at the top.

- **FIX-94-F1** · Open Fundraising, Money in, Acknowledgments. The line says how many gifts came in, how many are thanked and how many are waiting. The two parts add up to the total.
- **FIX-94-F2** · Add a $20 gift dated today and don't thank it. The total and the waiting count each go up by 1. The average doesn't change.
- **FIX-94-F3** · Add a $20 gift dated 10 days ago and mark it thanked. Open the average. That gift reads 10 days, not 0.
- **FIX-94-F4** · Add a $20 gift dated 40 days ago, or the oldest date after the organization started with Steward, and don't thank it. If it is more than 30 days old, the line says an older gift is waiting. If the organization is too new for that, report BLOCKED, not FAIL.
- **FIX-94-F5** · Click each number in the line. Each opens its gifts, and the rows match the number.
- **FIX-94-F6** · Mark one thank-you sent, then Undo. The line and the header agree both times, with no reload.
