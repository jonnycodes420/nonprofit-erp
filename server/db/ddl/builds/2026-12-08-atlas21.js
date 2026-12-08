// server/db/ddl/builds/2026-12-08-atlas21.js · ATLAS-21 item 1. ONE DECISION PER ATLAS CARD, EVER.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry).
//
//   atlas_card_decisions   the first answer a person gave an Atlas card (server/atlas/cardToken.js).
//     decision             'yes' (her Record, Send or Keep, while it writes and after) | 'no' (Not now, Discard,
//                          Dismiss). The primary key is the card, so a second answer can never be written: a yes
//                          racing a Not now, a double click and a replayed POST all meet the same row.
//     decided_by           the person who answered.
// No row is written here.
async function run(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS atlas_card_decisions (
    org_id TEXT NOT NULL,
    memo_id TEXT NOT NULL,
    card_id TEXT NOT NULL,
    decision TEXT NOT NULL CHECK (decision IN ('yes','no')),
    decided_by TEXT,
    decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (org_id, memo_id, card_id))`);
}
module.exports = { run };
