// tests/lib/throwOnSignal.js · FIX-197. A preload for a server under test: SIGUSR2 throws where nobody catches it, as a bug would.
"use strict";
if (/(server|worker)\.js$/.test(process.argv[1] || "")) process.on("SIGUSR2", () => setImmediate(() => { throw new Error("an ordinary bug, made by fix197"); }));
