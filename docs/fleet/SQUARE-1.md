# SQUARE-1 · Every payment a giving source holds is in Steward exactly once, and is seen before it comes in

## For the fleet

**Surfaces changed**
- Settings → Connections → Square (and PayPal, Givebutter, Zeffy, and Stripe's history): a source whose history was never read shows **See what will come in** in place of **Check now**.
- A new window, **What Square will bring in**: how many payments, how much, which look like gifts already here, which are new, which have no name. **Import** and **Not yet**.
- A new list on the source's tile, **Same gift?**, with **Same gift** and **Two gifts** on each payment. The card's line and button say when there are any.
- The last check's sentence now says "1 payment with no name or email, left out" in place of "1 row that were not gifts".

**Clicks to try for the next three nights** (all **need a write**: org_stagewalk only, never Harborlight)

Staging can connect Square only once its sandbox secret is set (docs/needs-jonathan/SQUARE-1.md). If the Square card isn't offered, report "blocked: no Square on staging", not a failure.
1. Log a gift by hand for someone who also paid by Square on the same day for the same amount. Square → **Choose which Square locations take donations** → tick one → **Save locations**. The window opens and counts that payment under "look like gifts already logged by hand".
2. Open each line of the window. The payments under it add up to the line, and the lines add up to the top.
3. Press **Not yet**. The donor list, the gift list and Home have not moved. The tile still offers **See what will come in**.
4. Press **Import**. The sentence's number of gifts is the window's "new" number. The hand-entered gift is still one gift.
5. Answer one **Same gift** and one **Two gifts**. The first keeps the hand-entered gift's fund and note. The second adds one gift. Press **Check now**: nothing comes back.
6. Off the happy path: delete the hand-entered gift first, then press **Same gift**. It says the gift was deleted and to choose **Two gifts**; that brings the payment in.
7. Off the happy path: add a second location later. The window shows only that location's payments.
8. As the officer (staff): the questions can be read, and the buttons are off.

**What could have broken nearby**
- A newly connected PayPal, Zeffy, Givebutter or Stripe history no longer comes in by itself: somebody presses Import once. Sources already reading carry on as before.
- "Same gift?" now also asks about gifts typed by hand or brought in from a file, for every source, so a working source may ask where it used to add.
- Home's connection line and the Connections header count a source waiting for Import, or with a question open, under "needs you".
- Square payments that only name a customer now come in under that customer's name.
