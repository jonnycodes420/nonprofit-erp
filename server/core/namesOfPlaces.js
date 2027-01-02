// server/core/namesOfPlaces.js · IMPORT-15. EVERY NAME A FUND OR A CAMPAIGN HAS HAD HERE, so a file that still says the old one is
// understood: its name now, its aliases, what was merged into it (keptFund.js) and what it was called before a rename (the log). Reading only.
"use strict";
const { CAMPAIGN } = require("../shared/followMerges");
const key = v => String(v || "").trim().replace(/\s+/g, " ").toLowerCase(), list = v => { if (typeof v === "string") { try { v = JSON.parse(v); } catch { v = []; } } return Array.isArray(v) ? v : []; };

// -> { key, same(id, id): one fund or campaign once merges are followed, is(id, name): has it ever had that name }
async function namesOfPlaces(query, orgId, { funds, campaigns }) {
  const f = [...new Set(funds.filter(Boolean))], c = [...new Set(campaigns.filter(Boolean))];
  const away = f.length || c.length ? await require("./keptFund").awayMap(query, orgId) : new Map(), now = id => away.get(id) || id || null, names = new Map();
  const say = (id, n) => { const k = now(id), x = key(n); if (!x) return; names.has(k) ? names.get(k).add(x) : names.set(k, new Set([x])); };
  const all = ids => { const kept = new Set(ids.map(now)); return [...new Set([...ids, ...kept, ...[...away.keys()].filter(id => kept.has(away.get(id)))])]; };
  const F = all(f), C = all(c);
  if (F.length) for (const r of await query("SELECT id, name, aliases FROM fin_funds WHERE org_id=? AND id = ANY(?::text[])", [orgId, F])) { say(r.id, r.name); for (const a of list(r.aliases)) say(r.id, a); }
  if (C.length) for (const r of await query(`SELECT id, name FROM ${CAMPAIGN.things} WHERE org_id=? AND id = ANY(?::text[])`, [orgId, C])) say(r.id, r.name);
  if (F.length || C.length) for (const r of await query("SELECT DISTINCT entity_id AS id, before_fields::jsonb->>'name' AS name FROM fin_audit_log WHERE org_id=? AND entity_id = ANY(?::text[]) AND before_fields::jsonb->>'name' IS NOT NULL", [orgId, [...F, ...C]])) say(r.id, r.name);
  return { key, same: (a, b) => !!a && !!b && now(a) === now(b), is: (id, name) => !!id && (names.get(now(id)) || new Set()).has(key(name)) };
}
module.exports = { namesOfPlaces };
