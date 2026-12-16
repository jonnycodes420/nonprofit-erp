// server/connections/firstRead.js · SQUARE-1. WHAT A GIVING SOURCE STILL HAS TO READ FOR THE FIRST TIME.
//
// A source's first read brings in its history, so a person sees what it holds and presses Import before
// anything is written. These are the only functions that say whether that is still to do:
//
//   configured   the source can read at all (a Square with no location chosen cannot: its adapter says so)
//   needed       some of its history has never been read: all of it (no `backfilled_at`), or the Square
//                locations added since
//   approved     somebody pressed Import for exactly that, so a run that stopped half way may carry on
//
// Kept in the source's `config`, beside the choice they are about, and never taken from a request body
// (normalizeSourceConfig drops them):
//   historyReadFor   the Square locations whose history has been read
//   importApproved   { locations, by, at }, from Import until the read finishes
// Pure: no database and no clock.
"use strict";
const adapters = require("../../sources");

function configOf(source) {
  const v = source && source.config;
  if (!v) return {};
  if (typeof v === "string") { try { return JSON.parse(v) || {}; } catch { return {}; } }
  return typeof v === "object" ? v : {};
}
const idsOf = v => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);

// The locations already read. A source read before SQUARE-1 has no list: the ones it was reading count.
const readBefore = (source, cfg) => (!source.backfilled_at ? []
  : Array.isArray(cfg.historyReadFor) ? idsOf(cfg.historyReadFor) : idsOf(cfg.locationIds));

function firstReadOf(source) {
  const cfg = configOf(source);
  const adapter = adapters.getAdapter(source.provider);
  if (adapter && adapter.isConfigured && !adapter.isConfigured(cfg))
    return { configured: false, needed: false, approved: false, pending: null, read: null };
  const chosen = idsOf(cfg.locationIds);
  const byLocation = source.provider === "square" && chosen.length > 0;
  const had = byLocation ? readBefore(source, cfg) : null;
  const read = byLocation ? chosen.filter(id => had.includes(id)) : null;
  const pending = byLocation ? chosen.filter(id => !had.includes(id)) : null;
  const needed = byLocation ? pending.length > 0 : !source.backfilled_at;
  const ok = cfg.importApproved || null;
  const approved = needed && !!ok && (pending ? pending.every(id => idsOf(ok.locations).includes(id)) : !ok.locations);
  return { configured: true, needed, approved, pending, read };
}

// The config to save when a person changes the locations. One taken off and put back is read again: what
// was paid there in between was never read.
function withHistory(source, patch) {
  if (source.provider !== "square" || !Array.isArray(patch.locationIds)) return patch;
  const had = readBefore(source, configOf(source));
  return { ...patch, historyReadFor: had.filter(id => patch.locationIds.includes(id)) };
}

// What a finished first read leaves behind.
const afterRead = (source, state) => (state.pending ? { historyReadFor: [...state.read, ...state.pending] } : {});

module.exports = { firstReadOf, withHistory, afterRead, configOf };
