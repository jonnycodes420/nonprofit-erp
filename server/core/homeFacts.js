// server/core/homeFacts.js · FIX-71. SMALL FACTS HOME'S CARDS CARRY FOR ANOTHER PRODUCT.
//
// Home re-reads GET /home/cards after every write (server/reports/homeCards.js). A fact another product owns, such as
// how many answers this person pinned, rides on that read instead of making one of its own. The owner registers it here
// from its own file, so the cards never name that product's table.
//
//   read(query, orgId, userId) -> a JSON value, under `name` in the cards' answer; null when it could not be read
"use strict";
const FACTS = [];
const register = f => { FACTS.push(f); };
let loaded = false;
function load() { if (!loaded) { loaded = true; require("../boot/signalReaders"); } }

async function homeFacts(query, orgId, userId) {
  load();
  const got = await Promise.all(FACTS.map(f => f.read(query, orgId, userId).catch(e => { console.error(`[home/cards] ${f.name}:`, e.message); return null; })));
  return Object.fromEntries(FACTS.map((f, i) => [f.name, got[i]]));
}

module.exports = { register, homeFacts };
