// server/donors/giftFundLines.js · GIFTS-2. The schema and the one writer of a
// gift's fund lines (shared/numbers/fundLines.js says what they mean).
//
// The lines are written beside the gift, never instead of it: the gift row, its
// receipt, its deposit line and its one ledger row are unchanged. The gift's
// own `fund_id` and its ledger row's `fund_id` are set to the largest line, so a
// reader that does not cut by lines still sees a real fund.
"use strict";
const { newId } = require("../shared/newId");
const FL = require("../../shared/numbers/fundLines");
const KEPT = require("../core/keptFund");

async function giftFundLinesSchema(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS gift_fund_lines (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL REFERENCES orgs(id),
      gift_id TEXT NOT NULL REFERENCES gifts(id) ON DELETE CASCADE,
      fund_id TEXT NOT NULL,
      amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
      created_by TEXT NOT NULL,
      created_by_name TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_gift_fund_lines ON gift_fund_lines (gift_id, fund_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_gift_fund_lines_org ON gift_fund_lines (org_id, fund_id)`);
}

// Checked before any write: the refusal sentence, or the normalised lines.
// Every fund must be this org's.
// FIX-170: on the funds kept. A screen opened before a merge may send two parts that are one fund now: they are one part, and one part
// left is no split at all: { lines: null, fundId }.
async function checkLines(query, orgId, amount, lines) {
  const refusal = FL.linesRefusal(amount, lines);
  if (refusal) return { error: refusal };
  const norm = FL.normalLines(KEPT.keptLines(await KEPT.awayMap(query, orgId), FL.normalLines(lines).map(l => ({ ...l, amount: l.cents / 100 }))));
  const ids = norm.map(l => l.fundId);
  const found = await query("SELECT id FROM fin_funds WHERE org_id = ? AND id = ANY(?::text[])", [orgId, ids]);
  if (found.length !== ids.length) return { error: "Fund not found", notFound: true };
  return norm.length > 1 ? { lines: norm } : { lines: null, fundId: norm[0].fundId };
}

// Replace a gift's lines (an empty list clears them). `lines` already checked.
// `run` is db.js's. Moves the gift's fund and its ledger
// row's fund to the largest line.
// FIX-264: all of it at once. Written a line at a time, a fund merge in between could meet half a split.
const writeLines = (run, orgId, giftId, lines, by) => require("../db/query").inOneStep(async () => {
  await run("SELECT 1 FROM gifts WHERE org_id = ? AND id = ? FOR UPDATE", [orgId, giftId]);   // the gift first, as a merge does
  await run("DELETE FROM gift_fund_lines WHERE org_id = ? AND gift_id = ?", [orgId, giftId]);
  if (!lines || !lines.length) return;
  for (const l of lines) {
    await run(
      `INSERT INTO gift_fund_lines (id, org_id, gift_id, fund_id, amount, created_by, created_by_name)
       VALUES (?,?,?,?,?,?,?)`,
      [newId("gfl"), orgId, giftId, l.fundId, (l.cents / 100).toFixed(2), by.id || "system:gift-form", by.name || null]);
  }
  await run("UPDATE gifts SET fund_id = ? WHERE org_id = ? AND id = ?", [lines[0].fundId, orgId, giftId]);
  await run("UPDATE fin_transactions SET fund_id = ? WHERE org_id = ? AND gift_id = ?", [lines[0].fundId, orgId, giftId]);
});

// FIX-264: an edit reads the gift, then waits for its turn. A merge of its funds, that merge's Undo or somebody else's save
// may finish in between, and the edit was worked out from what it read. `read` and `now`: { fund_id, parts } (partsOf). True
// when the gift still reads as it did, or already reads as this save asks (the same Save pressed twice). `asks`: { fund_id, linesOut }.
const partsOf = async (query, orgId, giftId) => (await query("SELECT fund_id, amount FROM gift_fund_lines WHERE org_id = ? AND gift_id = ?", [orgId, giftId]))
  .map(l => `${l.fund_id}|${FL.cents(l.amount)}`).sort().join("\n");
function stillFits(read, now, { fund_id, linesOut }) {
  const same = (a, b) => (a.fund_id || null) === (b.fund_id || null) && a.parts === b.parts;
  const split = linesOut && linesOut.length;
  return same(read, now) || same(now, {
    fund_id: split ? linesOut[0].fundId : fund_id !== undefined ? fund_id : read.fund_id,
    parts: linesOut === undefined ? read.parts : linesOut.map(l => `${l.fundId}|${l.cents}`).sort().join("\n") });
}

module.exports = { giftFundLinesSchema, checkLines, writeLines, partsOf, stillFits };
