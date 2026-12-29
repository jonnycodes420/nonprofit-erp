# MAIN-FIX-DEMO-LOGIN-LOOK · The demo password check counted its own sign-ins (29 December 2026)

**What was wrong.** `script-guards` failed first and passed on its retry on several pull requests, in two of FIX-250's checks:
"a second run changes nothing" and "an organization marked a customer stops the whole run before any write". Both look at the
database before and after a script runs and expect no difference. The look counted every line of the audit log, and a request's
own line is written just after its answer, so one of the test's own sign-ins could land between the two looks.

**Now.** The look leaves out a request's own line, which alone has a `status_code`. What the script itself writes to the log has
none, so a script that writes there is still seen. A first run's failing guard is also named in the job's log (`run-suite.sh`
didn't know script-guards marks a failure with ✗). The same lines are in PR 1110, which found the cause; they go in ahead of it.

**Also here: `plan-changes` §10, "GET and HEAD write nothing in any of 342 tables".** It failed first and passed on its retry on
this pull request. It reads every table in one long UNION with no order, and compares the answers as text; Postgres sometimes
returns the parts in another order. Reproduced: with nothing asked of the server, two of its looks differed in order alone. Now
the look is sorted by table, and a red names the tables that were written.
