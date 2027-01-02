// BUILD-38 Part 1 — short-TTL LRU cache for per-request session revocation.
//
// requireAuth (auth.js) reads each user's { sessions_valid_after, role, org_id }
// through this cache, so the revocation check is NOT a DB read on every request.
// Worst-case revocation lag is the TTL (default 30s) instead of the JWT's 7-day
// lifetime — the hole BUILD-37 left open (a deleted/removed user's token kept
// reading org data for a week). FIX-305: what changes a user's row says so through
// signInsEnded.forget(), and every web server drops its entry at once.
//
// No DB dependency here on purpose — this module is unit-testable in isolation
// with a spy loader (tests/session-cache.test.js).
class SessionCache {
  // `keepMs(ttl)`: how long an answer may be kept right now; `round()`: goes up with every clearing (signInsEnded.js).
  constructor({ ttlMs, max, keepMs, round } = {}) {
    // Honor an explicit 0 (disables caching → every read is fresh). The scripted
    // suites boot with SESSION_CACHE_TTL_MS=0 because they reuse fixed user ids
    // and delete/recreate rapidly; in prod, ids are uuids and deletes permanent,
    // so the default 30s cache is safe.
    const envTtl = Number(process.env.SESSION_CACHE_TTL_MS);
    this.ttlMs = ttlMs ?? (Number.isFinite(envTtl) ? envTtl : 30000);
    this.max = max ?? 10000;
    this.keepMs = keepMs || (ttl => ttl);
    this.round = round || (() => this.cleared);
    this.cleared = 0;
    this.map = new Map(); // userId -> { value, at } ; Map keeps insertion order → LRU
  }

  // Returns the loaded value (may be null = no such user). `loader(userId)` is
  // awaited only on a miss/expiry; repeated calls within the TTL hit the cache
  // and never touch `loader`.
  async get(userId, loader) {
    const now = Date.now();
    const hit = this.map.get(userId);
    if (hit && hit.at + this.keepMs(this.ttlMs) > now) {
      this.map.delete(userId); // refresh recency (move to MRU end)
      this.map.set(userId, hit);
      return hit.value;
    }
    if (hit) this.map.delete(userId); // expired
    const round = this.round();
    const value = await loader(userId);
    if (round !== this.round()) return value;   // somebody was forgotten while this was read: answered, not kept
    this.map.set(userId, { value, at: now });
    if (this.map.size > this.max) {
      const oldest = this.map.keys().next().value; // LRU: first key is least-recently-used
      this.map.delete(oldest);
    }
    return value;
  }

  evict(userId) { this.cleared++; this.map.delete(userId); }
  clear() { this.cleared++; this.map.clear(); }
  get size() { return this.map.size; }
}

const ENDED = require("./signInsEnded");
const sessionCache = new SessionCache({ keepMs: ENDED.keepMs, round: ENDED.round });
ENDED.onForget(({ userId, all }) => { if (all) sessionCache.clear(); else if (userId) sessionCache.evict(userId); });
module.exports = { SessionCache, sessionCache };
