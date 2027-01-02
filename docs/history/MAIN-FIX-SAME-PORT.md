# MAIN-FIX-SAME-PORT

`fix157-giving-rush` went red by chance on PR 1150 (`relation "org_mail_types" does not exist`). It
picked three free ports, one after another, before using any. Two came out equal about once in 2,000
tries, and then the mail stand-in answered for a server that had never started.

The stand-ins there now take their ports and keep them. Five other suites picked ports the same way
(atlas-negative-never-writes, dates1, fix149-background-work, fix51-leftovers, insights2-off-request)
and use `tests/lib/freePorts.js`, which holds every port at once, so none can repeat: 0 equal in
20,000 tries. No check changed.
