// server/imports/depositKnown.js · SAFE-4 item 4. THE DEPOSIT SHEET KNOWS WHAT THE ORG ALREADY HOLDS.
//
// Fleet (4 to 5 Dec): "Enter a deposit line matching an existing posted gift exactly (donor, amount,
// date) ... Both parsed as brand-new gifts with no duplicate warning; in Wave 22 the flow even offered
// to create the existing donor as a new person." Two causes, two answers, both the importer's:
//
//   knownAs  WHO. shared/depositSheet.js matched a name by its own key alone, so "Wrenfield Boatworks"
//            against "Wrenfield Boatworks, Inc." on file was a new person. For any name that rule would
//            make new (and that she did not mark new herself), the importer's chain runs: DM.matchDonor
//            and ME.judge, then PM.findPersonId (routes/sheetImport.js matchPeople), and the legal-suffix
//            rule (server/atlas/orgNames.js: "Inc", "LLC", "Foundation", a leading "The"). One person found
//            places the line on them; more than one is a question with the candidates; never "new".
//   onFile   WHAT. The org's gifts dated the deposit date. The plan (buildDepositPlan) applies the
//            importer's duplicate rule (server/imports/knownGifts.js): the same person, cents and date is
//            already here, each gift on file answering for one line.
//
// Reads only. The plan and the commit both call it, so the screen and the write are one plan.
"use strict";

const DM = require("../donors/donorMatch");
const ME = require("./matchEvidence");
const PM = require("../shared/personMatch");
const ON = require("../atlas/orgNames");

const toCents = v => Math.round(Number(v || 0) * 100);

async function depositKnown({ query }, orgId, { rows = [], donors = [], depositDate = null, resolutions = {}, plainMatch }) {
  const knownAs = {};
  const open = rows.filter(r => {
    const res = resolutions[String(r.line)] || {};
    if (res.donorId || res.newDonor === true || res.notAGift === true || !String(r.name || "").trim()) return false;
    const m = plainMatch(r.name, donors);
    return m.nameable && !m.donorId && !m.ambiguous;
  });
  if (open.length) {
    const snap = await DM.orgSnapshot(orgId);
    const sq = DM.snapshotQuery(snap);
    const byId = new Map(donors.map(d => [d.id, d]));
    for (const r of open) {
      const nm = String(r.name).trim();
      const ids = new Map();   // id -> why
      const m = await DM.matchDonor(orgId, { name: nm }, sq);
      const v = ME.judge(m, { email: null }, nm, snap);
      if (v && v.status === "matched" && v.id) ids.set(v.id, v.by || "name");
      if (v && v.status === "ambiguous") for (const c of v.candidates || []) ids.set(c.id, "name");
      if (!v) { const exact = await PM.findPersonId(orgId, { name: nm }, sq); if (exact) ids.set(exact, "the same name"); }
      for (const d of ON.matches(nm, donors)) if (!ids.has(d.id)) ids.set(d.id, "the same name, without Inc, LLC or The");
      const hits = [...ids.keys()].filter(id => byId.has(id));
      if (hits.length === 1) knownAs[String(r.line)] = { donorId: hits[0], donorName: byId.get(hits[0]).name, via: ids.get(hits[0]) };
      else if (hits.length > 1) knownAs[String(r.line)] = { donorId: null, donorName: null, ambiguous: true,
        candidates: hits.slice(0, 5).map(id => ({ id, name: byId.get(id).name })) };
    }
  }
  const onFile = depositDate && /^\d{4}-\d{2}-\d{2}$/.test(String(depositDate))
    ? (await query(`SELECT id, donor_id, amount::text AS amount, date::text AS date FROM gifts
                     WHERE org_id=? AND LEFT(date::text, 10)=? AND amount > 0 AND refund_of IS NULL ORDER BY created_at ASC NULLS LAST, id`,
                   [orgId, depositDate])).map(g => ({ giftId: g.id, donorId: g.donor_id, cents: toCents(g.amount), date: String(g.date).slice(0, 10) }))
    : [];
  return { knownAs, onFile };
}

module.exports = { depositKnown };
