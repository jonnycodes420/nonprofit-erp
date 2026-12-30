# MAIN-FIX-TESTS-AT-MIDNIGHT

`stale2` went red on main in a run that began at 11:57 PM New York and ended at 12:02 AM, and `stale1`
section 9 went red on PR 1154 at 12:01 AM. Both take the day once, as they start. After midnight what
they date "today" is yesterday's, and leaves the lists they look for it in.

Those sections now ask for the day themselves (`freshDay`, `tests/clock.js`), and wait for midnight to
pass when they would cross it. Nothing they check has changed.

`thread3-human` was red for everybody from midnight to 2 AM: its email came "two hours ago", which was
yesterday, before the step it should not close. It uses `earlierToday` now.
