// server/finance/postingState.js · MONEY-2 item 1. ONE POSTING, ONE UNDO STATE, ON EVERY SCREEN.
//
// Fleet (7 to 8 Dec): "After the Wave 16 import was undone through Imports, Finance Recent postings still shows a
// live Undo on '1,000 gifts, $5,000', '1 gift, $50' and '2 gifts, $55.55'." The import's undo deletes its gifts'
// ledger rows (server/imports/undo.js) and never told the posting batch, so Finance read `undone_at IS NULL` and
// offered an Undo with nothing left to take off. A click "undid" zero rows and said so.
//
// The rule every surface reads (Finance's Recent postings, Recent changes, the undo route itself):
//   a posting is UNDONE when its Undo ran (undone_at) OR none of its ledger rows is left (every gift it posted
//   was deleted, by an import's undo, a delete, a merge). An undone posting says "Undone <date>" and offers no
//   button; the route refuses a second undo with a sentence. A trigger (server/db/ddl/builds/2026-12-08-money2.js)
//   stamps undone_at when a batch's last row goes, so the date is real from now on; a posting emptied before it
//   says "Undone" with the day its gifts went when that is known (scripts/ops/money2-undone-postings.js lists them).
"use strict";
const { formatCentsPlain: usd } = require("../money/money");

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDay = at => { if (!at) return null; const d = new Date(at); return Number.isNaN(d.getTime()) ? null : `${MON[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`; };

// SQL: rows of `ledger_post_batches b` carry rows_left (the ledger rows still holding this batch's id).
const ROWS_LEFT = (b = "b") => `(SELECT COUNT(*)::int FROM fin_transactions ft WHERE ft.org_id = ${b}.org_id AND ft.post_batch_id = ${b}.id)`;

// The one state of one batch row ({ undone_at, rows_left }).
function postingState(b) {
  const empty = b && b.rows_left != null && Number(b.rows_left) === 0;
  const undone = !!(b && (b.undone_at || empty));
  const on = shortDay(b && b.undone_at);
  return { undone, words: undone ? (on ? `Undone ${on}` : "Undone: its gifts were removed") : null,
    sentence: undone ? (on ? `That posting was already undone on ${on}. Nothing changed.` : "That posting was already undone: its gifts were removed, so there is nothing left to take off the books. Nothing changed.") : null };
}

// What the batch posted, in words: "1,000 gifts, $5,000" or, for a refund's posting, "1 refund, $4 back".
function postingWords(b) {
  const n = b.gift_count ?? 0, c = b.cents ?? 0;   // numbers: every reader's SELECT casts them (::int, ::float8)
  if (c < 0 && n === 0) return `1 refund, ${usd(-c)} back`;
  return `${n.toLocaleString("en-US")} ${n === 1 ? "gift" : "gifts"}, ${usd(c)}`;
}

// The batches Finance and Recent changes show: newest first, live or undone, each with its state.
async function recentPostings(query, orgId, { limit = 5, by = null, days = null } = {}) {
  const rows = await query(
    `SELECT b.id, b.gift_count::int AS gift_count, b.cents::float8 AS cents, b.created_at, b.created_by, b.created_by_name, b.undone_at, b.undone_by_name, ${ROWS_LEFT("b")} AS rows_left
       FROM ledger_post_batches b
      WHERE b.org_id = ?${by ? " AND b.created_by = ?" : ""}${days ? ` AND b.created_at > NOW() - INTERVAL '${Number(days)} days'` : ""}
      ORDER BY b.created_at DESC LIMIT ${Number(limit) || 5}`, by ? [orgId, by] : [orgId]);
  return rows.map(b => ({ ...b, state: postingState(b), words: postingWords(b) }));
}

// Recent changes' rows for the postings this person made: Undo while live, "Undone <date>" after.
async function recentChangeRows(query, orgId, userId, days) {
  const list = await recentPostings(query, orgId, { limit: 20, by: userId, days });
  return list.map(b => ({
    id: "post:" + b.id, kind: "ledger_post", sentence: `Posted to the books: ${b.words}.`, at: b.created_at,
    ...(b.state.undone ? { undoneWords: b.state.words }
      : { undoLabel: "Undo", undo: { method: "POST", path: `/finance/ledger-post/${encodeURIComponent(b.id)}/undo`, body: {} } }),
  }));
}

module.exports = { postingState, postingWords, recentPostings, recentChangeRows, ROWS_LEFT };
