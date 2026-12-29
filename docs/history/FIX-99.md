# FIX-99 · Walls between organizations, inside the database

## Part 1 · It only watches (2026-12-28)

**Why.** Every query names its organization and the tests try about a thousand ways to cross over, but the database itself doesn't
check. Before it can, Steward has to know which organization each piece of work is for, and where in the code that is never said.

1. **One place knows it** (`server/db/orgScope.js`), named at the doors that let somebody in and from a job's own row.
2. **Statements that name nothing are listed by place** on `/ops`. An answer that holds another organization's rows is one alert a day.
3. **Every new connection sends `SET ROLE NONE`,** so that a rollback from part 2 can't be handed a connection it can't read with.

**Chosen.** The line that asked is taken when the statement is asked for, before it waits for a connection; taken when it is sent, it
named the caller's caller, or nothing. The list is kept in `ops_snapshots`, one row a process, so no table was added. A person's own
`users` row stays in the first organization they belonged to, so reading it in their second is not a crossing; nor are `/admin` and
`/ops` for Steward's own staff, though a support session inside one organization is held to that one.

**Found in review, before it merged.** (1) A connection dropped while it was being set back to itself ended the whole process, because
pg-pool has no error listener on at that step. (2) Reads that cross on purpose raised alarms: the mailbox check, inviting somebody with
a login elsewhere, and switching organization. They now say why they cross, or read whose row it is. (3) A login read without its id was
excused if it was in the asker's first organization, which hid real crossings there; only a row that says whose it is can be theirs.
(4) One failed read of the tables at start left nothing watched while `/health` said "watching". It tries again, and says "starting".

**Cost.** About 0.01 ms a statement, 0.03 ms for one that names nothing, and one short trip for each new connection.

**The test** (`tests/fix99-walls.test.js`) makes its database's owner the way Supabase does, and starts every connection as a weaker
user, which is the only way to see what `SET ROLE NONE` is for on a laptop.
