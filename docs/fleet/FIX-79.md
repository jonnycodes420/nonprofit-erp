- **FIX-79-F1** · With Major Gifts on the sidebar (Settings → Menu) on an org with the Top 100 on: open Fundraising. Its tabs are Overview, Campaigns & pages and Money in, with no Major gifts tab.
- **FIX-79-F2** · Same setting: open /app/fundraising?fr=majorgifts, then /dashboard?tab=fundraising&subtab=majorgifts. Each lands on /app/majorgifts?subtab=top100, the Major Gifts page open on Top 100. /app/fundraising?fr=proposals lands on Major Gifts › Proposals.
- **FIX-79-F3** · Same setting: open Major Gifts from the sidebar. The tabs read Top 100, Portfolios, Pipeline, Plans, At a glance, Proposals, and it opens on Top 100. At a glance shows the pipeline totals and the stage cards; Proposals lists the open asks.
- **FIX-79-F4** · Take Major Gifts off the sidebar. Open Fundraising → Major gifts: it shows the same six tabs in the same order, Top 100 first and open, under Fundraising's title, and nothing else under that name.
- **FIX-79-F5** · Settings → Major gifts ("Major Gifts shows") offers At a glance and Proposals as tabs to turn on and off, beside the other four; turning one off takes it off both places.

# FIX-79 · For the fleet

**The rule, said once:** "Major gifts" opens one page everywhere, and an org's Top 100 is the first thing on it.

**Which checks write.** F4 and F5 change the walk org's menu; put it back (Major Gifts on the sidebar, every tab on) after.
