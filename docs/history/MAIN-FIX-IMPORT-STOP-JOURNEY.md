# MAIN-FIX-IMPORT-STOP-JOURNEY · The stopped-import test also stopped a journey check (29 December 2026)

**What was wrong.** `fix163-import-stop` §16 failed first and passed on its retry on PRs 1110 and 1120: 10 timeline lines, not 11.
A server checks an organization's journeys 1.2 seconds after any save. On a slow machine, the server the test was about to stop was
just then starting the import's reminder. It died with the journey step open and its "Journey step" line not written.

**That lost line is a real fault, and this doesn't fix it.** Nothing writes the line later. It is FIX-258's, with its own test.

**Now.** The test, which asks about a stopped import, keeps that organization's journey check until the server is gone. No check
is removed or changed, and "begun", the one case about a stop in a journey, is as it was.

**Proven on main.** With the journey check held back to 4 seconds and the server's last writes slowed: without the lock, exactly
that red (60 passed, 1 failed); with it, 61 passed. Whoever builds FIX-258 can take the lock out.
