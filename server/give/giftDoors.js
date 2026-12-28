// server/give/giftDoors.js · FIX-118. THE NAMES OF GIVING PAGES, FUNDRAISERS AND CONNECTIONS, for a line about a gift.
// Handed to Core (server/core/giftDoors.js), which draws the bell. Reads only this org's.
"use strict";
const { PROVIDERS } = require("../../shared/givingSources");
const named = async (query, sql, orgId, ids) => new Map(ids.length ? (await query(sql, [orgId, ids])).map(r => [r.id, r.name]) : []);

async function doorNames(query, orgId, { pages, peers, sources }) {
  const [p, f, s] = await Promise.all([
    named(query, "SELECT id, title AS name FROM giving_pages WHERE org_id = ? AND id = ANY(?::text[])", orgId, pages),
    named(query, "SELECT id, name FROM peer_fundraisers WHERE org_id = ? AND id = ANY(?::text[])", orgId, peers),
    sources.length ? query("SELECT id, display_name, provider FROM giving_sources WHERE org_id = ? AND id = ANY(?::text[])", [orgId, sources]) : []]);
  return { pages: p, peers: f, sources: new Map(s.map(r => [r.id, r.display_name])), companies: new Map(s.filter(r => PROVIDERS[r.provider]).map(r => [r.id, PROVIDERS[r.provider].label])) };
}

require("../core/giftDoors").onDoorNames(doorNames);
module.exports = { doorNames };
