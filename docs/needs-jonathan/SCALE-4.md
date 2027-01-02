# 0-SCALE-4 · BEFORE A SECOND WEB REPLICA: MAKE ROOM FOR ITS CONNECTIONS (2026-11-16, sums corrected 2027-01-02)

**Nothing to do here. `docs/needs-jonathan/FIX-305.md` has the steps, in order, for the day the Capacity card on /ops asks for a second web server.**

What this page said before was wrong in two places, so don't follow an older copy:

- **The sums left connections out.** Each web server also opens one to cancel a read somebody walked away from, one for its gift locks and, with two servers, one to hear the other's sign-outs. The background server has the first two and its wake listener. An update runs the old and the new copy of each web server at once. So today is 1 × 15 × 2 + 9 = **39** of the pooler's 40, and two web servers are 2 × 16 × 2 + 9 = **73**.
- **The free option doesn't fit.** With `DB_POOL_MAX=6` two servers need 2 × 11 × 2 + 9 = **53**, and with 5 they need **45**. Only 3 fits (37), and then a page may use one connection at a time, not five, so every page is slower. That is not worth doing.

| | Worst moment of an update | Fits |
|---|---|---|
| One web server, as today | 39 | the pooler's 40 |
| Two, `DB_POOL_MAX=6` | 53 | no |
| Two, `DB_POOL_MAX=5` | 45 | no |
| Two, full size, database one size up, pooler at 75 | 73 | yes |

**Not an option today:** the pooler's *transaction* mode (port 6543). It would share a few Postgres connections among many clients, but Steward sets things per connection that transaction mode loses between statements: each request's `statement_timeout`, the set-wise pool's `enable_nestloop=off` startup option, session advisory locks (the queue, the nightly checks) and the two listeners. Moving to it is a code change, not a setting.
