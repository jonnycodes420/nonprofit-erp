# MAIN-FIX-QBO-TURN

`fix296-qbo-matches` went red by chance on other pull requests from the evening it merged (PR 1182), in §2, on different lines each
time. Checking a changed gift, updating it, Done and "it isn't there" each take the QuickBooks connection's turn
(`server/finance/qboChanges.js`), and sent the answer before giving the turn back. On a slow database the next press arrived in
between and was told "Steward is sending to QuickBooks right now. Try again in a minute."

Every red came from that one refusal. The refund seen on account 81 was right: the update before it had been refused, so its gift was
still on 81 in QuickBooks. No gift or refund went twice or to another account than its gift.

Now the turn is given back before the answer goes. A new check in §2 makes the database slow at that moment. As merged, two of its
three presses are refused. With every turn given back 150 ms late, 33 checks fail as merged and none with the repair.
