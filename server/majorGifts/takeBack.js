// server/majorGifts/takeBack.js · FIX-240. THE JOURNEYS ONE ACTION STARTED (server/core/takeBack.js).
//
// A plan says what started it (trigger_event, server/shared/journeyStart.js journeyEventKey): `group:<id>:<day>`, `event:<id>`,
// `stage:<to>:<day>`. With the person and the moments, that is the action's own journeys and nobody else's.
"use strict";
const { query } = require("../db/query");
const PLAN = "id, donor_id, template_id, template_name, status, trigger_event, end_reason, created_at";

// keys: [{ key, or starts, from, to (null: whenever) }]
async function startedPlans(orgId, donorIds, keys) {
  if (!donorIds.length || !keys.length) return [];
  return query(`SELECT DISTINCT ${PLAN.split(", ").map(c => `p.${c}`).join(", ")} FROM cultivation_plans p
      JOIN jsonb_to_recordset(?::jsonb) AS k(key text, starts text, "from" timestamptz, "to" timestamptz)
        ON (p.trigger_event = k.key OR (k.starts IS NOT NULL AND starts_with(p.trigger_event, k.starts)))
       AND p.created_at >= k."from" AND (k."to" IS NULL OR p.created_at <= k."to")
     WHERE p.org_id=? AND p.donor_id = ANY(?::text[]) AND p.batch_id IS NULL`, [JSON.stringify(keys), orgId, donorIds]);
}
// `replaced`: another journey took its place, so it isn't running, and it would run again if that one were undone.
const plansById = (orgId, ids) => (ids.length ? query(`SELECT p.*, (p.status='abandoned' AND EXISTS (SELECT 1 FROM cultivation_plans x WHERE x.org_id=p.org_id AND x.replaced_plan_id=p.id)) AS replaced
    FROM cultivation_plans p WHERE p.org_id=? AND p.id = ANY(?::text[])`, [orgId, ids]) : []);
const inJourney = async (orgId, donorId, templateId) => (await query("SELECT 1 FROM cultivation_plans WHERE org_id=? AND donor_id=? AND template_id=? AND status='active' LIMIT 1", [orgId, donorId, templateId])).length > 0;
// Whatever replaced this one replaced the one before it instead, on the taker's own connection.
const replacedInstead = (run, orgId, planId, before) => run("UPDATE cultivation_plans SET replaced_plan_id=? WHERE org_id=? AND replaced_plan_id=?", [before || null, orgId, planId]);

require("../core/takeBack").wire({ parts: { startedPlans, plansById, replacedInstead, inJourney } });
