# ORG-1 · No line of app code names one organization

**The count was measuring the wrong thing.** On 17 December the `org-specific` baseline held 79 lines in 47 files. The pattern matched any quoted `org_…`, and 69 of those lines are Steward's own words: error codes (`org_not_found`, `org_changed`), reasons a message did not go (`org_emails_disabled`), merge fields (`org_name`, `org_address`) and one table name. None of them names an organization, and renaming them would have changed the API for nothing. One more was a comment. Nine really named one. The pattern also missed two: a slug (`org-stagewalk`) and an id inside a log line (`org_creo: …`). `scripts/ci/org-names.js` now tells an id from a word: the words are a short list, so a new id fails until somebody looks at it.

**The eleven lines that named an organization:**

| Line (17 Dec) | Org | What it did only for that org | Becomes |
|---|---|---|---|
| `server/mail/mailPolicy.js` `DEMO_ORG_IDS` | the four demos | nothing: an exported list nobody read since FIX-50 | dead, deleted |
| `server/mail/sendGateMigration.js` | `org_creo` | on 27 Oct, once, turned automatic email on for CREO's recent recipients | dead: ran once, keyed, on every database with people in it |
| `server/db/ddl/part7.js` | `org_creo` | the log line of that one-shot | dead, with it |
| `server/db/ddl/part5.js` | `org_creo`, `org_b72demo` | left both out of STAFF-MAIL-1's one-shot (31 Oct) | dead: ran once, flagged; the columns' defaults say the same |
| `routes/agent.js` `showcase` | `org_b72demo` | read three Harborlight people into the answer an org with nobody in it gets | dead: no screen has read it since the Agent page went (AGENT-5) |
| `server/memberships/embed.js` | `org-stagewalk` | the org staging's `/embed-demo.html` shows when none is asked for | a setting: the test org whose background work is switched on (`orgs.run_background_work`) |
| `server/orgs/orgKind.js` `DEMO_ORG_IDS` | the four demos | made each Kind = Demo when created, kept each from deletion, and let Atlas look things up there | data: Kind (`orgs.org_kind`), which the seeds already write |
| `server/orgs/orgKind.js` `KEPT_FIXTURE_IDS` | `org_creo`, `org_stagewalk` | background work ran there whatever the Kind | a setting that was already there: "Run background work for this test org" in /admin |
| `server/shared/assetStore.js` | `org_creo` | left out of the half-hour job that moves a failed upload to the bucket | dead: FIX-58 stopped uploads falling back, so the job had nothing left to move; the ops script keeps the move and the exception |
| `server/db/seed.js` `keepEarlierTotals` | `org_creo` | an every-org form that skipped CREO | dead: only the boot seed calls it, for its own org |
| `server/db/seed.js` `seedData` | `org_creo` | the boot seed | a seed: moved to `scripts/seed/` |

**The words, by area (69 lines, no change needed):** mail and outreach 27 (why a message waits or is refused, merge fields, whose voice a draft used), giving 11 (`org_form`, `org_list`, `org_default`), billing and the console 10 (`org_not_found` and the like), brand and letters 7 (merge-field keys), the wrong-organization guard 5 (`org_changed`, the 409 when a page belongs to another sign-in), boot, AI and the rest 9. File by file: `git show 6430f4d00:docs/architecture/baseline/org-specific.json`.

**Left alone on purpose.** `server/mail/mailBlock.js` holds addresses never mailed from any org; only Jonathan edits it, and it is a rule about an address. Sample text in previews says "Harborlight Youth Collective" until the org's own name replaces it. Comments that say which org a finding came from are history, not a code path.

**The rule is hard now.** `arch-check` fails an org id or slug in app code with no baseline. The ids live in `scripts/lib/fixtureOrgs.js`, for the seeds and the repair scripts. The word list refuses a word with a digit in it, or a made-up org's id, so an id can't be waved through as a word.

**No new setting was needed.** Each difference already had one: Kind (FIX-50) and the background-work switch (BGWORK-1) were built after the ids were written in, and the ids stayed beside them. On staging only the walk org needed its switch turned on (`scripts/ops/org1-settings.js`); on prod, CREO's Kind has to be read before Ship.

**One thing changes for other orgs.** The delete guard in /admin refuses any org whose Kind is Demo, not only the four. Deleting one takes changing its Kind first.
