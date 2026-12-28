// server/imports/ownFields.js · FIX-116. WHAT A SPREADSHEET'S READER HAS TO KNOW
// ABOUT THIS ORGANIZATION BEFORE IT READS A FILE.
//
//   ownPhones   its people's signature phones, never copied onto a person (IMPORT-8)
//   ownDates    the dates it keeps itself ("Pledge visit"). A column with that
//               name and dates in it goes to that field. The reader knows only its
//               own names, so it took the column for the gifts' date, said it was
//               mapped, and on a list of people the dates went nowhere.
"use strict";
async function forReading(query, orgId) {
  const [phones, dates] = await Promise.all([
    require("../core/signedBy").signPhones(query, orgId).catch(() => []),
    require("../core/ownDates").liveFields(query, orgId),
  ]);
  return { ownPhones: phones, ownDates: dates.map(r => r.label) };
}
// The kinds of field a kept column can fill: words, and a date that reads as one.
const canFill = def => def.type === "text" || def.type === "date";
module.exports = { forReading, canFill };
