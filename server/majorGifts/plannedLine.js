// server/majorGifts/plannedLine.js · FIX-87 item 1. WHAT PROGRAMS KNOWS ABOUT A PLANNED GIFT AND ITS TIMELINE LINE.
//
// Adding a planned gift writes a line ("Planned gift indicated: bequest"), and the two are deleted together
// (server/donors/ownLine.js, which owns the line). A line written since FIX-87 names its gift
// (metadata.planned_gift_id); one written before is the line the same request wrote, stored within seconds of it.
// Loaded by server/boot/signalReaders.js.
"use strict";
const { queryTx } = require("../db/query");
const OL = require("../donors/ownLine");
const AT = "EXTRACT(EPOCH FROM created_at)::float8";

OL.on("planned_gifts", {
  type: "planned_gift", key: "planned_gift_id", record: "planned_gift",
  // The gift on file a line tells about: { id, donorId, at } from the line, `named` when the line names its gift.
  async find(query, orgId, { donorId, at, named }) {
    const [r] = named ? await query("SELECT id FROM planned_gifts WHERE org_id = ? AND id = ?", [orgId, named])
      : await query(`SELECT id FROM planned_gifts WHERE org_id = ? AND donor_id = ? AND ABS(${AT} - ?::float8) <= ? ORDER BY ABS(${AT} - ?::float8), id LIMIT 1`,
        [orgId, donorId, at, OL.LINK_SECONDS, at]);
    return r ? r.id : null;
  },
  // Whose it is, when it was added, and whether another planned gift still says they plan to give.
  async about(client, orgId, id) {
    const [r] = await queryTx(client, `SELECT donor_id, ${AT} AS at,
        EXISTS (SELECT 1 FROM planned_gifts o WHERE o.org_id = planned_gifts.org_id AND o.donor_id = planned_gifts.donor_id AND o.id <> planned_gifts.id) AS others
      FROM planned_gifts WHERE id = ? AND org_id = ?`, [id, orgId]);
    return r ? { donorId: r.donor_id, at: r.at, others: r.others } : null;
  },
});
