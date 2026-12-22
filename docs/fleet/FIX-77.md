- **FIX-77-F1** · Settings > Imports > Move from DonorPerfect: the totals foot to what was imported, edits since are shown apart, Sign off works and freezes the sheet. **Writes.**
- **FIX-77-F2** · Ask Atlas "Brief me on planned giving": a briefing, never "Add them first" or a question back.
- **FIX-77-F3** · Ask Atlas for lapsed donors, then "name the sixth" and "the first three": answers from the same list.
- **FIX-77-F4** · Add a gift over the threshold and refund it: two notices in the bell, each opening its gift. Turn gifts off in Settings and add another: no notice. **Writes.**
- **FIX-77-F5** · Search a receipt number and an amount: the gift comes up.
- **FIX-77-F6** · Your Data shows erasures; the audit log names an import's file.

# FIX-77 · For the fleet

**The rule, said once:** a sheet is signed against what was imported, a briefing is about an area and not a name, a follow-up
works on the list just given, a money event rings the bell for whoever wants it, a receipt number finds its gift, and the
records name what happened.

**Which checks write.** F1 and F4 write: org_stagewalk only, made-up people. Undo F4's gifts after. F2, F3, F5 and F6 only read.

**The clicks**
- F1: Settings > Imports > the DonorPerfect move. The first Totals line is "What you imported" and foots. A separate line
  reads "N gifts edited in Steward since the import". Every line says "Can be signed: …" or "Can't be signed yet" with its fix.
  Sign off with a name and title: the sheet reads Signed with who and when, and its edit controls are hidden until "Change its
  reports or files". A line that couldn't foot reads "Not signed".
- F2: "Brief me on planned giving", and "Give me a briefing on planned giving for our board: what it is, why it matters".
  Lines: Planned giving (the Home card), Expectancies (each with its stage), Open conversations (with the next step), What I
  can't see. Never "Add them first", "for our in", or "what do you mean".
- F3: "Who are our lapsed donors?", then in the same conversation "Name the sixth one." (starts "The sixth on that list is"),
  "the first three" (footer "3 people"), "just the ones in Lexington" ("Of the N people on that list …"). In a new
  conversation, "Name the sixth one." says there is no list to count along.
- F4: add a gift at or over the org's big-gift size (Calls to make's size, $250 by default), then refund it. Two bell lines,
  each opening the gift on the profile. Settings > Notifications: untick gifts, add another big gift: no new line.
- F5: ⌘K a receipt number (for example "2026-01105") and an amount ("$2,500,145", "2500145"): the gift comes up and opens on
  the donor's profile.
- F6: Settings > Your Data shows "N people erased" and "Erasure records (N)". The audit log has "Imported <file>: N people
  added, M matched …, K gifts ($X)".

**Three nights**
1. The happy path above.
2. Off it: "number 12" after a list of ten names shown (read from the list's own order); a top-5 answer's footer says "The top
   5 of N people"; a receipt number from another org finds nothing.
3. Undo an import: the bell says it was undone, and turning imports off in Settings hides both lines.
