# LETTERS-1 · needs Jonathan

- Run the campaign duplicates script for the pilot on prod (dry run first, read it, then apply with the pilot's org id): `railway run --environment production --service 799fdd60-1918-499c-84da-fd572d8abdef -- node scripts/ops/letters1-campaign-duplicates.js --org <pilot org id>`, then the same with `--apply --i-know-this-is-prod`. Each merge prints its Undo path.
