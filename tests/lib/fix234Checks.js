// tests/lib/fix234Checks.js · FIX-234. A TIME LIMIT SET FOR ONE PIECE OF WORK NEVER STAYS ON FOR THE NEXT.
// Run by tests/gift-summary.test.js, in its own process (no server): the pool here is the one server/db/pool.js makes.
//   §left    after the gift count, the nightly check, and either one failing, every connection in the pool is as it was;
//            a connection whose limit can't be taken off is closed, never handed on.
//   §request an import that tidies up inside its request leaves the next request its own limit, not none.
//   §source  every plain SET lock_timeout / SET statement_timeout in the server's code is put back by its own function.
"use strict";
const fs = require("fs"), path = require("path"), { EventEmitter } = require("events");
const acorn = require("acorn");
const ROOT = path.join(__dirname, "..", "..");

// ── §source ────────────────────────────────────────────────────────────────
// requestLimits.js owns a request's limit: align sets the right one at each checkout, putLimitBack puts it back.
const OWNERS = { "server/shared/requestLimits.js": ["align", "putLimitBack"] };
const isNode = x => x && typeof x === "object" && typeof x.type === "string";
function walk(node, up, visit) {
  visit(node, up);
  for (const k in node) for (const x of Array.isArray(node[k]) ? node[k] : [node[k]]) if (isNode(x)) walk(x, [...up, node], visit);
}
const isFn = n => /Function/.test(n.type);
// Each SET that outlives its transaction and is not put back when its work ends, however it ends.
// `RESET statement_timeout` is one too: it means no limit, and requestLimits believes its own is still there.
function limitsLeftOn(src, file = "") {
  const ast = acorn.parse(src, { ecmaVersion: "latest", sourceType: "script", allowHashBang: true, allowReturnOutsideFunction: true, locations: true });
  const sets = [], back = [], calls = [], left = [];
  walk(ast, [], (n, up) => {
    const fn = up.filter(isFn).pop() || ast;
    if (n.type === "CallExpression") calls.push({ name: n.callee.name || (n.callee.property && n.callee.property.name), up });
    const text = n.type === "Literal" ? n.value : n.type === "TemplateLiteral" ? n.quasis.map(q => q.value.cooked).join("0") : null;
    if (typeof text !== "string") return;
    for (const m of text.matchAll(/\bRESET\s+(lock_timeout|statement_timeout|ALL)\b/gi))
      if (m[1].toLowerCase() === "lock_timeout") back.push({ up, fn }); else left.push(`${file}:${n.loc.start.line} ${m[0]}`);
    for (const m of text.matchAll(/\bSET\s+(?:SESSION\s+)?(lock_timeout|statement_timeout)\b|set_config\(\s*'(lock_timeout|statement_timeout)'[^)]*,\s*false\s*\)/gi))
      sets.push({ what: (m[1] || m[2]).toLowerCase(), fn, line: n.loc.start.line });
  });
  const helpers = new Set(back.map(b => b.fn.id && b.fn.id.name).filter(Boolean));
  // put back however the work ends: in a finally, or in a release() handed out for later (ddlSession's), or in a catch AND where all
  // goes well (lockAdvisory's). In a catch alone it stays on every time the work succeeds.
  const inside = (up, fn) => up.slice(up.indexOf(fn) + 1);
  const atTheEnd = (list, fn) => {
    const mine = list.filter(x => x.up.includes(fn)).map(x => inside(x.up, fn)), inCatch = u => u.some(n => n.type === "CatchClause");
    return mine.some(u => u.some((n, i, a) => (n.type === "Property" && n.key.name === "release" && isFn(n.value)) || (n.type === "TryStatement" && n.finalizer === a[i + 1] && !a.slice(0, i).some(isFn))))
      || (mine.some(inCatch) && mine.some(u => !inCatch(u) && !u.some(isFn)));
  };
  for (const s of sets) {
    if ((OWNERS[file] || []).includes(s.fn.id && s.fn.id.name) && s.what === "statement_timeout") continue;
    const puts = calls.filter(c => (s.what === "statement_timeout" ? c.name === "putLimitBack" : helpers.has(c.name)));
    const ok = atTheEnd(s.what === "lock_timeout" ? [...puts, ...back] : puts, s.fn);
    if (!ok) left.push(`${file}:${s.line} SET ${s.what}`);
  }
  return { sets: sets.length, left };
}
function filesUnder(p) {
  if (/\.js$/.test(p)) return [p];
  return fs.readdirSync(path.join(ROOT, p), { withFileTypes: true })
    .flatMap(e => e.isDirectory() ? filesUnder(`${p}/${e.name}`) : /\.js$/.test(e.name) ? [`${p}/${e.name}`] : []);
}
function source(ok) {
  let sets = 0; const left = [];
  for (const f of ["server", "routes", "middleware", "shared", "server.js", "worker.js"].flatMap(filesUnder)) {
    const src = fs.readFileSync(path.join(ROOT, f), "utf8");
    if (!/lock_timeout|statement_timeout/i.test(src)) continue;
    if (/^export |^import /m.test(src)) continue;   // a browser's module runs no SQL
    const r = limitsLeftOn(src, f); sets += r.sets; left.push(...r.left);
  }
  ok("§limits every time limit set in the server's code is put back by the function that set it", sets >= 12 && left.length === 0, { sets, left });
  const n = body => limitsLeftOn(`async function f(c) { ${body} }`).left.length;
  ok("§limits PLANTED RED as it must be: a bare SET, a reset only when all goes well, only when it fails or only in a callback, and a RESET to no limit are each found",
    n(`await c.query("SET lock_timeout = '2s'"); await work(c);`) === 1
    && n("await c.query(`SET statement_timeout = ${ms}`); await work(c);") === 1
    && n(`await c.query("SET lock_timeout = '2s'"); await work(c); await c.query("RESET lock_timeout");`) === 1
    && n(`await c.query("SET statement_timeout = '9s'"); try { await work(c); } finally { await c.query("RESET statement_timeout"); }`) === 2
    && n(`await c.query("SET lock_timeout = '2s'"); try { await work(c); } finally { await c.query("RESET lock_timeout"); }`) === 0
    && n(`await c.query("SET lock_timeout = '2s'"); try { await work(c); } catch (e) { await c.query("RESET lock_timeout"); throw e; }`) === 1
    && n(`await c.query("SET statement_timeout = '9s'"); try { await work(c); } catch (e) { await putLimitBack(c); throw e; }`) === 1
    && n(`await c.query("SET lock_timeout = '2s'"); await work(c); rows.map(() => c.query("RESET lock_timeout"));`) === 1
    && n(`await c.query("SET lock_timeout = '2s'"); await work(c); rows.map(async () => { try { await x(); } finally { await c.query("RESET lock_timeout"); } });`) === 1
    && n(`await c.query("SET LOCAL lock_timeout = '2s'");`) === 0);
}

