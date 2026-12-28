// server/shared/inLine.js · FIX-110. ONE AT A TIME, WAITING WITHOUT A DATABASE CONNECTION.
//
// A waiter on a database lock takes a pool connection to try for it, again and again. Forty gifts sent at once by one tool
// left the holder no connection for its own statements: five answers in 75 seconds, and other organizations' pages slowed.
// Here the line stands in this process and asks the database nothing. `fn` takes the database lock itself, for the second
// process: then at most one caller a process is ever waiting on it.
//
//   inLine(key, fn, { waitMs })   { ran: true, value } or, when its turn didn't come in time, { ran: false } and fn never runs
"use strict";
const lines = new Map();   // key -> the end of its line

async function inLine(key, fn, { waitMs = 20000 } = {}) {
  const ahead = lines.get(key) || Promise.resolve();
  let leave, timer;
  const mine = new Promise(r => { leave = r; }), end = ahead.then(() => mine);
  lines.set(key, end);
  end.then(() => { if (lines.get(key) === end) lines.delete(key); });
  const turn = await Promise.race([ahead.then(() => true), new Promise(r => { timer = setTimeout(() => r(false), waitMs); })]);
  clearTimeout(timer);
  try { return turn ? { ran: true, value: await fn() } : { ran: false }; } finally { leave(); }
}
module.exports = { inLine };
