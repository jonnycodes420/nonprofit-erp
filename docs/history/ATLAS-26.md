# ATLAS-26 · First-time donors is its own question, and a list of people has each person once

Fleet, 15 Dec. Class 1 (divergence).

- **A question with its own subject is not a follow-up.** "How many first-time donors this year?" was right when asked
  alone (81) and wrong after "How many people gave this fiscal year?" (89): `askCatalog.followUp` took only the period from
  the new words and kept the old metric. `standsAlone` now reads the words whole when they name another figure, a
  ranking, or who gave in a period they say. The same fault turned "How many gifts last year?" after a money question into money.
- **First-time has one source**, `firstGift.firstTimePeople`: the stored `first_gift_date`, which the Reports tile reads. Atlas
  had counted gift rows only, so a first gift known only from an import was on the tile and not in Atlas. With a fund,
  campaign or other filter it still reads the gifts in that filter. The tile's year now ends when the year does (`{{fyNext}}`).
- **One row per person is `server/atlas/onePerson.js`**, used by the list under an Atlas answer, Ask's engine ("who", "top N"), its query
  layer, and the next ten. It adds up a person's records: money, gifts, Lifetime. It reads Data Health's **high** pairs only, plus
  one name and one email. A "low" pair (one name, two emails) may be two people, so it stays two rows.
- **The sentence keeps the screen's count** (records, as Reports says) and says when the list is shorter and why.
- **Memberships:** the briefing reads `GET /memberships`. Its 2 and 8 were right; the Members list also drew a trashed person's
  two memberships (3 and 9). The list is HONEST-14's. The truth suite now holds the two to each other.

Guard: `tests/lib/atlasFoots.js` (§13 of `tests/atlas16-every-path.test.js`), AI off and on, admin and officer. Planted: first-time
answered by the all-donors count turned it red. Fleet files: `W-1215-Atlas-09`, `W-1215-Atlas-10`.
