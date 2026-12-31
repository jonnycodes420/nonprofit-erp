# MAIN-FIX-STALE1-LATE-DRAFT

`stale1` section 8, "a thank-you draft that lands a moment late is heard on its own", went red by
chance on PR 1130 (one announcement, 835 ms after the gift; it passed on its retry).

The cause was the test's own setup. After a gift the bell asks the server twice, 130 ms apart, and
while one read is out the next shares it. The setup needed two separate answers, so on a slow
machine, where the first answer took longer than that, it heard one and tested nothing. Steward
missed no message: the one answer named every change.

The setup now answers the bell at once, with the server's own answer from just before the gift and
the change marks of the rows it puts in. What is checked, and every limit, is unchanged.

Shown on main with the server's `/atlas/activity` held 500 ms: the old setup fails with the same
line as CI (70 passed, 1 failed), the new one passes 71 of 71. With `GIFT_WAIT_MS` set to 0, the
fault this section is for, it fails.
