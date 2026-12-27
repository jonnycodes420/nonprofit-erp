// server/core/giftTold.js · FIX-92 item 6. WHO A GIFT'S TRIBUTE TELLS ("Tell: the Lee family"), for the gift's own row.
//
// The notices belong to the product that sends them, so it answers for its own table: toldBy(g => `(SELECT ...)`), where `g`
// is the gift row's alias. server/boot/signalReaders.js loads it on the first read, so a script or the seed has it too.
"use strict";
let sql = null, loaded = false;
function toldBy(fn) { if (sql) throw new Error("giftTold: already answered"); sql = fn; }
function TOLD(g = "g") {
  if (!loaded) { loaded = true; require("../boot/signalReaders"); }
  if (!sql) throw new Error("giftTold: nothing answers");
  return sql(g);
}
module.exports = { toldBy, TOLD };
