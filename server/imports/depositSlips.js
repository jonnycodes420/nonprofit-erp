// server/imports/depositSlips.js · FIX-86 item 5. THE BANK SLIPS STILL STANDING, for the one list of deposits
// (server/core/deposits.js list). What each holds is added up there, from the gifts.
"use strict";

require("../core/deposits").onSlips(async (query, orgId, { now, timeZone, limit }) => {
  const IU = await import("../../shared/importUndo.js");
  const rows = await query(
    `SELECT id, name, committed_at AS at, actor_user_id, actor_user_name AS by, rows_in, summary_json FROM imports
      WHERE org_id = ? AND shape = 'deposit' AND reversed_at IS NULL ORDER BY committed_at DESC, id DESC LIMIT ${Number(limit) | 0}`, [orgId]);
  return rows.map(r => {
    const s = typeof r.summary_json === "string" ? JSON.parse(r.summary_json || "{}") : r.summary_json || {};
    const until = IU.undoUntil("deposit", r.at);
    return { id: r.id, name: r.name, day: s.depositDate || null, at: r.at, by: r.by || null, actorId: r.actor_user_id, lines: Number(r.rows_in) || 0,
      notGiftCents: s.notGiftCents || 0, open: !!until && until > now, undoPath: `/imports/${encodeURIComponent(r.id)}/reverse`,
      closedWords: IU.undoWords(until, { now, timeZone, shape: "deposit" }).replace("Undo window closed", "Undo closed") };
  });
});
