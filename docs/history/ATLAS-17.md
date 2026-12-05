# ATLAS-17 · Atlas answers only for the org you're in, ranks people and organizations alike, and briefs from what it already answers

5 Dec 2026. Classes 1 (one number, computed once) and 4. ATLAS-16 made single counts match the screens; the fleet's
4 to 5 Dec walk found the edges: another org's name, rankings, three numbers said as one, follow-ups, summaries.

- **Another org named.** No reader knew an org's name, so "How much did Harborlight raise this year?" fell through
  to the period total and said the walk org's figure with a check. `server/atlas/otherOrg.js` reads the names of the
  orgs on Steward and Steward's own sales list (`sales_orgs`, whole names only) before any model. A hit answers for
  her org only, says so ("I can only answer for <org> … That figure is <org>'s, not <named>'s."), and is marked
  refused, never done. A first word alone matches only when it is capitalised, five letters or more, not a common
  word, not in her org's name and not a name of one of her own people. No other org's figure is read.
- **Biggest donor.** Read as a person called "our biggest donor". `biggestDonor.js` reads the Donors page's
  Lifetime sort (or Reports > Top donors for a period) as her: neither filters by kind. The "2 records" were the
  only rows with `kind = 'organisation'` (written by an import's column); Add Person never stores a kind. One
  rule, `shared/numbers/isOrganization.js`, counts a stated kind in either spelling or, with none, a name that reads
  as an organization; the Ask query plan's `kind` reads it. No row needs a write (`scripts/ops/atlas17-org-kind.js`
  lists them, read only).
- **Three numbers.** `drafted` counted gifts that sit in a draft (one draft thanks every gift a person gave that
  day); drafts ready are now the drafts Acknowledgments lists (`waiting.ready`). "Recurring revenue each month"
  missed the recurring reader's words. Cornelius's $1,125: the fiscal total (givingBetween) netted a $15 refund but
  the gifts listed under it were positive rows only. The refund is listed now, and a listing is shown only when it
  foots to the total (`rowsFoot`).
- **Names and follow-ups.** Ask's `resolvePerson` refused capitalised pairs before trying the short-form match
  Atlas uses; now it tries `orgNames.matches` first, so both find "Fenwick Holdings, Inc.". A count or list after
  one person's total had no person subject and fell to the fiscal year; `periodFollow.personAnswer` keeps it.
- **Briefings.** `briefing.js` splits a briefing (or a question whose every part is a known count) into facets,
  each read the way its single question reads it, then the first three of "Who should I call first today?". A facet
  that fails says so in its own line. With AI on the model may write the opening sentence only, and one with a
  digit is dropped. "What changed this week?" is `weekChanges.js`: four figure sources over seven org days.
- **Found, not fixed (next brief).** Atlas's giving_total reads "this year" as the calendar year while /ask reads
  it as the fiscal year.
- **The staging re-check found one more.** With AI on, the model's opening sentence came back as "Here is the
  opening sentence: …" and "Here is a one-sentence opening for the briefing: --- **…**". The filter dropped only
  digits. `cleanOpener` now keeps one plain sentence and nothing else (no preface, markdown, figure or second
  sentence); anything else falls back to the template. Follow-up PR after #653.
