// server/core/pledgeLines.js · FIX-150. A CHANGED PLEDGE LEAVES A LINE, whoever changed it. The pledge routes and Data
// health's date fix ask here; Money writes the words (server/pledges/pledgeLine.js, which registers itself).
"use strict";
let LINES = null;
const onPledgeLines = l => { LINES = l; };
const pledgeLines = () => { if (!LINES) require("../boot/signalReaders"); return LINES; };
module.exports = { onPledgeLines, pledgeLines };
