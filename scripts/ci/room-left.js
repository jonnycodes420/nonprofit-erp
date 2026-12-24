#!/usr/bin/env node
// scripts/ci/room-left.js · PIPE-2 item 3. HOME IS NEARLY AT ITS SIZE LIMIT: SAY IT ON THE PR, BEFORE THE NEXT BUILD FAILS.
//
// tests/perf-app.test.js prints one line, `ROOM {"within":3,"left":[{"what","kb","bar"}…]}`: Home's first look on a phone and
// its limits. When a limit has less than `within` KB left, this writes the PR's comment. A warning, never a gate: exit 0.
//
//   --logs <dir>       the shards' logs (any perf-app*.log below it)
//   --comment <file>   written only when there is something to say
const fs = require("fs");
const path = require("path");

const roomIn = text => { const all = [...String(text).matchAll(/^\s*ROOM (\{.*\})\s*$/gm)]; try { return all.length ? JSON.parse(all[all.length - 1][1]) : null; } catch { return null; } };
const tight = room => (room ? room.left.filter(x => x.kb <= x.bar && x.bar - x.kb < room.within) : []);
const comment = (room, low) => [`<!-- room-left ${low.map(x => `${x.kb}/${x.bar}`).join(" ")} -->`,
  `**Home's first look is close to its limit.** On a phone it now downloads ${low.map(x => `${x.kb} KB ${x.what} (the limit is ${x.bar}, ${x.bar - x.kb} KB left)`).join(", and ")}.`, "",
  `This PR is not blocked. The next build that adds to Home will be: load something later here, or there. \`PERF_LEG=first-look PERF_LIST=1\` on \`tests/perf-app.test.js\` lists what Home downloads, biggest first. The limit is not raised.`].join("\n") + "\n";

function logs(dir) {
  let out = [];
  try { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) out = out.concat(logs(f)); else if (/^perf-app\.log$/.test(e.name)) out.push(f); } } catch { /* no logs */ }
  return out;
}
if (require.main === module) {
  const a = process.argv.slice(2), flag = n => (a.includes("--" + n) ? a[a.indexOf("--" + n) + 1] : "");
  const room = logs(flag("logs") || ".").map(f => roomIn(fs.readFileSync(f, "utf8"))).find(Boolean), low = tight(room);
  console.log(!room ? "room-left: perf-app did not run here" : low.length ? comment(room, low) : `room-left: ${room.left.map(x => `${x.kb} of ${x.bar} KB ${x.what}`).join(", ")}`);
  if (low.length && flag("comment")) { fs.mkdirSync(path.dirname(path.resolve(flag("comment"))), { recursive: true }); fs.writeFileSync(flag("comment"), comment(room, low)); }
}
module.exports = { roomIn, tight, comment };
