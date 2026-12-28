// scripts/ci/giftGateRule.js · FIX-139. A DOOR THAT ASKS "IS THIS GIFT ALREADY HERE?" ASKS INSIDE THE GATE.
//
// Asking and then writing leaves a gap, and a second door bringing in the same gift in that gap writes it twice.
// server/connections/giftGate.js closes it: one door at a time for one amount in one organization. So every ask in server
// code comes after the gate is entered, in the same function or route. An ask that writes nothing itself (a preview), or
// that is only ever called with the gate held, is listed here with how many the file has and why.
// Run by arch-check (`gift-gate`, a hard rule); `node scripts/ci/giftGateRule.js <file>` lists what it found.
"use strict";
const fs = require("fs"), path = require("path");

const ASK = /\b(findSameGifts|askBeforeGift|askAgain|sameGift\.ask)\(/;
const ENTER = /\b(gate|enter)\(/;
// Where the function or route holding a line begins: `function x(`, a route, or a job's handler.
const BEGINS = /^\s*(async\s+)?function\b|\bapp\.(get|post|put|patch|delete)\(|^\s*(const|let)\s+\w+\s*=\s*(async\s*)?(\([^)]*\)|\w+)\s*=>|^\s*(async\s+)?\w+\([^)]*\)\s*\{\s*$|\bJQ\.handle\(/;
const isComment = l => /^\s*(\/\/|\*|\/\*)/.test(l);

const LISTED = {
  "server/boot/helpers-2.js": [1, "planSourceRows plans a read and shows it; sourceAsksAgain.js asks again at the gate as each gift is written"],
  "server/connections/stripeSameGift.js": [1, "the donation's own ask, called by giftEvents with the gate held"],
  "server/connections/sameGiftFile.js": [2, "a file's check, under the file import's lock; and askAgain, called by recentGifts.js with the gate held"],
  "server/donors/giftOnFile.js": [1, "called by askBeforeGift, whose callers hold the gate"],
  "routes/capture.js": [1, "the first ask is about a large amount only (exact: false), before the person is chosen"],
};

const isDoor = f => /^(server|routes)\/.*\.js$/.test(f) || f === "server.js";

// Every ask in `src` that the gate doesn't cover: [{ line, text }], less what the file is listed for.
function outside(file, src) {
  const lines = src.split("\n"), found = [];
  lines.forEach((l, i) => {
    if (isComment(l) || !ASK.test(l) || /\bfunction\s+(findSameGifts|askBeforeGift|askAgain)\b/.test(l)) return;
    for (let j = i; j >= 0; j--) {
      const here = j === i ? l.slice(0, l.search(ASK)) : lines[j];
      if (!isComment(here) && ENTER.test(here) && !/\bfunction\s+(gate|enter)\b/.test(here)) return;
      if (BEGINS.test(lines[j]) || j === 0) break;
    }
    found.push({ line: i + 1, text: l.trim() });
  });
  return found.length <= (LISTED[file] || [0])[0] ? [] : found;
}

module.exports = { isDoor, outside, LISTED };

if (require.main === module) {
  const root = path.join(__dirname, "..", "..");
  for (const f of process.argv.slice(2)) for (const x of outside(f, fs.readFileSync(path.join(root, f), "utf8"))) console.log(`${f}:${x.line}  ${x.text.slice(0, 160)}`);
}
