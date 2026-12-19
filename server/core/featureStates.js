// server/core/featureStates.js · ATLAS-28 item 5. WHAT A FEATURE IS DOING RIGHT NOW, SAID BY THE PRODUCT THAT OWNS IT.
//
// Help answered from the help pages alone, so it described year-end statements as working while they timed out. A product
// registers its feature's live state here (receipts/featureState.js, mail/featureState.js) and Help reads them all: one
// sentence each, from the feature's own rows and switches. One that can't be read says so; it is never left to the page.
//
//   register({ key, name, route, read })   read(x) -> { state, text }, x: { query, org, today, day, at }
//   states({ query, orgId })               -> [{ key, route, state, text }]
"use strict";
const OT = require("../../shared/numbers/orgTime");
const FEATURES = [];
const register = f => { FEATURES.push(f); };
let loaded = false;
function load() { if (!loaded) { loaded = true; require("../boot/signalReaders"); } }

async function states({ query, orgId }) {
  load();
  const [org] = await query("SELECT * FROM orgs WHERE id = ?", [orgId]);
  if (!org) return [];
  const tz = OT.normalizeTimezone(org.timezone), today = OT.orgToday(org);
  const day = d => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: tz });
  const at = d => `${day(d)} at ${new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz })}`;
  return Promise.all(FEATURES.map(f => Promise.resolve().then(() => f.read({ query, org, today, day, at })).then(x => ({ key: f.key, route: f.route || null, ...x }))
    .catch(e => { console.error(`[feature state] ${f.key}:`, String(e && e.message || e).slice(0, 120)); return { key: f.key, route: f.route || null, state: "unread", text: `Steward couldn't check on your ${f.name} just now, so this is how it works, not how it is today.` }; })));
}
module.exports = { register, states };
