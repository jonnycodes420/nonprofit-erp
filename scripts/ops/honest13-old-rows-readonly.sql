-- scripts/ops/honest13-old-rows-readonly.sql · READ-ONLY (SELECT only). HONEST-13.
--
-- Counts, per org and with no names, the rows stored before HONEST-13 that still carry the old state. The fix needs
-- no row to change: a canceled membership shows its cancel day as soon as the code is live. These are the two that
-- stay until a person acts, and staging had none of either on 2026-12-15.
--   1. renewal_steps  memberships canceled, or set to end at their term, whose renewal step is still open
--   2. empty_journeys running journeys with a blank or untouched "New step" (they keep running; saving one is refused
--                     until the step is filled in or removed)
SELECT 'renewal_steps' AS what, m.org_id, COUNT(*)::int AS n
  FROM memberships m JOIN threads t ON t.id = m.renewal_thread_id AND t.org_id = m.org_id AND t.closed_at IS NULL
 WHERE m.status = 'cancelled' OR m.ends_at_term IS TRUE GROUP BY m.org_id
UNION ALL
SELECT 'empty_journeys', c.org_id, COUNT(*)::int
  FROM cultivation_templates c
 WHERE c.journey_enabled IS TRUE AND c.archived_at IS NULL
   AND EXISTS (SELECT 1 FROM jsonb_array_elements(c.steps::jsonb) s
                WHERE BTRIM(COALESCE(s->>'label','')) = ''
                   OR (BTRIM(s->>'label') = 'New step' AND BTRIM(COALESCE(s->>'note','')) = '' AND COALESCE(s->>'draft','') = ''))
 GROUP BY c.org_id
 ORDER BY 1, 2;
