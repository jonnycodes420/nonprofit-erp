// tests/lib/slowStop.js · preloaded (NODE_OPTIONS) by tests/fix15-two-worktrees.test.js. A server that takes 12 s to stop
// when it is asked once, as one still building its indexes on a slow machine does. Asked again, it goes at once.
"use strict";
if (/server\.js$/.test(process.argv[1] || "")) {
  const exit = process.exit.bind(process);
  process.exit = code => (code ? exit(code) : void setTimeout(() => exit(0), 12000));
}
