// server/outreach/sendStates.js · FIX-258. WHAT A JOURNEY EMAIL'S ROW SAYS ABOUT IT, asked the same way everywhere.
// An email that failed with "unsure:" may have gone. It is never sent again, never turned into a draft and never called off.
"use strict";
const of = a => (a ? `${a}.` : "");
const WAITS = a => `(${of(a)}status = 'scheduled' OR (${of(a)}status = 'failed' AND COALESCE(${of(a)}error, '') NOT LIKE 'unsure:%'))`;   // can still be called off
const UNSURE = a => `(${of(a)}status = 'failed' AND COALESCE(${of(a)}error, '') LIKE 'unsure:%')`;
const WENT = a => `(${of(a)}status IN ('sent','claimed') OR ${UNSURE(a)})`;   // went, is going, or may have gone
module.exports = { WAITS, UNSURE, WENT };
