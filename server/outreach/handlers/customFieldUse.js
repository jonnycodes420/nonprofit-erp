// server/outreach/handlers/customFieldUse.js · FIX-116. WHAT A JOURNEY HAS TO
// SAY ABOUT A FIELD IT STARTS FROM (server/donors/customFieldUse.js asks).
"use strict";
const { query, queryTx, runTx } = require("../../../db");

function mount(ctx) {
  const { fieldDates, orgToday, orgTz } = ctx;
  const today = async orgId => orgToday(await orgTz(orgId));      // ORG_TZ_SEAM_OK
  const isDate = f => f && f.entity === "donor" && f.type === "date";

  require("../../donors/customFieldUse").register({
    async question(orgId, field) {
      if (!isDate(field)) return null;
      const journeys = await fieldDates.journeysUsing(query, orgId, field.id);
      if (!journeys.length) return null;
      const [{ n }] = await query(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=? AND deleted_at IS NULL AND erased_at IS NULL
                                      AND btrim(COALESCE(custom_fields->>(?::text), '')) <> ''`, [orgId, field.key]);
      const FD = await import("../../../shared/fieldDate.js");
      const list = journeys.map(j => ({ id: j.id, name: j.name, on: j.on === true }));
      return { ...FD.archiveQuestion(field.label, list, n), journeys: list, dates: n };
    },
    // In the archive's own transaction: the field and its journeys, or neither.
    async putAway(client, orgId, field) {
      if (!isDate(field)) return [];
      const on = (await fieldDates.journeysUsing((sql, args) => queryTx(client, sql, args), orgId, field.id)).filter(j => j.on === true);
      if (on.length) await runTx(client, `UPDATE cultivation_templates SET journey_enabled=false, updated_at=NOW() WHERE org_id=? AND id = ANY(?::text[])`, [orgId, on.map(j => j.id)]);
      return on.map(j => j.name);
    },
    async valuesSaved(orgId, donorId) { await fieldDates.runFieldDates(orgId, await today(orgId), { donorId }); },
    async imported(orgId, donorIds) { return fieldDates.importNotice(orgId, donorIds, await today(orgId)); },
  });
}

module.exports = { mount };
