-- FIX-279 · READ ONLY. Emails that may carry a wrong amount. Counts by organization, no names, no addresses, no words.
-- Run it before the Ship, and once after. "sent wrong" = a sent email whose saved words had the gift's own amount
-- replaced by the lifetime total. Its own number is what was replaced, so nobody can read the right one from here.
BEGIN TRANSACTION READ ONLY;
WITH d AS (
  SELECT org_id, 'drafts to review' AS kind, status, COALESCE(milestone_key, '') AS k, COALESCE(source, '') AS src, COALESCE(subject, '') || E'\n' || body AS w
    FROM milestone_drafts WHERE status IN ('pending_review', 'sent')
  UNION ALL
  SELECT org_id, 'assistant drafts', CASE status WHEN 'approved' THEN 'approved, sent by hand' ELSE status END, '', 'assistant', COALESCE(subject, '') || E'\n' || body
    FROM agent_drafts WHERE status IN ('pending', 'approved')
), s AS (
  SELECT d.*,
    -- certain: "gift of {{total_giving}}", or two totals in one sentence
    (w ~* 'gifts? of \{\{(total_giving|giving_this_year)\}\}'
      OR w ~ '\{\{(total_giving|giving_this_year)\}\}([^.!?\n]|[.!?][^ \t\n])*\{\{(total_giving|giving_this_year)\}\}') AS swapped,
    -- a year-end email whose year's total became the lifetime
    (k LIKE 'template:year\_end:%' AND w ~ '\{\{total_giving\}\}') AS year_end,
    -- waiting, saved right, shown wrong: a template's own figures with a word that claims a total
    (status = 'pending_review' AND src IN ('template', 'journey') AND w ~ '\$[0-9]'
      AND w ~* '(now given|have given|in total|in all|altogether|so far|to date|lifetime|cumulative|total)') AS shown_only
  FROM d)
SELECT org_id, kind, status,
       COUNT(*) FILTER (WHERE swapped OR year_end)  AS amount_replaced,
       COUNT(*) FILTER (WHERE year_end)             AS of_which_year_end,
       COUNT(*) FILTER (WHERE shown_only AND NOT swapped AND NOT year_end) AS maybe_shown_wrong_only
  FROM s GROUP BY 1, 2, 3
HAVING COUNT(*) FILTER (WHERE swapped OR year_end OR shown_only) > 0
 ORDER BY 1, 2, 3;
ROLLBACK;
