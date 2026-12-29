// server/auth/routedPath.js · FIX-172. THE PATH A REQUEST IS ROUTED BY, READ ONE WAY.
//
// Every rule that decides by address asks routedPath(req): Express's own reading, whole, whichever router it is asked in.
// No rule reads req.originalUrl itself (tests/access1-roles.test.js holds that). "" when there is no path, which no list allows.
"use strict";

function routedPath(req) {
  const p = (req && req.path) || "";
  return p ? ((req.baseUrl || "") + p).replace(/(.)\/$/, "$1") : "";
}

// The front door, above every route: an address no browser would write is refused before anything reads it.
function plainAddress(req, res, next) {
  const url = String(req.url || "");
  if (url.includes("#") || url.split("?")[0].includes("\\")) return res.status(400).json({ error: "bad_address", message: "That address isn't written correctly." });
  next();
}

module.exports = { routedPath, plainAddress };
