// server/connections/sourcePreview.js
// SQUARE-1 · SEE IT BEFORE IT COMES IN. What Import would do with the history this source still has to
// read: the same adapter, the same pages and the same planSourceRows as the read itself, and no write.
"use strict";
const { firstReadOf } = require("./firstRead");

const PREVIEW_KEPT = 200;
async function previewSource(orgId, sourceId, { today = null, adapter = null } = {}, deps) {
  const { loadGivingSource, openSourceReader, planSourceRows, newPlanMemo, givingSourcesMod, sourceConfig, classifySourceError, sourceErrorSentence } = deps;
  const { normalizeRow, externalKey } = await givingSourcesMod();
  const source = await loadGivingSource(orgId, sourceId);
  if (!source || source.status === "disconnected") return { ok: false, error: "source_not_found" };
  const state = firstReadOf(source);
  if (!state.configured) return { ok: false, error: "not_set_up", message: "Choose which locations take donations first." };
  if (!state.needed) return { ok: true, needed: false };
  const day = today || await deps.today();
  const tally = () => ({ count: 0, cents: 0, rows: [] });
  const p = { ok: true, needed: true, sourceName: source.display_name, locationIds: state.pending, since: null,
              held: tally(), ask: tally(), fresh: tally(), onFile: tally(), nobody: tally(), unreadable: tally(), askByHand: 0 };
  const PUT = { ask: "ask", fresh: "fresh", on_file: "onFile", file_match: "onFile", asked: "ask", rides: "onFile", nobody: "nobody", unreadable: "unreadable" };
  const add = (t, row, sentence) => {
    t.count++; t.cents += row.amountCents;
    if (t.rows.length < PREVIEW_KEPT) t.rows.push({ who: row.donorName || row.donorEmail || null, on: row.occurredAt, cents: row.amountCents, sentence: sentence || null });
  };
  try {
    const { use, credentials, http } = await openSourceReader(orgId, source, { adapter });
    const config = { ...sourceConfig(source), ...(state.pending ? { locationIds: state.pending } : {}) };
    const memo = newPlanMemo();
    let cursor = null, done = false;
    for (let page = 0; !done && page < deps.maxPages; page++) {
      const out = await use.fetchRows({ credentials, since: null, until: day, cursor, http, today: day, backfill: true, config });
      const good = (out?.rows || []).map(raw => normalizeRow(raw, { provider: source.provider })).filter(n => n.ok).map(n => n.row);
      for (const plan of await planSourceRows(orgId, source, good, { externalKey, day, memo })) {
        const bucket = PUT[plan.action];
        if (!bucket) continue;                       // failed, or given back: no money to bring in
        add(p[bucket], plan.row, plan.sentence);
        add(p.held, plan.row);
        if (plan.byHand) p.askByHand++;
        if (!p.since || plan.row.occurredAt < p.since) p.since = plan.row.occurredAt;
      }
      cursor = out?.cursor ?? null;
      done = out?.done !== false || !cursor;
    }
    delete p.held.rows;
    return p;
  } catch (e) {
    console.error(`[giving-source] preview ${source.provider} org=${orgId}:`, classifySourceError(e).kind);
    return { ok: false, error: e.code || "preview_failed", message: sourceErrorSentence(e, source) };
  }
}

module.exports = { previewSource };
