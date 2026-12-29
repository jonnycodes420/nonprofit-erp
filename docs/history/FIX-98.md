## FIX-98, part 1 · One place adds a person, and five doors use it (2026-12-28)

**Why.** 35 statements in 27 files each added a person their own way, so a rule about new people (who added them, a do-not mark
kept from a deleted record) had to be put right in each, and one was always missed. This is the first of three moves. None of the
seven classes: nothing was wrong at these five doors, and nothing they save has changed.

1. **The writer** (`server/core/newPerson.js`). It writes rows and does nothing else. The door hands over its own runner, so the
   person is saved, or undone, with everything else it writes. It is whole now: the next two parts only call it.
2. **Five doors moved:** QuickBooks, To confirm, the history import, an old report, the grant import. Their lookups, locks and
   after-steps are where they were.
3. **The build refuses a new place** (arch-check `person-inserts`): 30 left in 22 files, and the count only goes down.

**The proof is main's own answer.** `tests/fix98-one-writer.test.js` ran the five doors on main at 1ce8682 before anything moved
and kept every one of the 146 columns of each person they saved (`tests/fixtures/fix98-one-writer.json`). The moved doors give the
same rows. Parts 2 and 3 record their own doors the same way: `FIX98_RECORD=<door,door>`, on main, before moving them.

**Kept as it was, though it looks odd.** To confirm leaves stage and status to the table ("cultivate", "new") while QuickBooks
says "prospect", "active". The history import and an old report save an empty email as empty text, the others as nothing. The
grant import adds a funder with a `dn_` id. Changing any of it is FIX-105's work, with its own review.

**Traps for the next parts.** `marks_kept_at` is the database's own `NOW()`; any other time and FIX-104's timeline line is silently
not written. `custom_fields` is jsonb and `tags` is text. A combined import at 1,000 people is 52,000 values of the 65,535 one
statement carries, so a bigger `IMPORT_DONOR_BATCH` now stops with a sentence instead of a database error.
