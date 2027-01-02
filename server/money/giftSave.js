// server/money/giftSave.js · FIX-97. A GIFT AND ITS LINES ARE SAVED TOGETHER, AND THE BOOKS NEVER COST ANYBODY A GIFT.
//
// recordGift and a dispute won back save a gift in one statement with its ledger line (server/finance/ledgerPost.js
// `statement`) and, for recordGift, its timeline line. This is what the two share: which refusals are answered by saving the
// gift without a line, and Core's own facts the ledger line looks up inside that statement.
"use strict";

// Each takes the SQL for an id ("$3", "?") and is one value, or true or false.
const POSTS_SQL = org => `NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = ${org} AND o.ledger_posting_enabled = FALSE)`;   // it may turn posting off
const GIFT_ACCOUNT_SQL = org => `(SELECT id FROM accounts WHERE org_id = ${org} AND code = '4010' LIMIT 1)`;   // Individual Contributions, as ensureOrgLedger reads it
const PERSON_NAME_SQL = id => `(SELECT name FROM donors WHERE id = ${id})`;
const GIFT_HELD_SQL = (id, org) => `SELECT id FROM gifts WHERE id = ${id} AND org_id = ${org} FOR KEY SHARE`;   // nothing when it is gone; else not deleted before we finish

// Did Postgres answer "no"? Then nothing of that statement is in, and it may be sent again. After a lost connection or a
// timeout the gift may already be in: sent again, a gift with a key would look like a duplicate and one without would be two.
// (22 bad data, 23 a constraint, 42 no such column or table, P0 a trigger's own refusal; a deadlock is undone whole.)
const refused = e => { const c = String((e && e.code) || ""); return /^(22|23|42|P0)[0-9A-Z]{3}$/.test(c) || c === "40P01" || c === "40001"; };

// Inside an open transaction one refused statement spoils everything after it, so there it is tried behind a savepoint.
async function apart(q, fn) {
  if (!require("../db/query").inAmbientTransaction()) return fn();
  await q("SAVEPOINT gift_books");
  try { const r = await fn(); await q("RELEASE SAVEPOINT gift_books"); return r; }
  catch (e) { await q("ROLLBACK TO SAVEPOINT gift_books"); await q("RELEASE SAVEPOINT gift_books"); throw e; }
}

// A GIFT IS NEVER REFUSED BECAUSE OF THE BOOKS. `save(way)` is the gift's statement. It is sent each way in `ways`, the whole
// thing first and the gift alone last, going on to the next only when Postgres refused the one before.
async function saveGift(q, ways, save) {
  for (let i = 0; ; i++) {
    if (i === ways.length - 1) return save(ways[i]);
    try { return await apart(q, () => save(ways[i])); }
    catch (e) { if (!refused(e)) throw e; console.error("[gift] refused, so tried again with less, in case its line in the books or on the timeline was the reason:", e.message); }
  }
}

module.exports = { POSTS_SQL, GIFT_ACCOUNT_SQL, PERSON_NAME_SQL, GIFT_HELD_SQL, refused, apart, saveGift };
