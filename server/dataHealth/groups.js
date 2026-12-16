// server/dataHealth/groups.js · HONEST-16 item 2. THREE RECORDS WITH ONE NAME ARE ONE GROUP OF THREE, NOT THREE PAIRS.
//
// findPairs (dataHealth.js) compares two records at a time, so three copies of one person were listed as three pairs and
// four as six. The pairs are still what is judged, dismissed and merged. What a person reads is the group: records of
// one name, every two of which are a pair on the list now. A pair marked "Not a duplicate" is off the list, so those two
// are never put in one group again; a pair of two different names stays a group of two.
//   the Possible duplicates line and its count · GET /data-health/duplicates · the suggestions queue
"use strict";
const DH = require("./dataHealth");
const RANK = { high: 3, medium: 2, low: 1 };

// pairs in findPairs' order, byId: Map id → person. Each group: { key, ids, pairs, confidence, reasons, crossHousehold }.
function groupsOf(pairs, byId) {
  const name = id => DH.normName((byId.get(id) || {}).name), have = new Set(pairs.map(p => DH.pairKey(p.a, p.b)));
  const named = new Map();   // one name → everybody on the list with it
  for (const p of pairs) { const n = name(p.a); if (n && n === name(p.b)) { if (!named.has(n)) named.set(n, new Set()); named.get(n).add(p.a).add(p.b); } }
  const home = new Map();    // id → its group: every two in a group are a pair on the list
  for (const ids of named.values()) {
    const mine = [];
    for (const id of [...ids].sort()) {
      const g = mine.find(x => x.ids.every(y => have.has(DH.pairKey(y, id))));
      if (g) g.ids.push(id); else mine.push({ ids: [id], pairs: [] });
      home.set(id, g || mine[mine.length - 1]);
    }
  }
  const groups = [], seen = new Set();
  for (const p of pairs) {
    const g = home.get(p.a);
    if (g && g === home.get(p.b)) { g.pairs.push(p); if (!seen.has(g)) { seen.add(g); groups.push(g); } }
    else groups.push({ ids: [p.a, p.b], pairs: [p] });
  }
  return groups.map(g => {
    const worst = g.pairs.reduce((c, p) => (RANK[p.confidence] < RANK[c] ? p.confidence : c), g.pairs[0].confidence);
    return { key: g.ids.slice().sort().join("|"), ids: g.ids, pairs: g.pairs, confidence: worst,
      reasons: [...new Set(g.pairs.flatMap(p => p.reasons || []))], crossHousehold: g.pairs.some(p => p.crossHousehold) };
  });
}
const byConfidence = groups => ({ high: groups.filter(g => g.confidence === "high").length, medium: groups.filter(g => g.confidence === "medium").length, low: groups.filter(g => g.confidence === "low").length });

// The one kept: the most gifts, else the one on file longest (the bulk merge's rule), then the rest in that order.
function keepFirst(people) {
  return people.slice().sort((x, y) => Number(y.gift_count || 0) - Number(x.gift_count || 0) || new Date(x.created_at) - new Date(y.created_at) || (x.id < y.id ? -1 : 1));
}

module.exports = { groupsOf, byConfidence, keepFirst };
