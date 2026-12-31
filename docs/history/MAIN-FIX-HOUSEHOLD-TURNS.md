# MAIN-FIX-HOUSEHOLD-TURNS

`surfaces-agree` went red once on PR 1157 and passed on its retry: making a household answered 500.
Postgres's own log named it, "deadlock detected".

After an import, everybody's giving is added up again, and that takes people in id order. Making a
household changed its members in one statement, in file order. Where the two orders differed, each
held a person the other wanted, and Postgres stopped the household. Nothing was half saved; the
person saw an error and had to press again.

Every place that puts several people into a household now takes them in id order first
(`lockPeople`, `server/donors/donorSummary.js`): making one, changing one, bringing one back from the
trash, and "yes" to a spouse found in a note. `race1-concurrency` section 3c holds the moment by hand.

The separate review found the same jam when a household is deleted, and when two people are merged or a
merge is undone. Those take the people in id order now too: `TRASH_WITH.households`, `lockPair` and
`undoMergeIn`. Only the order of waiting changes. What is merged, kept or put back is as it was.
