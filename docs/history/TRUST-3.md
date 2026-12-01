## TRUST-3 · Billing never blank, and every count is the count of what it opens (2026-11-30)

From Muse's fleet report for the night of 29 to 30 Nov (staging 196f376). Classes 1, 5 and 6. Jonathan added a seventh
item on 30 Nov: the route map's Two sources list becomes a CI ratchet, taken to zero.

- **Billing (item 1).** `/app/billing` was never a page. Billing is a Settings section, so the address parsed as a tab
  named "billing" that nothing draws: the rail and nothing else, for every role, on prod too. Neither PRICING-2 nor
  ACCESS-4 caused it. The address (and `/app/plan`) now opens Settings → Billing. Someone Billing isn't for reads
  "Billing is open to your organization's admins.", and a Billing read that fails says so instead of "Loading…"
  for ever.
- **One count, one list (item 2).** Each pair the fleet found apart had its own cause:
  - The Thank-yous tab counted gifts waiting while its list showed drafts ready. It now counts the drafts, and the
    gifts with no draft are their own line, whose figure opens them (`unthanked`, `undrafted: true`).
  - Recent gifts showed `rows.length` of a 50-row page.
  - "Ask the N volunteers" counted paused, former and erased people (`shared/numbers/volunteerAsk.js` is now the one
    rule) and opened the whole roster rather than those N.
  - The Team tab's list never carried an owner: a `-- NUMBERS-9` comment in `/donors/summaries` swallowed
    `assigned_to, assigned_to_name` (PRICING-2's diff).
  - "N people match" counted rows (a household once) beside "N people in all".
  - Home's Major gifts card counts every portfolio while the board opens on "My portfolio". It now says "All
    portfolios" and opens the board on them.
  `tests/lib/trust3Checks.js` asks each pair in `assertSurfacesAgree`.
- **One slot per person (item 3).** The four "Ledger Recheck One" rows were one person on four records: same name,
  same email, made by one import. A slot is a person now (records sharing an email are one), with that person's other
  reasons listed inside it, and rows stored before the fix are folded the same way when read. A draft on a row always
  has Copy the draft and Write to them. Sending stays in the composer.
- **At once (item 4).** Mark sent's Undo didn't re-read the list, so un-hiding the row found nothing. Reports' Add to a
  journey closed its dialog before it could say anything. Everyone, Donors and Contacts showed whatever read landed
  last. The Next banner named one gift where two were waiting.
- **Hours and a sentence (item 5).** Include volunteer hours now sits on the year-end run itself, and its dry run lists
  each person: what they gave, and their hours. The deposit question was counted before IMPORT-13 set aside a gift
  Steward already had, which produced "-1 are not asked about".
- **Why the dead-control leg missed six (item 6).** Each rule is now red on main's build (or on a planted copy) and
  green on the branch:
  - Show them was past the 40-control cap and never clicked. Even when clicked, any redraw counted as alive. A
    control that names a count is now judged first and must bring at least half that many new people or rows.
  - Real links counted without a click, so `/donors/undefined` passed. Every link on screen is now swept for one that
    names no record.
  - `<select>`s were never controls, so "Tag: any" passed. A menu with one choice is now dead.
  - Clear filters changed the page while More filters stayed open, and the pass closes More filters before it reaches
    Clear anyway. The walk now opens the panel, clears, and checks that it closed.
  - The search box and the sort menu were never driven. The walk now types and empties the box, and checks Sort: name
    against the names as shown.
- **Two sources (item 7).** The 8 rows came from three figure keys whose `{ key, params }` was written in two modules
  each. `shared/numbers/attach.js` builds them once. `route-map.js --check` fails a new row or a stale baseline entry
  (`docs/architecture/baseline/two-sources.json`, now empty). It was proven red on main's code (8 rows) and on a
  planted literal (2 rows).
