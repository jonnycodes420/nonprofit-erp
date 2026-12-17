// server/core/importSignals.js · SIGNALS-1. A FILE LANDED ON SOMEBODY'S RECORD.
//
// landed(orgId, importId, who): import.landed for each person a run made or gave a gift to, with how many gifts and how
// much. Called with the write that says the run is saved (inside signals.together), and once more when its recent gifts
// are through, which brings the same signals up to date. Undo of the import deletes them (signals.dropImport).
"use strict";
const { query } = require("../db/query");
const SIG = require("./signals");
const { landedByPerson } = require("../../shared/numbers/importLanded");

async function landed(orgId, importId, who) {
  if (!importId) return [];
  const rows = await landedByPerson(query, orgId, importId);
  return SIG.signalMany(orgId, rows.map(r => ({ personId: r.personId, kind: "import.landed", facts: { gifts: r.gifts, cents: r.cents }, sourceId: importId,
    key: `${importId}:${r.personId}`, importId })), who, { renew: true });
}
module.exports = { landed };
