// server/dataHealth/inYourFile.js · FIX-294 part 2. TWO PEOPLE OF ONE NAME, TOLD APART BY HOW THEIR FILE WROTE THEM.
//
// An import saves "Mrs. Sam Reed" as "Sam Reed" and keeps what the file said beside it (server/core/asWritten.js). The profile, the
// search and Data health say it, only when the file gave a title the record's name doesn't have. For a person to read: it is never a
// name, a salutation, a greeting, a letter or an envelope, so nothing that writes to somebody may ask here.
"use strict";
const W = require("../core/asWritten");

// Sr., Fr. and Hon. are titles only in front of the name: "Marsh, Ada, Sr." has a suffix.
const FRONT = /^(mr|mrs|ms|miss|mx|dr|prof|rev|revd|fr|sr|hon|rabbi|pastor)\b/i;
const INSIDE = /[\s,(/&](mr|mrs|ms|miss|mx|dr|prof|rev|revd)(?=[\s.,)/&]|$)/i;
const titleIn = s => ((s.match(FRONT) || s.match(INSIDE) || [])[1] || "").toLowerCase();
const tidy = s => String(s || "").replace(/\s+/g, " ").trim();
const has = (name, title) => new RegExp(`(?:^|[\\s,(/&])${title}(?=[\\s.,)/&]|$)`, "i").test(name);

// The name as the file wrote it, "Mrs. Sam Reed", or null. A title in a column of its own goes in front of the name; a job title
// ("Board chair") is not one. A record whose name is now nothing like the one the import gave it is somebody else's (writtenApart.js).
function written(d) {
  const f = d && d.name && W.filed(d);
  if (!f) return null;
  const name = tidy(f.name), column = tidy(f.salutation), inName = titleIn(name), title = inName || (FRONT.test(column) ? titleIn(column) : "");
  if (!title || has(d.name, title) || has(f.saved, title) || !require("./dataHealth").nameRelation(d.name, f.saved)) return null;
  return inName ? name : `${column} ${tidy(f.saved)}`;
}
// "In your file: Mrs. Sam Reed", or null
const inFile = d => { const w = written(d); return w ? `In your file: ${w}` : null; };
// The person as a Data health list names them. A name somebody corrected leads, with the file's beside it.
const shownName = d => { const w = written(d); return !w ? d.name : W.filed(d).saved === d.name ? w : `${d.name} (in your file: ${w})`; };

module.exports = { written, inFile, shownName };
