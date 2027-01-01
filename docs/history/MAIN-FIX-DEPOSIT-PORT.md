# MAIN-FIX · the deposit test that talked to another suite's server

2027-01-01. `fix86-deposit-on-file` was red once by chance on main (298e5ca5): 25 deposits that should all fail gave one saved and 24 "already recorded".
The check picks a free port, lets it go and starts a server there; another suite's server took it in between and answered instead. Ours still logged
"running on port", because Express 5 gives a failed `listen` to the same callback. `tests/lib/killAtCommit.js` now says when the port was not ours, and
`breakable` (`tests/lib/fix255Checks.js`) picks another. Seen red by handing the check a taken port: the old code gives exactly main's answer.
