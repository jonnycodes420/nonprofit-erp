# MAIN-FIX · "Steward is busy" when a connection was free

2027-01-02. `perf-app`'s Undo of a 25,000-person import was red once each on three pull requests (1207, 1230, 1241): 503 "Steward is busy, try again.",
"no connection in 3000 ms", answered after 7.3 s. Measured here: right after such an import the server's own work holds the process for 2 to 6 seconds at a
time, while no request waits for a connection. With the database 5 ms away, a request that opens a new connection across two such moments was told "busy" with
the connection free: the 3-second timer ran before the answers that open it were read. Now the wait counts in steps of a quarter second, each of them time
in which the connection could have come. A pool that is really full still answers at 3 s. `scale6` §2a has the case, red on the old code.
Not proven to be what GitHub's three runs hit: 240 presses right after the import, on an overloaded machine here, all got a connection. So the log line
for a busy answer now says how many connections the pool had, idle and waiting; read that first if the red returns.
Left as it is: the seconds themselves, in which every page waits. They deserve a build of their own.
