# FIX-92 · For the fleet

**The rule, said once:** one sign-in walks both organizations, Harborlight can be looked at and never changed from it, and a
connection never says nothing is moving while money moves.

**Surfaces changed:**
- **Signing in (staging):** the walker's account can switch to Harborlight Youth Collective, as a viewer, from the
  organization's name at the top. How: `docs/decisions/staging.md`, "The fleet: one sign-in, both orgs".
- **Settings → Connections, Home and Finance:** Stripe's card (a payout on its way, a payout or charge in the last 30 days,
  gifts removed since, a charge that is no gift yet) and the QuickBooks card (gifts never sent). `/health` →
  `reconciliation` names its window (`windowHours`) and counts every open charge apart (`stillOpen`).
- **A person's page, Home, Major Gifts, This week's five, Atlas:** no ask while a gift of theirs is on its way.
- **Thank-yous:** the header is counted from the list; a letter for two gifts names both on Home and in its toast.
- **Atlas:** retention is Home's figure, or Home's sentence when there is too little to say one.
- **Words:** Data Health, the import's check page, a tribute on a gift's row, Resources, the lapsed donor tool, the goal bar.
- **Landing and About:** headline and colors from the first frame. **Donors:** the Donor column takes the list's spare room, so an email up to about 36 characters shows whole at 1440; a longer one is whole on hover. **Reports:** CSV is a button.

**Clicks to try for the next three nights:**
1. **F1.** Sign in once as the walker, switch to Harborlight, look at Home and Finance, switch back. Right: no second password.
2. **F2.** In Harborlight, try to add a note. Right: Steward refuses, and nothing is added.
3. **F3.** With a payout on its way in Finance, open Connections. Right: Stripe's card doesn't say nothing is moving.
4. **F4.** With auto-sync off, read QuickBooks' card. Right: it says how many gifts haven't been sent, and the number opens them.
5. **F5.** Mark one thank-you sent, then Undo. Right: the header and the list agree both times.
6. **F6.** Save a large gift dated next week. Right: the person's page suggests no ask, and says a gift is on its way.
7. **F7.** Ask Atlas for your retention. Right: it matches Home.
