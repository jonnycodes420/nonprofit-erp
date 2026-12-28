# MAIN-FIX-DONORS-SIZE

Main went red on `page-budget` on 28 Dec: Donors' first load was 520.4 KB against 520. FIX-101 left it at 518.5 KB, and
FIX-93, green on its own, added the rest when both were on main.

Data health and the merge window were in Donors' first load though most visits open neither. They load when opened now, the way
the page's other windows do. `CompareModal` lives in `DataHealth.jsx` and the merge window reads it, so both had to move: either
one alone keeps the code in the first load. Donors opens at 496.7 KB. The ceiling did not move.

Two suites that went red without the app being wrong are fixed at their cause: `gift-summary` waits for other suites' open
transactions before it counts work, and `give3-pages` lets the giver reach checkout before it closes the tab.
