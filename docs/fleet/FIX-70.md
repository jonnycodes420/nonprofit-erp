FIX-70-F1 · Year-end statements open in under 3 seconds; Home's "Made" matches; volunteer hours ticked shows on a statement.
FIX-70-F2 · The thank-you headline, its sentence, the Dashboard tile, Atlas and Home's rail show the same dollars to the cent.
FIX-70-F3 · No draft names $0 or 0 hours; one milestone draft per milestone; Ada's task closes; the Fenwick card leads with thanking.
FIX-70-F4 · "abc123" in a gift, a pledge, a goal and a membership level: each refuses it plainly and saves nothing.
FIX-70-F5 · An unconfirmed $9,999,999 gift is in no total, Highlight, wealth suggestion or Next step until it is confirmed.
FIX-70-F6 · A page's goal, raised and givers agree in the editor, the list and the public page; unfinished gifts clear; the Thread shows their dollars.

# FIX-70 · For the fleet

**The rule, said once:** in giving season a director's statements open, her thank-you queue states the right money, and every
amount she types is the amount saved.

**How to reach each one on staging (org_stagewalk, Harborlight). F1 (making), F4, F5 and F6 write.**
- F1: Settings > Tax receipts > Year-End Giving Statements. The count, then ten statements with Back and Next, and a box to find
  someone by name. Click a name: the paper opens. Tick **Include volunteer hours**, press **Make the statements**: the page and
  Home both count along ("Making them: 419 of 862 so far"). Nothing is emailed. Open a volunteer's: the hours are under the tax
  lines. Off the happy path: add a gift to someone, and both say "861 of 862 made".
- F2: Communications > Drafts to review (headline), Home > Thank-yous (rail), Reports > Your dashboard > People > **Gifts not yet
  thanked**, and ask Atlas "How many gifts are waiting to be thanked?".
- F3: the same Drafts list; Tasks for Ada (an old task closes on the hourly job); Fundraising > Major gifts > Pipeline > Fenwick
  says "Thank first".
- F4: a donor > Giving > **+ Add Gift** and **+ Add Pledge**; Fundraising > Campaigns > **New campaign** > Goal; Memberships > a
  level's Price. What you typed stays in the box. "$1,250.00" saves.
- F5: record $9,999,999 on a person and leave it unconfirmed; read their profile. The timeline says "Amount not confirmed yet, so
  it is in no total" and the Gift History header "1 gift not confirmed". Then press "The amount is right".
- F6: Fundraising > Campaigns & pages > Giving pages, the editor's Goal bar, the public page. Money in > **Started, not
  finished**, and Home's Thread: "Follow up on 3 gifts started and not finished".

**The three shapes**

| | Harborlight-sized (4,600 donors) | Pantry (40 donors) | $3M (30,000 donors) |
|---|---|---|---|
| Statements, status and runs read | under 0.2 s each | under 0.05 s each | 1.5 to 2.4 s cold with all three at once, under 0.05 s after; a page of the list 0.35 s (main: a 503 at 10 s). The same with the database's row counts out of date, as they are just after an import |
| Making them | 862 in about 10 s | 38 in under 5 s | about 75 a second: 30,000 in 6 to 7 minutes, in the background |
| Thank-you queue | 862 gifts, $80,812.50 on the queue, Home, the tile and Atlas | 38 gifts, $3,462.50 on all four | 30,000 gifts, $2,812,500 on all four, 0.2 to 0.5 s each |
| Amounts | the rule looks only at what was typed, so it is the same for every org | | |
| A page's progress | one computation | no goal, no bar | a campaign of 120,000 gifts in about 0.3 s |

**What could have broken nearby:** receipts and their PDFs, printing and emailing statements, the weekly digest, any form with an
amount, confirming a held gift, the donor wall and peer fundraisers.

**Known and left alone**
- A payment canceled inside Stripe does not clear a start (Steward does not handle that event). "Set aside" does.
- The design check has no mockups for this build: changed screens are compared with what they looked like before.
