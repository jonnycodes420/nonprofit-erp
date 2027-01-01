// server/erasure/lookedOnce.js · FIX-283. A FILE'S BATCH ASKS ONCE WHETHER ANYBODY IN IT WAS ERASED, NOT ONCE A ROW.
//
// The database looks at the person each new row names (server/erasure/everyTable.js). For a batch of a file that is thousands of looks
// at people the batch already knows, so it asks for all of them in one read, which also holds them until the file is saved. Nobody
// erased: the rows of gifts and the timeline skip their own look. Somebody erased: nothing is skipped, and each row is looked at.
//
// `run` may only save rows for the people in `ids`, inside the transaction `client` is in. Nothing else may set steward.looked_once.
"use strict";
const { queryTx } = require("../../db");

const set = (client, on) => queryTx(client, "SELECT set_config('steward.looked_once', ?, true)", [on ? "on" : ""]);

async function lookedOnce(client, ids, run) {
  const people = [...new Set(ids.filter(Boolean))];
  const [{ gone }] = await queryTx(client, `SELECT COUNT(*) FILTER (WHERE p.erased_at IS NOT NULL)::int AS gone
    FROM (SELECT d.erased_at FROM donors d WHERE d.id = ANY(?::text[]) ORDER BY d.id FOR KEY SHARE) p`, [people]);
  if (gone) return run();
  await set(client, true);
  // On an error the savepoint or the transaction it is in is rolled back, and the setting with it.
  const out = await run();
  await set(client, false);
  return out;
}

// A file's gifts are money that moved, whoever pressed Import and whether or not the import was given a number: the rule on gifts keeps them.
const fromFile = client => queryTx(client, "SELECT set_config('steward.from_file', 'on', true)", []);

module.exports = { lookedOnce, fromFile };
