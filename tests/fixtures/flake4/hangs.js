// A planted hang (tests/flake4-retry.test.js §2b): says one thing, starts a child of its own,
// ignores a polite stop, and never finishes.
const fs = require("fs"), path = require("path");
const at = path.join(process.env.FLAKE4_STATE, "hangs.js");
let n = 0; try { n = Number(fs.readFileSync(at, "utf8")); } catch { /* first run */ }
fs.writeFileSync(at, String(n + 1));
process.on("SIGTERM", () => {});
const kid = require("child_process").spawn("sleep", ["600"], { stdio: "ignore" });
fs.writeFileSync(path.join(process.env.FLAKE4_STATE, "kid.pid"), String(kid.pid));
console.log("  PASS  §1 \"the last thing\" it managed to say");
setInterval(() => {}, 1000);
