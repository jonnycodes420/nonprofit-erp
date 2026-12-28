# One file per database change (FIX-100)

Every change to the database's layout is its own file here, named for the day and the brief: `2027-01-12-fix104.js`.
Not 001, 002: two builds open at once would both take the next number. A start runs each file the database has no line for
in `schema_changes`, in name order, and writes the line. A file merged late with an earlier date still runs.

`server/db/ddl/` is closed. It is the baseline: what every database had before this folder.

## A change

```js
// server/db/changes/2027-01-12-fix104.js · FIX-104. WHERE A PERSON CAME FROM.
exports.run = async db => {
  await db.query(`ALTER TABLE donors ADD COLUMN IF NOT EXISTS came_from TEXT`);
  await db.query(`CREATE TABLE IF NOT EXISTS came_from_notes (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    note TEXT,
    created_by TEXT NOT NULL,
    created_by_name TEXT)`);
};
```

It runs once, in one transaction with its line, so there is never one without the other. If it fails, the server stops and
says which file and why, the old build keeps serving, and the next start tries again.

Touch one busy table (`gifts`, `donors`) per file. A change holds the first while it waits for the second, and so does everyone.

## An index on a table with rows in it

`CREATE INDEX CONCURRENTLY` can't run in a transaction. Say so, use `concurrentIndex.js`, and make it safe to run twice.
The server waits for it before it opens.

```js
// server/db/changes/2027-01-14-fix106.js · FIX-106. THE NOTES LIST OPENS FAST.
const { buildIndex } = require("../concurrentIndex");
exports.outsideTransaction = true;
exports.run = db => buildIndex(db, "came_from_notes_org", `CREATE INDEX CONCURRENTLY IF NOT EXISTS came_from_notes_org ON came_from_notes (org_id)`);
```

## A change that takes something away

Roll back puts the older build on the newer database, so a change only adds. If one has to take away or tighten, a line in
the file says why the build before it still works:

```js
// Safe because: nothing has read came_from_notes since FIX-106, two builds ago.
```

## What the build refuses (`node scripts/ci/schema-changes.js`)

- editing, renaming or deleting a file here that is already on main. Write another change.
- a new file, or an edit, in `server/db/ddl/`.
- a write to saved rows (INSERT, UPDATE, DELETE, TRUNCATE, MERGE, COPY) and DROP SCHEMA, whatever the file says. A function's
  body and a trigger's own events are fine.
- DROP of anything, RENAME, DISABLE TRIGGER, a column's type change, SET NOT NULL, or a new NOT NULL column with no default,
  without a `Safe because:` line. A trigger dropped and made again in the same file is fine.
- dropping or renaming what the old script or a start makes, even with that line: it would come back while the record said it
  was gone. Take it out of there in the same PR, with the new fingerprint and the reason.
- dropping something named with a variable. Write the name out.
- BEGIN, COMMIT or ROLLBACK as a statement: the start opens and closes the transaction.
- requiring app code. A line says what ran, so the whole change is in the file. (`concurrentIndex.js` is the exception.)
- making again a function, trigger or constraint the baseline makes. The baseline runs whole when it is repaired, and would put
  its own back. Change it there, in the same PR as its new fingerprint and the reason.

Changes to saved rows are not layout. They stay in a script a person runs (`scripts/ops/`).
A new column that points at a person joins `MERGE_REFS` (`tests/clean1-merge.test.js` reads this folder). A new table gets
its product in `docs/architecture/products.json`.
