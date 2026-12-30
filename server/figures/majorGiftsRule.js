// server/figures/majorGiftsRule.js · FIX-253. WHICH FIGURES NEED THE MAJOR GIFTS TICK.
//
// Settings → Team keeps the pipeline and its figures, everybody's asks and the Top 100 for admins and staff with the
// Major gifts tick (server/auth/roleRules.js). A figure says so in its own declaration:
//
//   majorGifts: true                  its rows are for them alone
//   majorGifts: p => true or false    it turns on what was asked
//   majorGifts: "why it is open"      it reads one of those tables, and everybody may still open it
//
// One door reads this, in front of a figure's rows, its people and its file (server/reports/routes.js).
// tests/access4-roles.test.js fails when a figure that reads one of those tables declares nothing.
"use strict";
const { sourceDef, readParams, FigureParamError } = require("./engine");

function needsMajorGifts(key, raw) {
  const def = sourceDef(key);
  const said = def ? def.majorGifts : null;
  if (typeof said !== "function") return said === true;
  try { return !!said(readParams(def, raw || {})); }
  catch (e) { if (e instanceof FigureParamError) return false; throw e; }   // the figure itself refuses it, in its own words
}
module.exports = { needsMajorGifts };
