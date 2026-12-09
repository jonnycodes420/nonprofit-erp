// server/connections/squareLocations.js · CONNECT-4 item 1.
// A connected Square imports NOTHING until somebody chooses which of its
// locations take donations (Square cannot tell a donation from a lesson fee).
// The card's flow reads this, so its status line and its one button name that
// step instead of reading as connected-and-quiet.
"use strict";

function configOf(s) {
  const v = s && s.config;
  if (!v) return {};
  if (typeof v === "string") { try { return JSON.parse(v) || {}; } catch { return {}; } }
  return typeof v === "object" ? v : {};
}

/** True when this source is a connected Square with no location chosen. */
function needsLocations(provider, source) {
  if (provider !== "square" || !source) return false;
  const ids = configOf(source).locationIds;
  return !(Array.isArray(ids) && ids.length);
}

module.exports = { needsLocations };
