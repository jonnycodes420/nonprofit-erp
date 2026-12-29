// server/connections/sourcePreview.js
// SQUARE-1 · SEE IT BEFORE IT COMES IN. What Import would do with the history this source still has to
// read: the same adapter, the same pages and the same planSourceRows as the read itself, and no write.
"use strict";
const { firstReadOf } = require("./firstRead");
const { setupStep } = require("./setup");
const REFUNDS = require("./sourceRefunds");   // CONNECT-5

const WAITING = require("./waiting");   // FIX-113
const { addDays } = require("../../shared/numbers/orgTime.js");

const PREVIEW_KEPT = 200;
const ASK_KEPT = 5000;   // every one that looks like a gift here is listed, with its key: "Match them all" answers these and no others
async function previewSource(orgId, sourceId, { today = null, adapter = null } = {}, deps) {
  const { loadGivingSource, openSourceReader, planSourceRows, newPlanMemo, givingSourcesMod, sourceConfig, classifySourceError, sourceErrorSentence } = deps;
  const { normalizeRow, externalKey } = await givingSourcesMod();
  const source = await loadGivingSource(orgId, sourceId);
  if (!source || source.status === "disconnected") return { ok: false, error: "source_not_found" };
  const state = firstReadOf(source);
  if (!state.configured) return { ok: false, error: "not_set_up", message: (setupStep(source) || {}).sentence };
  // FIX-113: a source read long ago may hold payments a look back found. The same preview, of those and nothing else.
  const waits = state.needed ? null : (await WAITING.rowsOf(deps.query, orgId, [source])).filter(r => r.state === "found");
  if (!state.needed && !waits.length) return { ok: true, needed: false };
  const only = waits && new Set(waits.map(r => r.externalId));
  // FIX-204: a day early, as the read itself asks (waiting.js): the organization's day can start before the company's.
  const from = waits && addDays(waits.reduce((a, r) => (!a || r.since < a ? r.since : a), null), -1);
  const day = today || await deps.today();
  const tally = () => ({ count: 0, cents: 0, rows: [] });
  const p = { ok: true, needed: true, ...(only ? { found: true } : {}), sourceName: source.display_name, locationIds: state.pending, since: null,
              held: tally(), ask: tally(), fresh: tally(), onFile: tally(), nobody: tally(), unreadable: tally(), askByHand: 0, refunds: { count: 0, cents: 0 } };
  const PUT = { ask: "ask", fresh: "fresh", on_file: "onFile", file_match: "onFile", asked: "ask", rides: "onFile", nobody: "nobody", unreadable: "unreadable" };
  const add = (t, row, sentence, plan = null) => {
    t.count++; t.cents += row.amountCents;
    if (t.rows.length < (plan ? ASK_KEPT : PREVIEW_KEPT)) t.rows.push({ ...(plan ? { key: plan.key, giftId: plan.gift ? plan.gift.id : null, donorId: plan.gift ? plan.gift.donor_id : null } : {}), who: row.donorName || row.donorEmail || null, on: row.occurredAt, cents: row.amountCents, sentence: sentence || null });
  };
  try {
    const { use, credentials, http } = await openSourceReader(orgId, source, { adapter });
    const config = { ...sourceConfig(source), ...(state.pending && !only ? { locationIds: state.pending } : {}) };
    const memo = newPlanMemo();
    let cursor = null, done = false;
    const heard = new Map(), bringing = new Map();
    for (let page = 0; !done && page < deps.maxPages; page++) {
      const out = await use.fetchRows({ credentials, since: from, until: day, cursor, http, today: day, backfill: !only, config });
      if (only && out) { out.rows = (out.rows || []).filter(r => only.has(String(r.externalId))); out.refunds = (out.refunds || []).filter(r => only.has(String(r.paymentId))); }
      const good = (out?.rows || []).map(raw => normalizeRow(raw, { provider: source.provider })).filter(n => n.ok).map(n => n.row);
      REFUNDS.collectRefunds(heard, out, good);
      for (const plan of await planSourceRows(orgId, source, good, { externalKey, day, memo })) {
        const bucket = PUT[plan.action];
        if (!bucket) continue;                       // failed, or given back: no money to bring in
        add(p[bucket], plan.row, plan.sentence, bucket === "ask" ? plan : null);
        add(p.held, plan.row);
        if (plan.action === "fresh") bringing.set(plan.row.externalId, plan.row.amountCents);
        if (plan.byHand) p.askByHand++;
        if (!p.since || plan.row.occurredAt < p.since) p.since = plan.row.occurredAt;
      }
      cursor = out?.cursor ?? null;
      done = out?.done !== false || !cursor;
    }
    // What was given back, and would be recorded on the gifts above. A provider that won't list its refunds is said by the read.
    await deps.readSourceRefunds({ use, credentials, http, since: from, day, backfill: !only, config, heard }).catch(e => { if (![403, 404].includes(e.status)) throw e; });
    if (only) for (const id of [...heard.keys()]) if (!only.has(id)) heard.delete(id);
    p.refunds = await REFUNDS.previewRefunds(deps.query, orgId, source.provider, heard, externalKey, bringing);
    delete p.held.rows;
    return p;
  } catch (e) {
    console.error(`[giving-source] preview ${source.provider} org=${orgId}:`, classifySourceError(e).kind);
    return { ok: false, error: e.code || "preview_failed", message: sourceErrorSentence(e, source) };
  }
}

module.exports = { previewSource };
