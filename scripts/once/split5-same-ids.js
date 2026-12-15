// scripts/once/split5-same-ids.js · SPLIT-5. Preload for the two local servers split5-import-diff.js compares:
//   NODE_OPTIONS="--require <this file>" node server.js
// An import's receipt names ten people to check by hand, picked with Math.random (server/onboard/sheetVerify.js), and
// some lists fall back to the order of random row ids, so two runs of the same code read differently. Here the random
// bytes are a counted sequence that starts again at each sign-in (one per file) and Math.random is 0.5, so both servers
// make the same ids and the same picks, and the whole receipt can be compared.
// Local only: it refuses a database that is not localhost.
"use strict";
if (process.env.DATABASE_URL && !/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL)) throw new Error("split5-same-ids is for the local diff only");
const crypto = require("crypto"), http = require("http");
let run = 0, n = 0;
const bytes = size => { const out = []; let have = 0; while (have < size) { const h = crypto.createHash("sha256").update(`split5:${run}:${n++}`).digest(); out.push(h); have += h.length; } return Buffer.concat(out).subarray(0, size); };
crypto.randomBytes = (size, cb) => { const b = Buffer.from(bytes(size)); if (cb) { process.nextTick(cb, null, b); return undefined; } return b; };
crypto.randomFillSync = (buf, offset = 0, size = buf.byteLength - offset) => { const b = bytes(size); new Uint8Array(buf.buffer || buf, (buf.byteOffset || 0) + offset, size).set(b); return buf; };
crypto.randomUUID = () => { const b = Buffer.from(bytes(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128; const h = b.toString("hex"); return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join("-"); };
Math.random = () => 0.5;
const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (ev, req, ...rest) { if (ev === "request" && req && req.method === "POST" && /^\/auth\/login/.test(req.url)) { run++; n = 0; } return emit.call(this, ev, req, ...rest); };
