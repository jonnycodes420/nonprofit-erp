// server/core/countTables.js · HAVE POSTGRES COUNT A TABLE THAT JUST GREW (ANALYZE).
//
// Postgres plans a page from counts it takes on its own schedule. Right after a big write it plans as if the new rows weren't
// there, and the next page is slow or refused. So a big write ends with this: an import (middleware/analyzeAfterImport.js)
// and a big posting to the books (server/finance/ledgerPost.js).
// Each count runs on its own connection with a statement and lock timeout, so it can never block the write, a screen or
// autovacuum: one that can't run now is skipped, in words. Call it after the write has saved, never inside its transaction.
"use strict";
async function countTables(tag, tables) {
  const { withClient } = require("../../db");
  const { putLimitBack } = require("../shared/requestLimits");
  return withClient(async c => {
    try {
      await c.query("SET statement_timeout = '20s'");
      await c.query("SET lock_timeout = '2s'");
      for (const t of tables) {
        try { await c.query(`ANALYZE ${t}`); } catch (e) { console.warn(`[analyze] ${tag}: ${t} skipped (${e.message})`); }
      }
    } finally {
      await putLimitBack(c);   // FIX-234: the request's own limit, not none
      await c.query("RESET lock_timeout").catch(() => {});
    }
  }).catch(e => console.warn(`[analyze] ${tag}:`, e.message));
}
module.exports = { countTables };
