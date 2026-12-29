# GIFT-ROUND-1: a gift's background work is read once

`stale1` §8 went red by chance (PR 1097): one gift on Home made 20 requests where 17 is the cap.

The reads were real. A gift's thank-you draft is written by a background step, a moment after the gift. When it landed
between the bell's two reads (about 0.1 s apart), Home read the Thread, the thank-yous, the daily line and the Tasks count
twice. Holding the draft for 0.2 s repeats it: 20 on main's client, 16 here. Nothing on screen was wrong.

Now, for 0.7 s after a gift made in this tab, a view the gift doesn't name, and any view the background work names, waits
and reads once (`GIFT_WAIT_MS`, `client/src/lib/changes.js`). What the gift names still reads at once. The bell never waits,
because its read is how the page hears of the work.

**Why a clock and not "the work is done".** The org's scores are redone about three seconds after a gift, so the server says
"working" well past any wait somebody would accept. A clock also holds when the step fails or never reports back.

**What it doesn't cover.** Work that lands after the wait is read when it is heard, as before, so a very slow server can still
cost a second round. The cap stays 17, and a red now leads with what set off each round.

**Also here: the cursor after "Save and add another".** `quickadd1` §B8 went red twice. The first repair waited for the "Saved"
line, and it came again, because the fault was the form's: `useCursorTo` moved the cursor in a plain effect, which runs a
moment after "Saved" is drawn. On a busy computer the first letters typed went nowhere. It is a layout effect now, so the
cursor is there when "Saved" is. To repeat it: slow the page six times and put off every `MessagePort.postMessage` by 200 ms.
