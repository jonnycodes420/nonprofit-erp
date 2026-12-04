// FLAKE-4 fixture, not a suite: @retry-reseeds-demo. Its first run leaves a mark
// on "the demo" ($FLAKE4_STATE/demo-dirty) and fails; its second run passes only
// if the demo was seeded again in between (the reseed command removes the mark).
const fs = require("fs"); const path = require("path");
const f = path.join(process.env.FLAKE4_STATE, path.basename(__filename));
const dirty = path.join(process.env.FLAKE4_STATE, "demo-dirty");
const n = (Number(fs.existsSync(f) ? fs.readFileSync(f, "utf8") : 0) || 0) + 1;
fs.writeFileSync(f, String(n));
if (fs.existsSync(dirty)) { console.log("  FAIL  the demo still carries the first run's clicks"); console.log("0 passed, 1 failed"); process.exit(1); }
fs.writeFileSync(dirty, "1");
if (n === 1) { console.log("  FAIL  timed out waiting for the row"); console.log("0 passed, 1 failed"); process.exit(1); }
console.log("1 passed, 0 failed");
