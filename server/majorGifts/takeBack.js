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
const plansById = (orgId, ids) => (ids.length ? query(`SELECT * FROM cultivation_plans WHERE org_id=? AND id = ANY(?::text[])`, [orgId, ids]) : []);
const inJourney = async (orgId, donorId, templateId) => (await query("SELECT 1 FROM cultivation_plans WHERE org_id=? AND donor_id=? AND template_id=? AND status='active' LIMIT 1", [orgId, donorId, templateId])).length > 0;

require("../core/takeBack").wire({ parts: { startedPlans, plansById, inJourney } });
