## DATA-1 · The database tidies itself, and a director can see what changed (2026-11-28)

From Jarvis's competitor report of 27 Nov (quick wins 7, 15, 16, 21, 22): Bloomerang's Data Health Hub suggests fixes
to accept, edit or dismiss; HubSpot shows a field's history and pins saved views with quick filter chips.

- **Data health is a queue.** `server/dataHealth/suggestions.js` is the one reader for five kinds (likely duplicates,
  names in all capitals or all lower case, an email that bounced, an address missing a ZIP, a giver with no address),
  one row each with the fix it proposes; the page's count, the import receipt's count and Accept all read it. An
  accept writes through what was already there: a duplicate is `mergePeople` (its Undo is the merges list); a name is
  a `name_fixes` row (kind `name_case`, Undo on the queue); an address is a `donor_address_history` row (`edit`) and
  the record; a bounced email moves into Notes. A dismissal is `data_health_dismissals` keyed by the value it was
  about; a duplicate's is the existing `pair` dismissal, so the old duplicates line and the queue never disagree.
  Accept all of duplicates takes only high-confidence pairs within one household, each person once (the bulk merge's
  rule); the rest stay to be merged one at a time. A missing ZIP or address is proposed only when the record or a
  neighbour on file holds it (no outside lookup); otherwise the row asks her to type it.
- **The receipt.** `GET /imports/:id` and `GET /imports/:id/verify` became functions (`importDetail`, `verifyDetail`)
  so `GET /imports/:id/receipt/pdf` prints the screen's figures and the check page's own reasons and answer.
- **Field history and the audit log.** The brief asked for old and new values from the audit trail. Since FIX-12 the
  trail writes a person's name, email, phone and address as `[person]` (it is append-only for seven years, so an
  erased donor's details must not be in it). History therefore shows every change with who, when and where from, the
  values where the trail keeps them (employer, About them), and for contact fields says plainly that the log keeps no
  copy; an address's values come from `donor_address_history`. No new store.
- **Pinned views.** `donor_list_pins` (one row per person, the tab keys in her order). Each tab's count is
  `GET /donors` with that tab's filters through `lib/listFilters.js listQuery`, the same builder the Directory's own
  read now uses, so a tab's number is the rows it opens. The quick chips write conditions into the list's one `where`.

**Follow-up after the staging re-check (29 Nov).** Two things the fleet's clicks found on staging at `766a74a`:
the names Undo wrote an audit row tied to no person, so a name's History showed the Accept and not its Undo (now
`req.audit.perRecord`, one row per person put back; `fix59-data-health` §10 red before, green after); and the
receipt's link lost `?dhImport=` because Donors rewrites the address before Data health mounts, so it opened the
whole org's queue (now taken once when the app loads; seen on staging, fixed and walked locally).
