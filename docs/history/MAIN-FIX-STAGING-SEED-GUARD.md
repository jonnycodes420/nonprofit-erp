# MAIN-FIX-STAGING-SEED-GUARD

FIX-171's review (28 Dec 2026) handed `staging-seed.js` staging's address and a second database with the same name. It passed
its check, which compared names only, and replaced the demo organization there. `--ci-walker-only` and `--founder-only` wrote
before even that check. `seed-demo.js --staging` and `staging-trash-tidy.js --apply` compared names only too.

`/health` can only repeat a name, so the proof is something only that server can put in only its own database: the count it
keeps of a sign-in nobody has. The script asks the server to try one with a random word in it, then looks for the word through
its own connection. Nothing is written through that connection until it is found, and no answer means no.

Turned down: a fingerprint of the database on `/health` (a public page would say more, and a restored copy could carry the same
one), and comparing rows (a copy has the same rows).

Left alone: older one-time scripts that take `--staging-api` (`flows10-*`, `flows15-*`, `numbers10-*`, `numbers11-*`) and
`flows14-orphan-refunds.js`, which ask `/health` for "staging" and don't compare the database at all.
