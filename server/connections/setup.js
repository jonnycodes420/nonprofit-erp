// server/connections/setup.js · CONNECT-5 item 1. THE ONE SETUP STEP A GIVING SOURCE IS MISSING, OR NULL.
//
// Each adapter says what it is missing (`notConfigured`, sources/*.js): Square its donation locations, the others the
// permission their key was refused for. Connections, the Giving sources tile, Home and the runner all read it from here,
// so a source that can read nothing says the same sentence everywhere.
//   setupStep(source)     { step, label, sentence } | null, for a screen
//   readsNothing(source)  true when the source's own settings leave it nothing to read, so a check must not count as a
//                         read of its history. A refused key is not this: the next check tries it again.
"use strict";
const adapters = require("../../sources");

function configOf(source) {
  const v = source && source.config;
  if (!v) return {};
  if (typeof v === "string") { try { return JSON.parse(v) || {}; } catch { return {}; } }
  return typeof v === "object" ? v : {};
}

const ask = (source, refusedStatus) => {
  const a = adapters.getAdapter(source.provider);
  return (a && a.notConfigured && a.notConfigured({ config: configOf(source), refusedStatus })) || null;
};
const setupStep = source => (!source || source.status === "disconnected" ? null
  : ask(source, source.status === "error" ? Number(source.last_error_status) || null : null));
const readsNothing = source => !!ask(source, null);

module.exports = { setupStep, readsNothing, configOf };
