// shared/numbers/ago.js · FIX-72 item 1. "TODAY", "YESTERDAY", "N DAYS AGO", WRITTEN ONCE.
//
// Twenty places each wrote the words themselves, and they disagreed: one day was "yesterday" on
// the Stripe card, "1 day ago" on the Top 100, "1d ago" on a timeline and "1 days ago" in a
// campaign. Every surface hands its count of days here. The count itself is the org's calendar
// (orgTime.js daysAgo on the server, client/src/lib/orgToday.js daysAgo in the browser).
//
// CommonJS, so the server requires it and the browser and the ES-module shared files import it
// (client/vite.config.js lists it). tests/fleet/W-1219-Words-01.test.js fails on a surface that writes its own.
"use strict";

function agoWords(days) {
  if (days == null || Number.isNaN(Number(days))) return "";
  const n = Math.round(Number(days));
  return n <= 0 ? "today" : n === 1 ? "yesterday" : `${n.toLocaleString("en-US")} days ago`;
}
// The same words opening a line or standing in a cell: "Today", "Yesterday", "12 days ago".
function agoLabel(days) {
  const w = agoWords(days);
  return w ? w[0].toUpperCase() + w.slice(1) : "";
}

module.exports = { agoWords, agoLabel };
