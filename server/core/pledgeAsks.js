// server/core/pledgeAsks.js · FIX-246. IS THIS PLEDGE ON FILE ALREADY? For the one place the questions are asked
// (server/donors/giftAsks.js). The pledges are money's, so server/pledges/pledgeOnFile.js registers its two reads here.
"use strict";
let reads = null;
const register = r => { reads = r; };
const its = () => { if (!reads) require("../boot/signalReaders"); return reads; };

// Is this key a pledge already (a second press, not a second pledge)?
const isSaved = (query, orgId, key) => its().isSaved(query, orgId, key);
// The question, or null.
const askOnFile = (query, about) => its().askOnFile(query, about);

module.exports = { register, isSaved, askOnFile };
