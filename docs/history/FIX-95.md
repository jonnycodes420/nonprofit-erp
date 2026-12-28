# FIX-95 · Undo keeps what she changed since the import (2026-12-27)

**Why.** Undo wrote each person's old value over whatever was there. Nine cases were run on main: a phone, an address, a custom
field, a household, a role and an opt-out she had corrected after the import were all blanked, a stage Steward moved stayed
moved, and what a workbook filled in on people already here never came off. Each ended "Nothing else was touched."

1. **`fix71` was a false alarm in the test.** It found its 300 people with `id LIKE 'd_f71_%'`, and `_` is any one character, so
   about one run in forty also counted a person the import made. It now asks for the ids it made, compares every column but the
   time stamps, and names who is missing, who is extra and what differs. It is out of quarantine.
2. **One place saves, and one statement decides.** A door says once which import its transaction is (`steward.import_id`); a
   trigger keeps what was there and what was written (`import_person_changes`). `server/core/importPeople.js` reads it for the
   confirm, the write and the result, so the three can't disagree. No door can forget a column, which is how the workbook's six
   were never saved.
3. **The stage.** Saved when a door is about to put gifts on someone. It goes back only when every change since was Steward's own
   and the gifts left don't call for the move by the one lapse rule.
4. **Older imports.** They saved only what was there before. `person_changes` says what the import wrote and what came after. It
   began on 21 December: where it has no row for the import's own change, the value stays and Undo says so. Every do-not mark
   and "deceased" an older import set stays on, and so do its lines on the "do not email" list, always: a real unsubscribe from
   an address a file had listed used to be written nowhere, and a mark left on costs one click.
5. **Found on the way.** Settings read the receipt again a moment after an Undo and dropped the sentence that said what was kept
   (`ImportsHistory.jsx`), so nobody saw it there. That sentence can name a person, so an erasure now rewrites it too
   (`eraseWords.js`). Fixing a set-aside row after an import records a gift for it, so it is a door as well.

**What the review found.** The first version knew a value was hers only if it read differently. Nine findings, each with a check
that was red first (17 red of the 56 before the repair). A value can read the same and still be somebody's: she set it again, a
record merged in held it, a notes file or a workbook said it too, or it was written after an Undo stopped half way. A second
trigger now names each of those on the import's saved row (`theirs`), a merge adds what the other record held and takes its word
back if it is undone, and every door hands `said` the marks its file repeats. The write also worked the decision out again for
every person and column: 17.8 seconds for 1,000 people, now 0.3 (6,000 people against 20,000 blocked addresses, 1.7). Writing
the checks found one more: two files that each filled a custom field, undone in order, put the first one's value back.

**Chosen.** A mark set again since, the same mark from a second file, or an unsubscribe since keeps the opt-out on, though the
value reads the same. A second import over the same person counts as somebody: undoing the first keeps what the second wrote,
and undoing both leaves neither, unless a person said it themselves in between: then it stays. A volunteer with hours, a
sign-up or a check the file didn't write stays a volunteer, as someone with other gifts stays a donor. The import's own line on the "do not email" list no longer hides a real unsubscribe: the three
places that write one used to skip an address already listed, so there was no record that the person had asked. Tags and roles
she added stay but are not listed as kept, because nothing of the file's was in their place.

**Left alone.** Who an import matches, how a gift and its ledger line are written, the 30 days, and who may undo.
