# FIX-95 · For the fleet

**The rule, said once:** undoing an import puts the people who were already here back as they were, and keeps everything
somebody changed since.

**Surfaces changed:**
- **Settings → Imports, a receipt's Undo, and the undo card on Home:** the confirm says how many people have details changed
  since the import, and the result names them (up to five, then how many more) with the fields that stay. "Nothing else was
  touched." is only there when it is true.
- **A person's page:** after an Undo, a phone, address, custom field, household, role or opt-out somebody changed since stays.
  A stage Steward moved because of the file goes back, and its line goes with it.
- **A workbook of people and gifts:** a birthday, wealth rating, About them, IDs and custom fields it filled in on someone
  already here now come off with the import. An older workbook import says those details stay.
- **An import from before this build:** any do-not mark or "deceased" it set stays on, and the confirm and the result say on how many people.
- **The volunteer file, the notes file, a deposit and a read from QuickBooks** follow the same rule.

**Checks.** All in the staging walk organization, with made-up people and one small file each.
- **FIX-95-F1** · Import a phone for someone who has none. Change the phone on their page. Undo the import. Your phone is still there, and the result names the person and "phone".
- **FIX-95-F2** · The same, but change nothing. After Undo the phone is blank again, and the result says nothing else was touched.
- **FIX-95-F3** · Import an address for someone who has none. Change only the city. Undo. The whole address stays, not half of it.
- **FIX-95-F4** · Import a file with a column Steward doesn't know. Change its value on one person. Undo. That person keeps your value, and nobody else has one.
- **FIX-95-F5** · Import a gift dated today for a Lapsed person. They move to Stewardship. Undo. They are Lapsed again, with no line left about the move.
- **FIX-95-F6** · The same, but add a gift by hand before Undo. They stay in Stewardship.
- **FIX-95-F7** · Import a workbook with a people sheet and a gifts sheet that gives a birthday to someone already here. Undo. The birthday is gone.
- **FIX-95-F8** · In the confirm before Undo, the people it says it will leave alone are the same ones the result names.
