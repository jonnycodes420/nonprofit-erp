// server/atlas/orgNames.js · ATLAS-16 item 6. AN ORGANISATION IS FOUND BY ITS SHORT NAME.
//
// Jarvis (3 to 4 Dec): "'Tell me about Fenwick Holdings' fails ('no one named Fenwick Holdings on file') while
// 'Fenwick Holdings, Inc.' returns a full accurate brief." The name readers matched the whole name, commas and
// all. Here a name is compared with its punctuation, case and legal suffixes (Inc, LLC, Ltd, Corp, Co, Company,
// Foundation, and a leading "The") set aside, so the common short form finds the record. Two records that read
// the same are both offered, never one picked.
"use strict";

const SUFFIX = /\b(?:inc|incorporated|llc|l l c|ltd|limited|corp|corporation|co|company|foundation|fdn|pllc|llp|lp|plc)\b/g;
const key = s => String(s || "").toLowerCase().replace(/[’']/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ")
  .replace(SUFFIX, " ").replace(/^\s*the\s+/, "").replace(/\s+/g, " ").trim();

// Everyone in `all` whose name reads as `said` once suffixes and punctuation are set aside. Only a name of two
// or more words is read this way (one word stays with the first-name and last-name readers), and only when the
// record's name or her words carry something set aside (otherwise the exact readers already had it).
function matches(said, all) {
  const k = key(said);
  if (k.split(" ").length < 2 || k.length < 5) return [];
  return (all || []).filter(p => p && p.name && key(p.name) === k);
}

module.exports = { key, matches };
