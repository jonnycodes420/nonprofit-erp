// tests/lib/campaignServer.js · server.js in this process, on a database of its own, with a mail stand-in (nothing leaves).
// Shared by fix132-one-per-address and fix201-campaign-restart, which send real campaigns through it. Call it before anything
// else is required: it sets the environment the server and the helpers read.
"use strict";
const http = require("http");

module.exports = function campaignServer(tag) {
  const PORT = Number(process.env.MATRIX_PORT || 5698);
  const SINK = Number(process.env.SINK_PORT || 5617);
  process.env.PORT = String(PORT);
  process.env.BASE = `http://localhost:${PORT}`;
  process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
  // A database of its own: FIX-201's part stops and starts the only worker there is, and the battery's shared server works the queue
  // of the shared one.
  const ADMIN_URL = process.env.DATABASE_URL, DB = `steward_${tag}_${require("crypto").randomBytes(4).toString("hex")}`;
  process.env.DATABASE_URL = ADMIN_URL.replace(/\/[^/?]+(\?|$)/, `/${DB}$1`);
  const admin = async sql => { const c = new (require("pg").Client)({ connectionString: ADMIN_URL, ssl: false }); await c.connect(); try { await c.query(sql); } finally { await c.end(); } };
  const dropped = () => admin(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(e => console.error("drop", e.message));
  if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) process.env.DB_SSL = "disable";
  process.env.DISABLE_BACKGROUND_TICKS = "1";
  process.env.DISABLE_RATE_LIMIT = "1";
  process.env.SESSION_CACHE_TTL_MS = "0";
  process.env.TEST_MODE = "1";
  process.env.JWT_SECRET = process.env.JWT_SECRET || "local-test-secret";
  process.env.RESEND_API_KEY = "re_dummy_local";
  process.env.RESEND_BASE_URL = `http://localhost:${SINK}`;
  process.env.DEMO_SMTP_FROM = process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev";
  process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "sk_test_dummy";
  process.env.STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
  process.env.STEWARD_CREDENTIAL_KEY = process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789";

  const { ok, summary, login, api, q, closeDb, mailTypesOn } = require("../helpers");
  const run = require("crypto").randomBytes(4).toString("hex");
  const sys = "'system:test','test'";
  const PW = "loadtest1234";

  const MAIL = [];
  const T = { onMail: null };   // onMail: something that happens while the send is running
  // FIX-201: like Resend. The same key with the same words is the first answer again, and nothing is sent; with other words it is
  // refused. MAIL is what the service took. ASKED is every time it was asked.
  const KEYS = new Map(), ASKED = [];
  const sink = http.createServer((req, res) => {
    let b = ""; req.on("data", d => { b += d; });
    req.on("end", async () => { let j = {}; try { j = JSON.parse(b); } catch { /* not json */ }
      const m = { to: [].concat(j.to || []).join(",").trim().toLowerCase(), subject: j.subject || "", html: j.html || "" };
      const k = req.headers["idempotency-key"], had = k && KEYS.get(k), asked = { to: m.to, k, answer: !had ? "new" : had.b === b ? "the same" : "refused" }; ASKED.push(asked);
      const answer = (code, body) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
      if (had) return had.b === b ? answer(200, { id: had.id }) : answer(409, { statusCode: 409, name: "invalid_idempotent_request", message: "Same idempotency key used with a different request payload." });
      const r = T.onMail && await T.onMail(m); if (r && r.status) return answer(r.status, r.body);
      MAIL.push(m); const id = "re_sink_" + MAIL.length; if (k) KEYS.set(k, { to: m.to, b, id });
      if (typeof r === "function") await r();   // taken, and the answer is late
      answer(200, { id }); });
  });
  const words = (...t) => ({ type: "richtext", blocks: t.map(text => ({ type: "p", text })) });
  const frame = (...b) => [{ type: "header" }, ...b, { type: "signature", name: "Wren Halloway", title: "Director" }, { type: "footer" }];
  const NEWS = frame(words("Hello {{first_name}},", "The garden opens in April."));
  const wait = ms => new Promise(r => setTimeout(r, ms));
  // Made, tested and dropped again, whatever happens in between.
  const during = async (title, test) => {
    try {
      await admin(`CREATE DATABASE ${DB}`);
      console.log(title);
      await new Promise(r => sink.listen(SINK, r));
      require("../../server.js");
      await require("../helpers").untilReady();
      await test();
      sink.close();
      await closeDb();
      await dropped();
      summary();
      process.exit(process.exitCode || 0);
    } catch (e) { console.error(e); await dropped(); process.exit(1); }
  };
  return Object.assign(T, { ok, login, api, q, mailTypesOn, run, sys, PW, MAIL, KEYS, ASKED, words, frame, NEWS, wait, during, setHook: fn => { T.onMail = fn; } });
};
