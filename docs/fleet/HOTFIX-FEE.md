# HOTFIX-FEE · For the fleet

**The rule, said once:** the cover-the-fee box starts the way the org set it, unchecked unless an admin turned it on, and the
charge is always what the Give button reads.

**Checks:**

- **HOTFIX-FEE-F1** · With the org setting at its default, open every live giving page in all four looks: the fee box is unchecked and the button reads the plain amount. Tick it: the button adds the fee. Give in Stripe test mode: the charge equals the button.
- **HOTFIX-FEE-F2** · (needs a write) Set the org's setting to start checked: the box starts checked everywhere. Untick it: the button drops to the plain amount and that is the charge. Turn the setting off again afterwards.

**How to reach them on staging (org_stagewalk; Harborlight look only):**
- The setting: Settings › Giving Pages › **Let Donors Cover Processing Costs** › **Start the box checked on every giving page**
  (admins only; shown while the switch beside it is on). The sentence above it says how the box starts right now.
- The looks: Public pages › a giving page › Design › Evening, Morning, Editorial, Bold, and the same page's fundraiser (peer to
  peer) page.
- The others: a Classic page, the org's own form `/give/<org>`, the three-step form and its embed `/embed/<page id>` (the box is on the
  last step), the one-tap link, and the editor's preview.
- Off the happy path: change the amount with the box ticked (the fee and the button both move); go to Monthly; pick Other
  and type $10 ("Give $10", then "Give $10.61" at 2.9% + 30¢).

**Surfaces changed:** the fee box on every giving form; the Settings card above. Membership, event, ticket and auction checkouts
have no fee box and never add a fee (the server sets it off), so nothing changed there.

**What could have broken nearby:** a page whose "Show the box that lets donors cover the fee" is off still shows none; with the org's
switch off no page shows it, whatever the new setting says.
