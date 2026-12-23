// tests/lib/numbers13Recurring.js · NUMBERS-13 item 2. ONE ANSWER TO "HOW MANY RECURRING PLANS, AND HOW MUCH A MONTH".
//
// The key is worked out here by hand in SQL, never through shared/numbers/: a card plan runs while it is active,
// recovered, past_due or recovering; an offline plan runs while it is active and not past its end date; the person is
// on file (not deleted, not sample, not erased). A month is a yearly card plan / 12, an offline plan weekly x 52 / 12,
// quarterly / 3, annually / 12, rounded to the cent per plan. Every surface is held to it:
//   the Recurring page (/recurring/movement), the Monthly givers report (std:monthly-givers), the dashboard tile
//   (/your-dashboard/preview/recurring), the Recurring dashboard (/dashboards/recurring) and its figure's rows,
//   and the Groups "Monthly givers" starter, which must hold every person with a running monthly plan.
// The fleet's walk org read 1 and $20 / 0 / 0 and $0 / $0 / 2 people, neither of them the sustainer.
"use strict";

async function recurringChecks({ orgId, get, q, agree, diffs, today }) {
  const day = String(today || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  const LIVE = "d.deleted_at IS NULL AND d.is_sample IS NOT TRUE AND d.erased_at IS NULL";
  const [k] = await q(`
    WITH p AS (
      SELECT rs.donor_id, ROUND(CASE WHEN rs.interval = 'year' THEN rs.amount / 12.0 ELSE rs.amount END * 100) AS c,
             (rs.interval <> 'year') AS monthly
        FROM recurring_subscriptions rs JOIN donors d ON d.id = rs.donor_id AND d.org_id = rs.org_id
       WHERE rs.org_id = $1 AND rs.status IN ('active','recovered','past_due','recovering') AND ${LIVE}
      UNION ALL
      SELECT pl.donor_id, ROUND(ROUND(pl.amount * CASE pl.frequency WHEN 'weekly' THEN 52.0 / 12 WHEN 'monthly' THEN 1
                                    WHEN 'quarterly' THEN 1.0 / 3 WHEN 'annually' THEN 1.0 / 12 ELSE 0 END, 2) * 100),
             (pl.frequency = 'monthly')
        FROM offline_recurring_plans pl JOIN donors d ON d.id = pl.donor_id AND d.org_id = pl.org_id
       WHERE pl.org_id = $1 AND pl.status = 'active' AND (pl.end_date IS NULL OR pl.end_date >= $2) AND ${LIVE})
    SELECT COUNT(*)::int AS plans, COALESCE(SUM(c), 0)::bigint AS cents,
           COALESCE(array_agg(DISTINCT donor_id) FILTER (WHERE monthly), '{}') AS monthly_people FROM p`, [orgId, day]);
  const plans = k.plans, cents = Number(k.cents);
  const c$ = v => (v == null ? undefined : Math.round(Number(v) * 100));

  const mv = await get("/recurring/movement").catch(() => null);
  const rep = await get(`/saved-reports/${encodeURIComponent("std:monthly-givers")}/run`).catch(() => null);
  const tile = await get("/your-dashboard/preview/recurring").catch(() => null);
  const tileFigs = (tile && (tile.figures || (tile.tile && tile.tile.figures))) || null;
  const dash = await get("/dashboards/recurring").catch(() => null);
  const dashParts = ((dash && dash.answer && dash.answer.parts) || []).filter(x => x.figure);
  const dashMrr = ((dash && dash.metrics) || []).find(m => m.key === "mrr");
  const dashSrc = dashParts[0] && dashParts[0].figure.source;
  const dashRows = dashSrc ? await get(`/figures/${dashSrc.key}/rows?${new URLSearchParams({ ...(dashSrc.params || {}), page: 1, pageSize: 1 })}`).catch(() => null) : null;

  agree("numbers13 recurring: how many plans are running", [
    ["by hand", plans],
    ["the Recurring page", mv ? mv.healthyCount + mv.atRiskCount + mv.offlineCount : undefined],
    ["the Monthly givers report's rows", rep && rep.totals ? rep.totals.count : undefined],
    ["the dashboard tile", tileFigs ? (tileFigs.find(f => f.kind === "count") || {}).value : undefined],
    ["the Recurring dashboard", dashParts[0] ? dashParts[0].figure.value : (dash ? 0 : undefined)],
    ["the rows the Recurring dashboard's count opens", dashRows ? dashRows.totalRows : (dash && !dashParts.length ? 0 : undefined)],
  ]);
  // FIX-88 item 4 (fleet: "72 running and 0 past due" beside "70 giving, 2 cards failing"): Reports' list is the headline's parts.
  const by = ((dash && dash.metrics) || []).find(m => m.key === "byStatus"), part = l => ((by && by.breakdown) || (by && by.items) || (by && by.value) || []).filter(b => b.label === l).reduce((n, b) => n + Number(b.value), 0);
  if (mv && by) for (const [label, n] of [["Charging", mv.healthyCount], ["Past due", mv.atRiskCount], ["Offline, recorded by staff", mv.offlineCount]])
    agree(`numbers13 recurring: ${label.toLowerCase()}`, [["the Recurring page", n], ["Reports, by where they stand", part(label)]]);
  agree("numbers13 recurring: how much a month, in cents", [
    ["by hand", cents],
    ["the Recurring page", mv ? c$(mv.mrr) : undefined],
    ["the Monthly givers report's total", rep && rep.totals ? ((rep.totals.sums || [])[0] || {}).cents : undefined],
    ["the dashboard tile", tileFigs ? c$((tileFigs.find(f => f.kind === "money") || {}).value || 0) : undefined],
    ["the Recurring dashboard", dashMrr ? c$(dashMrr.value || 0) : undefined],
  ]);
  if (tile && /Every monthly plan/.test(JSON.stringify(tile))) diffs.push("numbers13 recurring: the tile still says \"Every monthly plan\"");

  // Groups: every person with a running monthly plan is a Monthly giver (the group may add people by gift rhythm).
  // The starter's preview lists its people (up to 12): on an org that size every one is checked by id.
  const want = k.monthly_people || [];
  const st = want.length ? await get("/groups/starters/monthly").catch(() => null) : null;
  if (st) {
    const ids = (st.people || []).map(p => p.id);
    const missing = st.count <= 12 ? want.filter(id => !ids.includes(id)) : [];
    if (missing.length) diffs.push(`numbers13 recurring: ${missing.length} ${missing.length === 1 ? "person" : "people"} with a running monthly plan not in Groups' Monthly givers (${missing.slice(0, 3).join(", ")})`);
    if (st.count < want.length) diffs.push(`numbers13 recurring: Groups' Monthly givers counts ${st.count}, fewer than the ${want.length} people with a running monthly plan`);
  }
}

module.exports = { recurringChecks };
