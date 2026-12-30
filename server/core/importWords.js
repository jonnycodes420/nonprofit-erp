// server/core/importWords.js · FIX-111. HOW THE FILE IMPORT READS A HEADER, A DATE AND AN EMAIL, for a message from a company.
//
// Imports owns the words ("Gift Amount", "Donor Email", "Transaction ID") and hands them over from its own file
// (server/imports/headerWords.js), so a message and a file name the same thing the same way.
"use strict";
let load = null;
const register = f => { load = f; };
const importWords = async () => { if (!load) require("../boot/signalReaders"); return load(); };

module.exports = { register, importWords };
