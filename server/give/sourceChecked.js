// server/give/sourceChecked.js · what a good check leaves on its connection. Moved from server/boot/helpers-2.js.
"use strict";

// A check that went through, whatever it was allowed to read.
// `wholeAt` (FIX-273): while a read that stopped at its page limit carries on, when the last whole one was.
async function markSourceChecked(run, orgId, sourceId, { cursor = null, runId = null, backfilled = false, config = {}, keepDay = false, lookedBack = false, lookBackSince = null }) {
  await run(
    `UPDATE giving_sources
        SET last_synced_at=CASE WHEN ?::boolean THEN last_synced_at ELSE NOW() END, last_tried_at=NOW(), sync_cursor=?, last_error=NULL, last_error_at=NULL,
            last_error_status=NULL, last_error_provider_code=NULL,
            status='active', last_run_id=COALESCE(?, last_run_id),
            backfilled_at=CASE WHEN ?::boolean THEN COALESCE(backfilled_at, NOW()) ELSE backfilled_at END,
            lookback_at=CASE WHEN ?::boolean THEN COALESCE(lookback_at, NOW()) ELSE lookback_at END, lookback_since=?,
            config=((CASE WHEN ?::boolean THEN (COALESCE(config, '{}'::jsonb) || ?::jsonb) - 'importApproved' ELSE COALESCE(config, '{}'::jsonb) END) - ?::text)
                   || CASE WHEN ?::boolean AND NOT jsonb_exists(COALESCE(config, '{}'::jsonb), 'wholeAt') THEN jsonb_build_object('wholeAt', last_synced_at) ELSE '{}'::jsonb END, updated_at=NOW()
      WHERE id=? AND org_id=?`, [keepDay, cursor, runId, backfilled, lookedBack, lookBackSince, backfilled, JSON.stringify(config), cursor ? "" : "wholeAt", !!cursor, sourceId, orgId]);
}

module.exports = { markSourceChecked };
