// shared/numbers/lateGifts.js · FIX-138. THE RECENT GIFTS A WORKBOOK IMPORT COULDN'T SAVE ONCE THEIR TURN CAME.
//
// Gifts from the last 30 days are saved after the import has answered (server/imports/recentGifts.js). `errors` is that work's own
// list, as GET /imports/:id/progress gives it: one that failed was not written, and one that was `asked` waits for her answer.
//   -> { failed, asked }, each { rows, dollars, list }. Added in cents.
// CommonJS, so the server requires it and the browser imports it (client/vite.config.js lists it).
"use strict";
const cents = v => Math.round((Number(v) || 0) * 100);
const sum = list => ({ rows: list.length, dollars: list.reduce((t, e) => t + cents(e.amount), 0) / 100, list });

function lateGifts(errors) {
  const all = Array.isArray(errors) ? errors.filter(Boolean) : [];
  return { failed: sum(all.filter(e => !e.asked)), asked: sum(all.filter(e => e.asked)) };
}

module.exports = { lateGifts };
