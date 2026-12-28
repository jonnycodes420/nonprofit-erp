// server/give/giftDoors.js · FIX-118. THE NAMES OF GIVING PAGES, FUNDRAISERS AND CONNECTIONS, for a line about a gift.
// Handed to Core (server/core/giftDoors.js), which draws the bell. Reads only this org's.
"use strict";
const named = async (query, sql, orgId, ids) => new Map(ids.length ? (await query(sql, [orgId, ids])).map(r => [r.id, r.name]) : []);

async function doorNames(query, orgId, { pages, peers, sources }) {
  const [p, f, s] = await Promise.all([
    named(query, "SELECT id, title AS name FROM giving_pages WHERE org_id = ? AND id = ANY(?::text[])", orgId, pages),
    named(query, "SELECT id, name FROM peer_fundraisers WHERE org_id = ? AND id = ANY(?::text[])", orgId, peers),
    named(query, "SELECT id, display_name AS name FROM giving_sources WHERE org_id = ? AND id = ANY(?::text[])", orgId, sources)]);
  return { pages: p, peers: f, sources: s };
}

require("../core/giftDoors").onDoorNames(doorNames);
module.exports = { doorNames };
