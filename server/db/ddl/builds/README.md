# Closed (FIX-100)

These are the schema files each build wrote from RULES-1 to FIX-100. They run in name order at the end of `part7.js`, as
part of the baseline, and the build refuses a new file or an edit anywhere in `server/db/ddl/`.

**A new database change is its own file in `server/db/changes/`.** Its README has the form.

A repair of the old script is still possible: change it, and put the new fingerprint (`node server/db/baselineFiles.js`)
and the reason in `docs/architecture/schema-baseline.json` in the same PR. Every database then runs the whole script once
more, so each statement here must stay safe to run again.
