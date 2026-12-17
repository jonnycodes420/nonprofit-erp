// server/outreach/skippedThanks.js · SAFE-4 item 1. A SKIPPED THANK-YOU CAN BE BROUGHT BACK.
//
// Fleet (4 to 5 Dec): "click Skip on a draft and let the toast expire (about 90 seconds). There is
// then no path back ... The audit vocabulary includes 'unskip' and 'restored a draft', but no
// screen exposes them." A draft is skipped three ways (Skip on Home, Not sending this, Atlas's
// skip); each stamps thank_you_drafts.skipped_at, and now skipped_by. Two ways back:
//   · Acknowledgments' Skipped list (GET /thank-yous/skipped): every skipped draft whose gift
//     still waits to be thanked, with Restore (POST /thank-yous/:id/unskip), for anybody's skip
//     and for skips made before this build;
//   · Recent changes: a skip she made in the last 30 days, with Undo (the same POST).
// Restore puts the draft back exactly where READY reads it (shared/numbers/thankBacklog.js), so
// the restored draft is in the thank-you list the moment the list re-reads.
"use strict";

const TB = require("../../shared/numbers/thankBacklog");
const { storedCentsOr0 } = require("../money/cents");

const LIST_DAYS = 30;
const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || "")); return m ? `${MON[+m[2] - 1]} ${+m[3]}, ${m[1]}` : ""; };

// Skipped, not sent, and its gift still waiting: what Restore would put back in the list.
// An open draft (of any date) with skipped_at reversed, so the two can never disagree about a draft.
const SKIPPED = (t = "td", g = "g", d = "d") =>
  `(${t}.skipped_at IS NOT NULL AND ${TB.OPEN_DRAFT(t, g, d).replace(`${t}.skipped_at IS NULL`, "TRUE")})`;

async function skippedList(query, orgId) {
  const rows = await query(
    `SELECT td.id, td.donor_id, td.gift_id, td.skipped_at, td.skipped_by_name, d.name AS donor_name,
            g.amount::text AS amount, g.date::text AS gift_date
       FROM thank_you_drafts td
       JOIN gifts g ON g.id = td.gift_id AND g.org_id = td.org_id
       JOIN donors d ON d.erased_at IS NULL AND d.id = td.donor_id AND d.org_id = td.org_id
      WHERE td.org_id = ? AND ${SKIPPED("td", "g", "d")}
      ORDER BY td.skipped_at DESC LIMIT 200`, [orgId]);
  return rows.map(r => ({ id: r.id, donorId: r.donor_id, giftId: r.gift_id, donorName: r.donor_name,
    cents: storedCentsOr0(r.amount), giftDate: r.gift_date, skippedAt: r.skipped_at, by: r.skipped_by_name || null,
    sentence: `The ${usd(storedCentsOr0(r.amount))} thank-you to ${r.donor_name || "a donor"} for ${dayWords(r.gift_date)}.` }));
}

// Recent changes: the skips this person made, still skipped, with Undo.
async function recentRows(query, orgId, userId) {
  const rows = await query(
    `SELECT td.id, td.skipped_at, d.name AS donor_name, g.amount::text AS amount, g.date::text AS gift_date
       FROM thank_you_drafts td
       JOIN gifts g ON g.id = td.gift_id AND g.org_id = td.org_id
       JOIN donors d ON d.erased_at IS NULL AND d.id = td.donor_id AND d.org_id = td.org_id
      WHERE td.org_id = ? AND td.skipped_by = ? AND td.skipped_at > NOW() - INTERVAL '${LIST_DAYS} days'
        AND ${SKIPPED("td", "g", "d")} AND COALESCE(td.sent_batch_id, '') NOT LIKE '${require("./beforeSteward").PREFIX}\\_%'   -- FIX-63: a Clear is one row of its own (beforeSteward.js); a Mark sent since undone keeps its own tag
      ORDER BY td.skipped_at DESC LIMIT 20`, [orgId, userId]);
  const cleared = await require("./beforeSteward").recentRows(query, orgId, userId);   // FIX-63 item 5: old thank-yous cleared, one row a Clear
  return cleared.concat(rows.map(r => ({
    id: "tys:" + r.id, kind: "thank_you_skipped", at: r.skipped_at,
    sentence: `Skipped the ${usd(storedCentsOr0(r.amount))} thank-you to ${r.donor_name || "a donor"} for ${dayWords(r.gift_date)}.`,
    until: new Date(new Date(r.skipped_at).getTime() + LIST_DAYS * 864e5).toISOString(), undoLabel: "Bring back",
    undo: { method: "POST", path: `/thank-yous/${encodeURIComponent(r.id)}/unskip`, body: {} },
  })));
}

// The skip stamp, one SQL fragment for every door that skips a draft.
const STAMP = "skipped_at = NOW(), skipped_by = ?, skipped_by_name = ?";

module.exports = { skippedList, recentRows, SKIPPED, STAMP, LIST_DAYS };
