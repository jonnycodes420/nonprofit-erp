# LOAD-2 · The nightly load run passes

Class 7 (speed is a promise). A change, not a move. The bars and the pool are unchanged. The load
script now warms the four newly stored reports with the six it already warmed (untimed, as the nightly pass does), and
prints how much of the gift table Postgres has marked clean.

### Where the time went (item 1)

Main's code with a trace added, on the same runner as the nightly (run 49460726656, red). **The slowest tenth of each step**, in ms. "Held up" is time the web process was busy with something else.

| step | p95, main | whole | in the database | waiting for a connection | held up | what it was doing |
|---|---:|---:|---:|---:|---:|---|
| profile open (all its requests) | 1,731 | | | | | the profile request below, then the rest |
| GET /donors/:id/profile | 1,348 | 1,265 | 927 | 76 | 620 | 173 statements; every meeting in the org read to show one person's (43 ms × 617); every gift read for tributes (30 ms × 463); held up by parsing the org's stored Insights, 36 MB on 25,000 people |
| POST /donors/:id/gifts | 1,294 | 1,289 | 1,177 | 86 | 504 | "is this gift far above what people here give?" read every gift (255 ms × 113 on the runner, 788 of 815 ms alone on a 25,000-person org) |
| GET /reports/lybunt | 1,160 | 1,076 | 671 | 1 | 624 | worked out on the request |
| GET /reports/deposits, /bookkeeper, /non-cash | 1,116 | 906, 911, 623 | 799, 606, 537 | 19, 9, 10 | 229, 354, 32 | worked out on the request |
| GET /fundraising/overview | 1,062 | 976 | 922 | 41 | 71 | sorted every gift to show eight (285 ms × 194); any logged call threw the stored answer away |
| GET /donors | 1,049 | 986 | 873 | 34 | 352 | added up Lifetime once per person to choose 50 (515 ms) |

Waiting for a connection is small everywhere, so the pool was never the cause and is unchanged. The worker's own recomputes took 720 s of database time in the 420 s run; SYBUNT's two passes were the largest share found, about 125 s.

## What changed

1. **Insights by person** (`server/insights/peopleParts.js`). The build also stores its answer cut into parts by person,
   in the same statement and with the same `built_at`. A profile reads one part; Home reads the deck alone. A part is
   read only when its `built_at` is the answer's; otherwise the whole answer is read, as before.
2. **Whole-org passes read once.** Lifetime order on Donors (`lifetime.js` LIFETIME_SET), SYBUNT (`bunt.js` sybuntSet),
   people counts, Fundraising's all-time total. Days are compared in byte order (`COLLATE "C"`), which for ISO days is
   the same order: 302 ms to 117 ms over 150,000 gifts. Never on a read that uses a date index.
3. **The gift question stops at the first gift that answers it** (`giftOutlier.js` withinPattern).
4. **LYBUNT, Bookkeeper, Deposits and Non-cash are stored reports** (`storedReports.js`): a year near today, or exactly one
   month for the last three. Files are still made live.
5. **An answer can name what it does not read** (`orgSummary.js`, `ignores`), so a logged call leaves Fundraising stored.
   Every table not named still counts.
6. **A request sent during a long stall is answered** (`lifecycle.js` KEEP_ALIVE_MS). Node's 5 s idle timer runs before it
   reads what arrived during a stall, so a 9 to 11 s stall in a 100,000-row import hung up on the page following it.
7. Two indexes, built in the background: `gifts_recent`, `gifts_tribute_person`.

## Learned

- A fresh load database can have none of its gift pages marked clean (the automatic vacuum meets our own index builds), and
  whole-org reads are then 3 to 7 times slower. The run now prints it. It was 0 of 11,526 in the runs that passed.
- The load run's "search" step sends `q=`, which /donors does not read: it measures the plain list.
