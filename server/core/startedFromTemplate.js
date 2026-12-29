// server/core/startedFromTemplate.js · FIX-279. WHICH OF THESE DRAFTS BEGAN AS A TEMPLATE.
//
// A template's figures are filled once and are right as saved; Steward's own words have their total read again
// (server/drafts/render.js). The helper's drafts are its own product's rows, so it answers for them: it registers itself here
// from server/atlas/startedFromTemplate.js. If that can't load this throws, so a figure is never guessed at.
//   startedFromTemplate({ query }, orgId, ids)  → Set of the ids that did
"use strict";
let door = null;
const register = f => { door = f; };
const startedFromTemplate = (...args) => { if (!door) require("../boot/signalReaders"); return door(...args); };
module.exports = { register, startedFromTemplate };
