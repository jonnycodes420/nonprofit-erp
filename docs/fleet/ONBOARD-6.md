# ONBOARD-6 · For the fleet

**The rule, said once:** for every org with a charge or a statement run due in January, /ops shows six checks (charge,
statements, data, thank-yous, mail, people), each computed from the function the real run uses, each opening the rows
behind it, and a check is green only when the real run would succeed.

**Where:** /ops → **Onboarding** (`/ops?tab=onboarding`), the **January 1** card above the board. Super-admins only.
Dots: emerald is right, a filled brass dot will go wrong, a brass ring is worth a look, an ink ring has nothing due.

## Checks

- **ONBOARD-6-F1** · /ops → Onboarding → the January 1 card. Right: one row for the walk org, six dots (Charge, Statements, Data, Thank-yous, Mail, People), and "Last run …" with a time. If it says the checks have not run, press **Recheck** once.
- **ONBOARD-6-F2** · **(Needs a write: org_stagewalk.)** In the walk org, Settings → Tax receipts: clear the EIN and save it (or type `000000000`). On /ops press **Recheck**. Right: the walk org's Statements dot is a filled brass dot, and pressing it says "The run would refuse:" and names the EIN. Put the EIN back, press Recheck: Statements no longer names the EIN.
- **ONBOARD-6-F3** · **(Needs a write: org_stagewalk.)** Add a person with no email and no address, and give them a gift dated this year. Recheck. Right: the Statements line's count of donors with "neither an email nor an address" goes up by one, and pressing the dot lists that person.
- **ONBOARD-6-F4** · **(Needs a write: org_stagewalk.)** Edit the amount of one gift that came in through the signed migration's import. Recheck. Right: Data is a brass ring, "Changed since signed on …", and pressing it lists that gift among the changed ones.
- **ONBOARD-6-F5** · Press the walk org's Thank-yous dot. Right: the count and dollars match Home's Thank-yous card for the walk org (gifts since the start date), the rows are the gifts that queue holds, oldest first.
- **ONBOARD-6-F6** · Press the Charge dot of any org with a January charge. Right: amount, date and card match /admin → Next charges for the same org, to the cent. An org with no January charge says "No charge in January." on an ink ring, never brass.
- **ONBOARD-6-F7** · Off the happy path: as a non-super-admin account (the walk org's own admin), open /ops?tab=onboarding. Right: redirected away, no January 1 card, and `POST /ops/january/recheck` answers 404.

- **ONBOARD-6-F8** · **(Needs a write: a test order.)** Open a fresh order link (made from /admin for a made-up org) and fill everything but leave **Your mobile number** blank. Press **Sign and add a card**. Right: it refuses with "Type your mobile number…", nothing is signed. Type `555-0142`: refused, "needs to be a 10-digit US number". Type `(859) 555-0142`: it signs. The sentence under the box reads "We'll only use this to reach you about your account, like billing or anything urgent. Never for marketing." The billing contact has no phone box.

**Surfaces changed:** /ops → Onboarding (the January 1 card, its Recheck button, each dot's line and rows). The order form (`/start/<token>`): the signer's phone is now "Your mobile number", required, with one sentence under it. The People dot is a brass ring when the person who signed the order has no mobile number on file.

**Clicks to try for the next three nights:**
1. Press each of the walk org's six dots in turn. Right: each opens one panel with a line, and the rows the line counts; pressing the same dot again closes it.
2. Press **Recheck** twice in a row. Right: "Last run" moves to now and says "Recheck by" you; the rows don't double.
3. Compare the Statements line's "would make N statements, $X in all" with Settings → Tax receipts → Year-End Giving Statements in the walk org. Right: the same count and total.
4. **Off the happy path:** Undo the gift edit from F4 (put the old amount back). Recheck. Right: Data goes back to emerald if nothing else changed since signing.

**What could have broken nearby:** signing an order (every order link now needs the mobile; the Agreement text is unchanged), the signed PDF and confirmation email (they print the number as stored, "(859) 555-0142"), /admin → Next charges (the Charge check reads the same function), Settings → Tax receipts → Year-End Giving Statements (the same statement plan), the migration verification sheet (the same "Changed since signed"), Home's Thank-yous card (the same queue), /ops → Onboarding's board below the card.

**Needs a write:** F2, F3, F4 run in org_stagewalk, never in Harborlight.
