# FIX-65 · For the fleet

**The rule, said once:** no erased person's name survives anywhere, every number the migration and import screens show has
the right sign and source, and the flaky suites go green on their first run.

**Surfaces changed:**
- **Tasks, Home, a person's Activity, the Thread:** a task, note or step on somebody else (or on nobody) that named an erased
  person now reads "an erased person". Their own tasks are still removed, as before.
- **Settings → Audit log** (list, search, the file, one row): rows that named them read through a redacted copy. Searching their
  old name finds nothing.
- **Event mail:** the paid-ticket confirmation, the waitlist offer, the your-page and fundraiser-dashboard links, and the portal
  sign-in link go out from the org's own sender (its verified domain when it has one; else its name over Steward's address, with
  a Reply-To that reaches a person).
- **The migration sheet** (`/migrations/:id`): every difference is In Steward minus your file, signed, with one sentence saying so.
- **The import check page** (`/imports/:id/verify`): one table, Your file · In Steward · ✓; refunds sit inside their gifts' row;
  each figure opens its rows.
- **Finance → Transactions:** the search box finds an amount ("250", "$250.00") or a range ("250-300").
- **Home's five, Mark done:** after five in a row, Undo brings back the fifth.
- **Notes** (Log a touch, a note, touch for many, edit): up to 5,000 characters save whole; past that it says how many to cut.

**Clicks to try for the next three nights:**
- **FIX-65-F1** · (needs a write) In org_stagewalk, make a person, give them a task "Send personal thank-you to <name>", and give
  a second person a task "Ask <them> to introduce <name>". Erase the first. Right: the second task reads "Ask … to introduce an
  erased person" in Tasks and on Home; the audit view shows both tasks' rows reading "an erased person"; searching the audit log
  for the old name finds nothing. The first person's own task is gone (removed by the erasure, as since ERASE-2).
- **FIX-65-F2** · (needs a write) Offer a waitlist place for a test event to your own address (or buy a $1 test ticket). Right: the
  email's From is the org's sender (its name, and its verified address if it has one), never a bare noreply with no Reply-To.
  A free RSVP sends no confirmation; that is unchanged.
- **FIX-65-F3** · Migration sheet: change one imported gift by +$1 **in Steward**; the sheet shows +$1.00, and the sentence above
  the totals says a difference is In Steward minus your file. (The brief said "in the file"; a +$1 in the file reads −$1.00 by
  the same rule.)
- **FIX-65-F4** · The FIX-61 check page shows one Your file · In Steward · ✓ table; each total opens rows that add up to it, and
  a refund is inside its gifts' row.
- **FIX-65-F5** · Transactions: search "$250.00" and then "250-300"; the results match exactly (both ends included).
- **FIX-65-F6** · Mark five tasks done on Home's five; Undo brings the fifth back.
- **FIX-65-F7** · Paste a 5,001-character note: it says "Cut 1 character" before saving; at 5,000 it saves whole.
- **FIX-65-F8** · CI on the merge commit: every suite passes on its first run.

**What could have broken nearby:**
- An erasure on an org with a very large audit log takes longer (about three seconds per million audit rows).
- A task or note naming somebody else who shares the erased person's full name reads "an erased person" too.
- Event and page-link mail with a missing org row falls back to Steward's address, as before.
- The import receipt PDF and the sheet PDF (same numbers, now signed In Steward minus your file).
- Transactions' text search for something that looks like a number ("2501") now searches amounts.