// ── §left and §request ─────────────────────────────────────────────────────
const quiet = { log() {}, error() {}, warn() {} };
async function connections(pool) {
  const held = [];
  try {
    for (let i = 0, n = Math.max(4, pool.totalCount); i < n; i++) held.push(await pool.connect());
    const out = [];
    for (const c of held) out.push({ c, ...(await c.query("SELECT current_setting('lock_timeout') AS lock, current_setting('statement_timeout') AS statement")).rows[0], believed: c.__stewardLimit || 0 });
    return out;
  } finally { held.forEach(c => c.release()); }
}
const ms = t => { const [, n, u] = /^(\d+)(ms|s|min|h)?$/.exec(t); return n * ({ s: 1000, min: 60000, h: 3600000 }[u] || 1); };
const say = rows => rows.map(r => `lock ${r.lock}, statement ${r.statement}`);
// The pool's connections are handed out in turn, so each is looked at, not the one that happens to come next.
async function run({ ok, q, ORG }) {
  source(ok);
  const { pool } = require("../../server/db/pool"), GS = require("../../server/money/giftSummary");
  const DB = require("../../db"), LIMITS = require("../../server/shared/requestLimits");
  await connections(pool);
  for (const c of await connections(pool)) await c.c.query("RESET lock_timeout");   // what this process ran before is not this section's
  const before = say(await connections(pool));
  const asBefore = async label => { const now = await connections(pool); ok(`§limits after ${label}, every connection is as it was`, now.length >= 4 && say(now).sort().join("|") === [...before].sort().join("|"), { before, now: say(now) }); };
  const stop = { ...quiet, log() { throw new Error("planted: stopped partway"); } };
  const pending = () => q(`INSERT INTO gift_summary_pending (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, [ORG]);

  await pending(); await GS.backfill({ log: quiet });
  await asBefore("the count at start-up");
  await pending();
  ok("§limits the planted stop reaches the count", await GS.backfill({ log: stop }).then(() => false, e => /planted/.test(e.message)));
  await asBefore("a count at start-up that failed");
  await GS.check({ orgId: ORG, log: quiet });
  await asBefore("the nightly check");
  ok("§limits the planted stop reaches the check", await GS.check({ orgId: ORG, log: stop }).then(() => false, e => /planted/.test(e.message)));
  await asBefore("a nightly check that failed");

  // the count itself still waits no more than 2 s for a busy record, and a connection that can't be put back is closed
  {
    const connect = pool.connect, seen = []; let used = null;
    pool.connect = async function () {
      const c = used = await connect.call(pool), own = c.query;
      c.query = function (text, ...rest) {
        if (/^RESET lock_timeout/.test(text)) return Promise.reject(new Error("planted: the reset failed"));
        if (/INSERT INTO gift_summary_checks/.test(text)) return own.call(c, "SHOW lock_timeout").then(r => { seen.push(r.rows[0].lock_timeout); return own.call(c, text, ...rest); });
        return own.call(c, text, ...rest);
      };
      return c;
    };
    try { await GS.check({ orgId: ORG, log: quiet }); } finally { pool.connect = connect; }
    const now = await connections(pool);
    ok("§limits the check still waits 2 s at most for a busy record", seen.join() === "2s", seen);
    ok("§limits a connection whose limit can't be taken off is closed, not handed on", used && !now.some(r => r.c === used) && now.every(r => r.lock === "0"), say(now));
  }

  // §request: one request, then an import that tidies up inside its own request, then the next request
  const mw = LIMITS.middleware(async () => {}), { analyzeAfterImportGuarded } = require("../../middleware/analyzeAfterImport");
  const request = (route, fn) => new Promise((yes, no) => {
    const res = Object.assign(new EventEmitter(), { json() {}, statusCode: 200, writableFinished: true });
    mw({ path: route, method: "POST" }, res, () => fn().then(x => { res.emit("finish"); yes(x); }, e => { res.emit("finish"); no(e); }));
  });
  const limit = () => DB.withClient(async c => ({ c, s: (await c.query("SELECT current_setting('statement_timeout') AS s")).rows[0].s }));
  for (const [route, want] of [["/donors/x/gifts", "10s"], ["/donors/import-combined", "2min"]]) {
    const a = await request(route, limit);
    await request(route, () => analyzeAfterImportGuarded("fix234", ["orgs"]));
    const b = await request(route, limit);   // at once: the pool lends the newest returned first, so this is the same connection
    const now = await connections(pool), off = now.filter(r => ms(r.statement) !== r.believed || r.lock !== "0");
    ok(`§limits after an import tidies up inside ${route}, the next request has its own limit (${want}), not none`, a.s === want && b.s === want && a.c === b.c && off.length === 0, { a: a.s, b: b.s, same: a.c === b.c, now: say(now) });
  }
  // work outside a request had no limit, and has none after
  await analyzeAfterImportGuarded("fix234", ["orgs"]);
  const out = await limit();
  ok("§limits outside a request there was no limit, and there is none after", out.s === "0", out.s);
  // the limit can't be put back: the next request on that connection sets its own
  const lost = await request("/donors/x/gifts", () => DB.withClient(async c => {
    await c.query("SET statement_timeout = '20s'");
    const own = c.query; c.query = () => Promise.reject(new Error("planted: the reset failed"));
    const warn = console.warn; console.warn = () => {};
    try { await LIMITS.putLimitBack(c); } finally { c.query = own; console.warn = warn; }
    return c;
  }));
  const next = await request("/donors/x/gifts", limit);
  ok("§limits a limit that couldn't be put back is set again by the next request on that connection", next.c === lost && next.s === "10s", { same: next.c === lost, s: next.s });
}
module.exports = { run, limitsLeftOn };
