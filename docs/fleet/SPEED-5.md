- **SPEED-5-F1** · Open Donors in the walk org: the list is usable in under a second, every time, five tries.
- **SPEED-5-F2** · Save five gifts in a row from a profile: each save shows its toast in under a second, and the gift, receipt and Thank-yous count are right on the next screen. **Needs a write.**
- **SPEED-5-F3** · Save a gift, then open Donors, Reports by group and Home: every count includes it on the first look.
- **SPEED-5-F4** · The nightly load run passes all four budgets.

# SPEED-5 · For the fleet

**The rule, said once:** a save and the screens read right after it take under a second at a real org's size, and no number moved.

**Which checks write.** F2 and F3 write: org_stagewalk only, on a made-up person, and undo after. F1 and F4 only read.

**The clicks**
- F1: the rail > Donors. Time from the click to the first row you can press. Reload between tries.
- F2: a person > Record a gift. Use a different amount each time, under $25,000: a second gift of the same amount inside 7 days is
  asked about first ("Same gift?"), and that question is right. Then Donors > Acknowledgments for the Thank-yous count.
- F3: Reports > Gifts by fund, this fiscal year. Its total goes up by the gift on the first look, with no "as of a moment ago" note.
- F4: the newest run of "Nightly load" on main. Its summary has a table headed "SPEED-5 budget", four rows at 2,500 donors and four
  at 30,000. If the run is red, the miss names the endpoint and how many ms over.
