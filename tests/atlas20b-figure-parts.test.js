// tests/atlas20b-figure-parts.test.js · ATLAS-20b. A FIGURE ANSWER ALWAYS HAS ITS PARTS.
//
// Staging (075246b, the walker): "How many gifts were refunds this year?" answered, then the Atlas panel fell over
// ("Something went wrong", TypeError reading 'map' in AtlasAnswer's figure). refundsAsk.js saved a figure answer with
// count and cents but no `parts`; publicAnswer passed `{ type: "figure", parts: undefined }`; the browser drew
// `a.parts.map`. The conversation is kept server-side for 7 days, so every reopen of Atlas crashed again.
//
// Guards, each red on 075246b:
//   §1 publicAnswer never sends a figure without a parts array (a saved answer without them is no figure, not a crash)
//   §2 every Atlas answer written as a figure in server/ names its parts
//   §3 the refunds answer itself has its parts: the rows and the money returned
// No server, no database: the answer layer and the source, read directly.
"use strict";
const fs = require("fs");
const path = require("path");
const { ok, summary } = require("./helpers");

const AN = require("../server/atlas/answers");

// §1 the browser's copy.
const bare = AN.publicAnswer({ type: "figure", topic: "refunds", count: 3, cents: 13000 });
ok("§1 a saved figure answer with no parts reaches the browser as no figure, never { type: 'figure' } alone",
  bare === null || (bare && Array.isArray(bare.parts) && bare.parts.length > 0), bare);
const emptyParts = AN.publicAnswer({ type: "figure", parts: [] });
ok("§1 …nor with an empty parts list", emptyParts === null || (emptyParts && Array.isArray(emptyParts.parts) && emptyParts.parts.length > 0), emptyParts);
const whole = AN.publicAnswer({ type: "figure", parts: [{ label: "Raised", cents: 100 }] });
ok("§1 a figure with parts is sent with them", whole && whole.type === "figure" && whole.parts.length === 1 && whole.parts[0].cents === 100, whole);

// §2 the source: an object literal opened with type: "figure" carries a parts key before it closes.
const ROOT = path.join(__dirname, "..");
const files = [];
const walk = d => { for (const f of fs.readdirSync(d, { withFileTypes: true })) {
  const p = path.join(d, f.name);
  if (f.isDirectory()) { if (f.name !== "node_modules") walk(p); } else if (/\.js$/.test(f.name)) files.push(p);
} };
walk(path.join(ROOT, "server")); walk(path.join(ROOT, "routes"));
function objectAt(src, i) {   // the text of the object literal whose `{` is the last one before index i
  const open = src.lastIndexOf("{", i);
  let depth = 0;
  for (let k = open; k < src.length; k++) {
    if (src[k] === "{") depth++;
    else if (src[k] === "}" && --depth === 0) return src.slice(open, k + 1);
  }
  return src.slice(open);
}
const missing = [];
let seen = 0;
for (const f of files) {
  const src = fs.readFileSync(f, "utf8");
  const re = /type:\s*"figure"/g;
  let m;
  while ((m = re.exec(src))) {
    const obj = objectAt(src, m.index);
    if (!/^\{\s*type:\s*"figure"/.test(obj)) continue;   // a figure answer opens with its type (kind: "figure" tiles are other things)
    seen++;
    if (!/\bparts\s*(?::|,|\})/.test(obj))   // parts: […] or the shorthand { …, parts }
      missing.push(`${path.relative(ROOT, f)}:${src.slice(0, m.index).split("\n").length}`);
  }
}
ok(`§2 every figure answer in server/ and routes/ names its parts (${seen} read)`, seen >= 3 && missing.length === 0, missing);

// §3 the refunds answer, read from its module's source as it returns.
const rf = fs.readFileSync(path.join(ROOT, "server/atlas/refundsAsk.js"), "utf8");
const i = rf.indexOf('type: "figure"');
const obj = i >= 0 ? objectAt(rf, i) : "";
ok("§3 the refunds answer's parts are its refund rows (a count) and the money returned (cents)",
  /parts:\s*\[\s*\{\s*label:\s*`Refund rows/.test(obj) && /count:\s*r\.rows/.test(obj) && /label:\s*"Money returned",\s*cents:/.test(obj), obj.slice(0, 300));

summary();
