# FIX-65 · the fleet's leftovers from FIX-61 to FIX-64

**Why.** Eight fleet findings across six items: an erased person's name still in tasks and the audit log, event mail with an
undefined sender, a migration sheet whose sign ran backwards, a check page split into lists, no amount search, a lost Undo,
an unenforced note limit, and three flaky suites.

1. **Erased, in other people's words.** The erasure deleted the person's own work but not their name typed into somebody else's
   task, a task on nobody, a note on a partner's page, or the audit log (append-only). `server/erasure/eraseWords.js` rewrites the
   words inside the erasure while the name is still known, and gives each audit row a redacted copy (`fin_audit_redactions`) that
   every reader and the search read through. A substring prefilter keeps it near three seconds per million audit rows. A copy of a
   row about the person keeps none of the words typed on it (trust2-erase caught the gift note "hospice bequest" in the first try).
2. **The sender.** `DONOR_MAIL_ADDR` was never imported in `server/events/routes.js`: the waitlist offer threw before it sent.
   The ticket and page links read the shared constant whatever domain the org had verified. `sendRawEmail` now asks
   `orgSendingIdentity` for any mail sent for an org (and its retry), and a source guard keeps the constant to its two readers.
3. **The sign.** Every sheet difference is In Steward minus your file. The check page is one table (`server/imports/checkTable.js`),
   refunds inside their gifts' row; its old "In Steward" figure opened scheduled gifts too, and the figure engine read an amount
   over its size cap as $0 when it summed in code.
4. **Amounts.** `shared/numbers/amountQuery.js` parses "250", "$250.00" and ranges into cents.
5. **Undo and length.** The fourth Done's Undo was still on screen while the fifth saved, and pressing it took back the fourth.
   Every note door now saves whole up to `shared/noteLimit.js` NOTE_MAX (5,000); the doors had cut at 4,000, 8,000 and 20,000.
6. **Flakes.** insights2's whole-database ANALYZE deadlocked with the boot's CREATE INDEX CONCURRENTLY (the suite now waits for
   the boot's indexes); load1-no-jam sampled once and asked for 25 abandoned reads from one round; affected couldn't follow
   connect2-sources' parts loaded by name.

**Learned.** An append-only log can still stop saying a name: keep the log, and read it through a copy the erasure writes while
it still knows the name. A row the erasure can't name precisely reads by kind ("A task about an erased person").

**Learned.** A brief's check line can contradict its rule (F3: "+$1 in the file" reads −$1 under "In Steward minus your file").
The rule wins; the fleet line says which.
