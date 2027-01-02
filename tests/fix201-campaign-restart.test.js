// tests/fix201-campaign-restart.test.js · FIX-201. A CAMPAIGN SOMEBODY SENT REACHES ITS WHOLE LIST ONCE, EVEN WHEN STEWARD RESTARTS
// guards: INV-26 (docs/INVARIANTS.md)
// PARTWAY, AND ONE THAT STOPS SAYS SO.
// touches INV-1, INV-2, INV-12 and INV-15; changes no sentence in docs/INVARIANTS.md
//
// The checks, and how each goes red, are in lib/fix201Checks.js (§7 to §12). They ran at the end of fix132-one-per-address until
// the two together came near the five minutes a suite may take.
"use strict";
const { during, ...T } = require("./lib/campaignServer")("f201");   // before anything else: it sets the environment

during("fix201-campaign-restart (FIX-201)", () => require("./lib/fix201Checks").server(T));
