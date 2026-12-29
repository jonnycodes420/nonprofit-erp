// server/outreach/handlers/customFieldUse.js · FIX-116. WHAT A JOURNEY HAS TO
// SAY ABOUT A FIELD IT STARTS FROM (server/donors/customFieldUse.js asks).
"use strict";
const { query, queryTx, runTx } = require("../../../db");

function mount(ctx) {
  const { fieldDates, firstSteps, orgToday, orgTz } = ctx;
  const today = async orgId => orgToday(await orgTz(orgId));      // ORG_TZ_SEAM_OK
  const isDate = f => f && f.entity === "donor" && f.type === "date";

  require("../../donors/customFieldUse").register({
    async question(orgId, field) {
      if (!isDate(field)) return null;
      const journeys = await fieldDates.journeysUsing(query, orgId, field.id);
      if (!journeys.length) return null;
      const n = await require("../../core/ownDates").countWith(query, orgId, field.key);
      const FD = await import("../../../shared/fieldDate.js");
      const list = journeys.map(j => ({ id: j.id, name: j.name, on: j.on === true }));
      return { ...FD.archiveQuestion(field.label, list, n), journeys: list, dates: n };
    },
    // In the archive's own transaction: the field and its journeys, or neither.
    async putAway(client, orgId, field) {
      if (!isDate(field)) return [];
      const on = (await fieldDates.journeysUsing((sql, args) => queryTx(client, sql, args), orgId, field.id)).filter(j => j.on === true);
      if (on.length) await fieldDates.turnOff((sql, args) => runTx(client, sql, args), orgId, on.map(j => j.id));
      return on.map(j => j.name);
    },
    async valuesSaved(orgId, donorId) { await fieldDates.runFieldDates(orgId, await today(orgId), { donorId }); },
    // The import says who starts today, and they start behind its answer: a big
    // file is written after its request has gone, so no save would set it off.
    async imported(orgId, donorIds) {
      const t = await today(orgId);
      const said = await fieldDates.importNotice(orgId, donorIds, t);
      if (said.length) fieldDates.runFieldDates(orgId, t).catch(e => console.error("[journey] after an import:", e.message));
      return said;
    },
    importSays: async (orgId, donorIds) => fieldDates.importNotice(orgId, donorIds, await today(orgId)),
    importStarts: (orgId, donorIds) => require("../journeyTurn").journeyTurn(orgId, async () => {
      const t = await today(orgId);
      await fieldDates.runFieldDates(orgId, t);
      await firstSteps(orgId, t, { only: donorIds });   // somebody whose journey was started, and whose server stopped before the first step
    }),
  });
}

module.exports = { mount };
