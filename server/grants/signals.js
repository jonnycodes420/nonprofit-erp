// server/grants/signals.js · SIGNALS-1. A FUNDER SAID YES.
"use strict";
const { storedCents } = require("../money/cents");
const { register, window } = require("../core/signalSources");
const orgTime = require("../../shared/numbers/orgTime");

register("grant.awarded", async ({ q, orgId, ...w }) => {
  const day = `${orgTime.orgDateOfSql("g.awarded_at", orgTime.orgTzSql("g.org_id"))}::text`, end = window(w, { person: "g.funder_donor_id", row: "g.id", day });
  const rows = await q(`SELECT g.id, g.funder_donor_id, g.awarded_at, ${day} AS date, g.amount_awarded, g.award_pledge_id, COALESCE(NULLIF(g.program, ''), g.funder) AS name
      FROM grants g WHERE g.org_id = ? AND g.funder_donor_id IS NOT NULL AND g.awarded_at IS NOT NULL ${end.sql}`, [orgId, ...end.args]);
  return rows.map(g => ({ personId: g.funder_donor_id, sourceId: g.id, date: g.date, at: g.awarded_at,
    facts: { cents: storedCents(g.amount_awarded), date: g.date, pledgeId: g.award_pledge_id || null }, label: g.name, ref: { kind: "grant", id: g.id } }));
}, { has: ["programs.grants"] });

// FIX-96: what a donor's page asks first: has this person any row here at all (server/core/personHas.js). The organization and
// the person, nothing narrower, so a row is never missed.
const HAS = require("../core/personHas");
HAS.register("programs.grants", "grants", ["funder_donor_id"]);
HAS.register("programs.journeys", "cultivation_plans", ["donor_id"]);
HAS.register("programs.proposals", "opportunities", ["donor_id"]);
HAS.register("programs.moves", "moves", ["donor_id"]);
HAS.register("programs.screenings", "screening_results", ["donor_id"]);
