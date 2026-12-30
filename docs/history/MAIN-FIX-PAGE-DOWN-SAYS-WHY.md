# MAIN-FIX-PAGE-DOWN-SAYS-WHY · What stops Page Down in Safari's engine (29 December 2026)

`smoke-walk`, "webkit 1440 /app/fundraising, Page Down moves the page", went red once each on PRs 1053, 1054 and 1140 and passed
every retry. The key arrived, nothing refused it, and the page stayed at the top.

**Found.** WebKit glides to where the key should land and keeps that place inside the page. A page no taller than the screen for one
frame of the glide moves that place to the top, for good. Shown in WebKitGTK on a made-up page, 6 of 6. A script that blocks the page
for 0.6 seconds does not do it.

**Not found: that Fundraising ever does this.** Its height only grows here (2030, then 2054), also slowed six times with late
answers, and 12 of 12 Page Downs moved it in WebKitGTK on an overloaded machine. The other cause left is a machine that draws nothing
for the two seconds the check waits.

**Now** a red gives the page's least height and the frames drawn in those two seconds, which tells the two apart. The check is the same.
