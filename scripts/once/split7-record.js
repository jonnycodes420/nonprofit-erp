// scripts/once/split7-record.js · SPLIT-7. Preload for the servers and suites split7-replay.js runs on two trees.
//
// In a server: every request to a route that lived in routes/webhooks.js or routes/billing.js is recorded with what it
// did: the status and body it answered, every INSERT, UPDATE, DELETE and lock it sent to Postgres with its values (the
// audit trail's rows are among them, and work it started and did not wait for), and every call it made to another
// server (the Stripe and Resend stand-ins). One JSON line each, written 3 s after the answer.
// In a suite: random bytes and Math.random are a sequence counted from the suite's own name, so two runs send the
// same events. Local only: it refuses a database that is not localhost.
"use strict";
const url = process.env.DATABASE_URL || "", OUT = process.env.SPLIT7_OUT;
if (url && !/@(localhost|127\.0\.0\.1)[:/]/.test(url)) throw new Error("split7-record is for the local diff only");
const fs = require("fs"), path = require("path"), crypto = require("crypto"), http = require("http"), https = require("https"), zlib = require("zlib");
const { AsyncLocalStorage } = require("async_hooks");
const entry = path.basename(process.argv[1] || "");

if (OUT && /\.test\.js$/.test(entry)) {
  let n = 0;
  const bytes = size => { const out = []; let have = 0; while (have < size) { const h = crypto.createHash("sha256").update(`split7:${entry}:${n++}`).digest(); out.push(h); have += h.length; } return Buffer.concat(out).subarray(0, size); };
  crypto.randomBytes = (size, cb) => { const b = Buffer.from(bytes(size)); if (cb) { process.nextTick(cb, null, b); return undefined; } return b; };
  crypto.randomUUID = () => { const h = Buffer.from(bytes(16)).toString("hex"); return [h.slice(0, 8), h.slice(8, 12), "4" + h.slice(13, 16), "a" + h.slice(17, 20), h.slice(20)].join("-"); };
  Math.random = () => bytes(6).readUIntBE(0, 6) / 2 ** 48;
}

if (OUT) {
  const als = new AsyncLocalStorage();
  const MINE = /^\/(stripe\/(webhook|connect|donation-page|status|campaign-link)|resend\/webhook|paypal\/webhook|mailchimp\/webhook|inbound-email|unsubscribe|billing\/|auth\/(login|logout|register|register-org|forgot-password|reset-password|invite)|admin\/|public\/(pricing|agreement|signup|checkout-signin)|lost-and-found\/)/;
  const WRITE = /^\s*(WITH\b[\s\S]*?\b)?(INSERT|UPDATE|DELETE)\b|pg_(try_)?advisory/i;
  const plain = v => v instanceof Date ? v.toISOString() : Buffer.isBuffer(v) ? `<${v.length} bytes>` : v;

  const Module = require("module"), load = Module._load;
  Module._load = function (req, ...rest) {
    const m = load.call(this, req, ...rest);
    if (req === "pg" && m.Client && !m.Client.prototype.__split7) {
      const q = m.Client.prototype.query;
      m.Client.prototype.__split7 = true;
      m.Client.prototype.query = function (c, v, ...more) {
        const rec = als.getStore(), text = typeof c === "string" ? c : c && c.text;
        if (rec && text && WRITE.test(text)) rec.writes.push([text.replace(/\s+/g, " ").trim(), ((Array.isArray(v) ? v : c && c.values) || []).map(plain)]);
        return q.call(this, c, v, ...more);
      };
    }
    return m;
  };
  const bodyOf = chunks => Buffer.concat(chunks.map(c => Buffer.isBuffer(c) ? c : Buffer.from(String(c)))).toString("utf8");
  // the answer as the caller reads it: the server compresses a long one
  const answerOf = (chunks, how) => { const b = Buffer.concat(chunks.map(c => Buffer.isBuffer(c) ? c : Buffer.from(c)));
    return (how === "gzip" ? zlib.gunzipSync(b) : how === "br" ? zlib.brotliDecompressSync(b) : how === "deflate" ? zlib.inflateSync(b) : b).toString("utf8"); };
  for (const lib of [http, https]) {
    const orig = lib.request;
    lib.request = function (...a) {
      const r = orig.apply(this, a), rec = als.getStore();
      if (rec) { const got = [], w = r.write, e = r.end;
        r.write = function (c, ...m) { if (c && typeof c !== "function") got.push(c); return w.call(this, c, ...m); };
        r.end = function (c, ...m) { if (c && typeof c !== "function") got.push(c); rec.calls.push([r.method, r.path, bodyOf(got)]); return e.call(this, c, ...m); }; }
      return r;
    };
  }
  const f0 = globalThis.fetch;
  globalThis.fetch = function (u, o = {}) { const rec = als.getStore(); if (rec) rec.calls.push([o.method || "GET", String(u && u.url || u).replace(/^https?:\/\/[^/]+/, ""), typeof o.body === "string" ? o.body : ""]); return f0.call(this, u, o); };

  // a server stopped within 3 s of its last answer still writes what it has
  const open = new Set(), flush = () => { for (const s of [...open]) s(); };
  process.on("exit", flush);
  process.prependListener("SIGTERM", () => { flush(); if (process.listenerCount("SIGTERM") === 1) process.exit(143); });
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (ev, req, res, ...rest) {
    if (ev !== "request" || !req || !MINE.test(req.url) || !url) return emit.call(this, ev, req, res, ...rest);
    const rec = { req: `${req.method} ${req.url}`, in: "", status: 0, location: null, out: "", writes: [], calls: [] };
    const sent = [], got = [], w = res.write, e = res.end, push = req.push;
    req.push = function (c, ...m) { if (c) got.push(Buffer.from(c)); return push.call(this, c, ...m); };
    res.write = function (c, ...m) { if (c && typeof c !== "function") sent.push(c); return w.call(this, c, ...m); };
    res.end = function (c, ...m) { if (c && typeof c !== "function") sent.push(c); return e.call(this, c, ...m); };
    const save = () => {
      if (!open.delete(save)) return;
      rec.in = bodyOf(got); rec.status = res.statusCode; rec.location = res.getHeader("location") || null; rec.out = answerOf(sent, res.getHeader("content-encoding")).slice(0, 2000000);
      fs.appendFileSync(OUT, JSON.stringify(rec) + "\n");
    };
    open.add(save);
    res.on("close", () => setTimeout(save, 3000));
    return als.run(rec, () => emit.call(this, ev, req, res, ...rest));
  };
}
