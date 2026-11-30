// shared/numbers/depositMatch.js · ATLAS-14 item 3. THE GIFTS A DEPOSIT HOLDS, TO THE CENT.
//
// Rillet's example: a $6,345 payment matched to 19 invoices. Steward's: a bank
// deposit's amount, and the open, undeposited gifts that add up to it exactly.
// Pure and in cents (integers), so a match is a match to the cent or it is not.
//
//   exact(items, target)    the set of items whose cents add up to `target`, or null.
//                           Among the sets that do, the one found by preferring the
//                           items given first (the caller orders them: oldest first,
//                           so an older cheque is deposited before a newer one).
//   closest(items, target)  when no set is exact: the reachable total nearest the
//                           target (under it on a tie) and one set that makes it.
//   heldCents(items)        what a set of rows holds, in cents: a deposit's gifts (the record
//                           route's check, the card's totals) and a set of set-aside import rows.
//                           The one sum; no caller adds cents of its own.
//
// A table over every total up to the target, one pass per item (0/1 knapsack,
// walked from the top so no item is used twice). `from[s]` is the item that first
// reached total s; following it back gives the set. The size is bounded: at most
// MAX_ITEMS items and a target of at most MAX_CENTS (a $250,000 deposit), past
// which it says it can't, rather than guess.
"use strict";

const MAX_ITEMS = 400;
const MAX_CENTS = 25000000;

function table(items, top) {
  const from = new Int32Array(top + 1).fill(-1);
  const reached = new Uint8Array(top + 1);
  reached[0] = 1;
  items.forEach((it, i) => {
    const c = it.cents;
    if (!(c > 0) || c > top) return;
    for (let s = top; s >= c; s--) if (!reached[s] && reached[s - c]) { reached[s] = 1; from[s] = i; }
  });
  return { from, reached };
}
function walk(items, from, total) {
  const out = [];
  let s = total;
  while (s > 0) { const i = from[s]; if (i < 0) return null; out.push(items[i]); s -= items[i].cents; }
  return out;
}
function tooBig(items, target) { return items.length > MAX_ITEMS || target > MAX_CENTS || !(target > 0); }

const heldCents = items => (items || []).reduce((n, it) => n + (Number(it && it.cents) > 0 ? Math.round(Number(it.cents)) : 0), 0);

function exact(items, target) {
  if (tooBig(items, target)) return null;
  const { from, reached } = table(items, target);
  return reached[target] ? walk(items, from, target) : null;
}
function closest(items, target) {
  if (tooBig(items, target)) return null;
  const sum = heldCents(items);
  const top = Math.min(MAX_CENTS, Math.max(target, Math.min(sum, target * 2)));
  const { from, reached } = table(items, top);
  let best = -1;
  for (let d = 1; d <= top; d++) {
    if (target - d >= 1 && reached[target - d]) { best = target - d; break; }
    if (target + d <= top && reached[target + d]) { best = target + d; break; }
    if (target - d < 1 && target + d > top) break;
  }
  return best > 0 ? { cents: best, items: walk(items, from, best) } : null;
}

module.exports = { exact, closest, heldCents, MAX_ITEMS, MAX_CENTS };
