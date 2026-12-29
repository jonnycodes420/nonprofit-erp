// server/core/plainShape.js · one saved value, whichever way its keys were written: sorted, and without the ones that say
// nothing. The database keeps its own order for keys, so two saves are compared in this shape (an email's
// campaignYes.js, a giving page's pageVersion.js). Moved from campaignYes.js by FIX-165.
"use strict";
function plain(v) {
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => [k, plain(v[k])]));
  return v;
}
module.exports = { plain };
