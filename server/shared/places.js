// server/shared/places.js · FIX-157. AT MOST SO MANY AT ONCE; THE REST WAIT HERE, HOLDING NOTHING.
//
// Saving an online gift keeps one database connection (the lock on whose gift it is) while it asks for another, and so do
// the receipt and the gift alert that follow it. Enough of them at once kept every connection, each waiting for one more.
// So they take turns, in two lines, and one that waits has asked the database for nothing.
//
//   const line = places(4);  await line(fn)   runs fn when there is a place, first come first served, and gives the place
//                                             back however fn ends
//   line(fn, 2)   for work that keeps two connections while it asks for a third: it waits for, and takes, two places
//   onlineGifts   Stripe's messages (server/webhooks/stripe/index.js)
//   afterGifts    a gift's receipt and its gift alert (gifts.js there). Its own line: a slow email service holds up
//                 receipts, never the saving of gifts.
//
// THE SIZES COME FROM THE POOL. Background work may start a statement only while fewer than POOL_MAX - RESERVE connections
// are in use (requestLimits.js), and what follows a gift is background work once Stripe has its answer. So the two lines
// together stay under that, and one is always free for whoever is next: 10 and 2 make 4 and 3.
"use strict";

function places(n) {
  let free = n;
  const waiting = [];
  const letIn = () => { while (waiting.length && waiting[0].takes <= free) { const w = waiting.shift(); free -= w.takes; w.go(); } };
  return async function line(fn, takes = 1) {
    takes = Math.min(takes, n);
    await new Promise(go => { waiting.push({ takes, go }); letIn(); });
    try { return await fn(); } finally { free += takes; letIn(); }
  };
}

function sizes(max, reserve) {
  const both = max - reserve - 1;
  return { gifts: Math.max(1, Math.ceil(both / 2)), after: Math.max(1, Math.floor(both / 2)) };
}
const { gifts, after } = sizes(require("./pools").POOL_MAX, require("./requestLimits").RESERVE);

module.exports = { places, sizes, onlineGifts: places(gifts), afterGifts: places(after) };
