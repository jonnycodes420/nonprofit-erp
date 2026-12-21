- **SPEED-6-F1** · Open Donors in the walk org and sort by each column, Room to give included. Every sort answers in under a second.
- **SPEED-6-F2** · Save a gift, refund another and delete a third from a profile. Donors, the person's Lifetime and Last gift, and the counts all match on the first look. **Needs a write.**
- **SPEED-6-F3** · Import a small file of old gifts into the walk org, then undo it. Lifetime goes up by the file's total and back down to the cent. **Needs a write.**
- **SPEED-6-F4** · The nightly load run passes every budget at 30,000, and the nightly summary check logs zero fixes.

# SPEED-6 · For the fleet

**The rule, said once:** each person's giving is added up once, when a gift is written, and what the Donors list and its counts
show is always what the gifts say.

**Which checks write.** F2 and F3 write: org_stagewalk only, on made-up people, amounts under $25,000 and each different (a
second gift of the same amount inside 7 days asks "Same gift?", correctly). F1 and F4 only read.

**The clicks**
- F1: the rail > Donors, then each column header, then Room to give (admin, or the major gifts permission). Time from the click to
  the first row. Room to give was refused at 30,000 people before this build; at the walk org's 2,500 it was already fast.
- F2: a person > Giving > "+ Add Gift"; another person's gift > Refund (a reason is asked); a third gift > Delete. After each, the
  person's Lifetime and Last gift on the profile, their row on Donors, and the Lapsed / Lapsing counts on the Donors header.
- F3: Import > a CSV of two or three gifts dated a year or more ago for made-up people (Name, Amount, Date). Note Lifetime on Donors
  for them, then the import's receipt > Undo. Lifetime goes back to what it was, to the cent.
- F4: the newest run of "Nightly load" on main: the "SPEED-5 budget" table now has a fifth line at 30,000, "GET /donors (Room to
  give)", budget 800 ms. And `GET /health` on staging: `giftSummary` is the newest nightly check, `fixed` must be 0. A fix is a
  door that wrote gifts without the summary following: report its org and person from `gift_summary_fixes` as a FAIL.
