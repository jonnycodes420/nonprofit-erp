// scripts/lib/prodGuard.js — the two-layer prod-write guard (BUILD-55 Part 1).
//
// Born from the 2026-08-15 incident: seed-build50-demo.js defaulted BASE to prod,
// a bare run meant for the local capture fixture silently re-PUT prod org_creo's
// theme, and the replaced banner asset was reference-count pruned — no undo.
// Recovery depended on an incidental local copy of the bytes, not on any backup.
//
// THE RULE (load-bearing, pinned by tests/script-guards.test.js):
//   Layer 1 — every script that can WRITE through BASE defaults to loopback.
//             Prod is ALWAYS an explicit BASE= opt-in.
//   Layer 2 — a non-loopback BASE additionally requires --i-know-this-is-prod.
//             A typo'd or copy-pasted BASE= alone is NOT enough to write to prod.
//   Layer 3 — before overwriting remote state, log (and save) what is there now.
//             The saved bytes were the whole recovery last time.
//
// Usage in a writer script:
//   const { writerBase, logOverwrite } = require("./lib/prodGuard");
//   const BASE = writerBase("http://localhost:5601");
//   ...
//   if (guard.isRemote) await logOverwrite("portal-settings-" + slug, currentRow);
//
// Read-only scripts (landing verifies, consistency-audit, pure captures whose only
// POST is /auth/login) deliberately do NOT use writerBase — they may default to
// prod because they change nothing. tests/script-guards.test.js enumerates them.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { PRODUCT_ID } = require("../../server/shared/product");

const CONFIRM_FLAG = "--i-know-this-is-prod";
const STAGING_FLAG = "--staging";   // STAGE-1
// The child script assertServerIdentity runs: GET the URL with a 5 s timeout,
// print the body, exit 1 on anything but a 2xx.
const HEALTH_READER = `fetch(process.argv[1], { signal: AbortSignal.timeout(5000) })
  .then(r => r.ok ? r.text() : Promise.reject(new Error("HTTP " + r.status)))
  .then(t => process.stdout.write(t), () => process.exit(1));`;
const LOOPBACK_RE = /^https?:\/\/(localhost|127\.0\.0\.1)([:/]|$)/i;

function isLoopback(url) {
  return LOOPBACK_RE.test(String(url || ""));
}

// Layer 0 — LOOPBACK IS NOT IDENTITY. A host/port check (Layers 1–2 below)
// cannot tell whether the server answering is THIS product or a different one
// that merely shares the port — the exact hole that let a demo seed write into
// the wrong application on a shared loopback port. Before a writer commits a
// row, verify GET /health.product (and, when the caller pins one via
// opts.database, /health.database). Synchronous on purpose so writerBase keeps
// its signature and every existing caller inherits the check.
function assertServerIdentity(base, opts = {}) {
  let health = null;
  try {
    const url = String(base).replace(/\/+$/, "") + "/health";
    // STAGE-2: Node's own fetch in a child Node, not curl. Railway's runtime
    // image has no curl, so the staging seed could not run inside a container.
    // A child process keeps this synchronous (writerBase and its callers
    // depend on that). Non-2xx, a timeout or a bad body all read as "no health".
    const r = spawnSync(process.execPath, ["-e", HEALTH_READER, url], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 8000 });
    if (r.status !== 0) throw new Error("health_unreadable");
    health = JSON.parse(r.stdout);
  } catch { health = null; }
  const refuse = (code, msg) => {
    if (opts.noExit) { const e = new Error(code); e.code = code; throw e; }
    console.error("\n" + msg + "\n");
    process.exit(1);
  };
  if (!health) refuse("identity_unverifiable", `REFUSED: could not read ${base}/health to verify server identity before writing (loopback is not identity — verify, don't assume).`);
  if (health.product !== PRODUCT_ID) refuse("wrong_product", `REFUSED: ${base} is product "${health.product || "<unset>"}", not "${PRODUCT_ID}". A different application is answering on that host/port.`);
  if (opts.database && health.database !== opts.database) refuse("wrong_database", `REFUSED: ${base} is connected to database "${health.database || "<unknown>"}", not the intended "${opts.database}".`);
  return health;
}

// THE SAME NAME IS NOT THE SAME DATABASE. Two databases can share a name, so a script that is handed a server and a database
// apart proves they belong together before it writes: it asks the SERVER to try a sign-in nobody has, and looks for that
// attempt, by its random word, in the DATABASE it is connected to. Nothing is written through `q`. Call it only once the
// server is known to be staging. `q(sql, params)` → rows. A server in TEST_MODE or with DISABLE_RATE_LIMIT keeps no sign-in counts, so it is refused.
async function assertSameDatabase(base, q, opts = {}) {
  const word = "same-database-" + require("crypto").randomBytes(12).toString("hex");
  const refuse = why => {
    if (opts.noExit) { const e = new Error("wrong_database"); e.code = "wrong_database"; e.why = why; throw e; }
    console.error(`\nREFUSED: ${why} Nothing was written.\n`);
    process.exit(1);
  };
  const r = await fetch(String(base).replace(/\/+$/, "") + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: `${word}@walk.staging.invalid`, password: word }), signal: AbortSignal.timeout(15000) }).catch(() => null);
  if (!r || r.status !== 401) return refuse(`${base} didn't answer the test sign-in as expected (${r ? r.status : "no answer"}), so this database can't be told to be its own.${r && r.status === 429 ? " Wait 15 minutes and run it again." : ""}`);
  const rows = await q(`SELECT 1 FROM rate_limit_hits WHERE key LIKE $1`, [`%${word}%`]).catch(() => []);
  if (!rows.length) return refuse(`this connection is not to the database ${base} uses, even if it has the same name. (Or that server has its sign-in limits off, by TEST_MODE or DISABLE_RATE_LIMIT, and then it can't be told.)`);
}

// Resolve BASE for a WRITING script. `def` must itself be loopback — a writer
// script can never ship a prod default again.
function writerBase(def, opts = {}) {
  const env = opts.env || process.env;
  const argv = opts.argv || process.argv;
  if (!isLoopback(def)) {
    throw new Error(`prodGuard.writerBase: default "${def}" is not loopback — writer scripts must default to the scratch stack`);
  }
  const base = (env.BASE || def).replace(/\/+$/, "");
  // STAGE-1: a remote STAGING host is written with --staging, never the prod
  // flag, and only when its own /health says env "staging". Prod's /health
  // says "production", so --staging can never reach it.
  if (!isLoopback(base) && argv.includes(STAGING_FLAG) && !argv.includes(CONFIRM_FLAG)) {
    const health = assertServerIdentity(base, { noExit: !!opts.noExit });
    if (health.env !== "staging") {
      const msg = `REFUSED: ${STAGING_FLAG} was given but ${base}/health says env "${health.env || "<unset>"}", not "staging".`;
      if (opts.noExit) { const e = new Error("not_staging"); e.code = "not_staging"; throw e; }
      console.error("\n" + msg + "\n"); process.exit(1);
    }
    return base;
  }
  if (!isLoopback(base)) {
    if (!argv.includes(CONFIRM_FLAG)) {
      console.error(
        `\nREFUSED: BASE=${base} is not loopback.\n` +
        `Writing to a remote host requires BOTH an explicit BASE= AND ${CONFIRM_FLAG}.\n` +
        `(Two layers on purpose — a typo in BASE must not be enough to write to prod.)\n`
      );
      if (opts.noExit) { const e = new Error("prod_confirm_required"); e.code = "prod_confirm_required"; throw e; }
      process.exit(1);
    }
    console.error(`\n*** WRITING TO REMOTE HOST: ${base} ***`);
    console.error(`*** Log/save anything you are about to overwrite — there is no server-side undo. ***\n`);
  }
  // Layer 0 — verify the server's identity before any write (skipped only in
  // unit tests, which pass noExit and have no live server to ask).
  if (!opts.noExit) assertServerIdentity(base, { database: opts.database });
  writerBase.lastBase = base;
  return base;
}

// True when the resolved BASE points off-box.
function isRemote(base) {
  return !isLoopback(base ?? writerBase.lastBase);
}

// Layer 3: record current remote state before overwriting it. Console summary
// always; a JSON snapshot file only for remote targets (local runs stay quiet).
// Snapshots land in docs/prod-write-backups/ — committed on purpose: they are
// the recovery bytes AND an auditable trail of every prod overwrite.
function logOverwrite(label, current, opts = {}) {
  const base = opts.base ?? writerBase.lastBase;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const summary = typeof current === "string" ? current.slice(0, 400) : JSON.stringify(current)?.slice(0, 400);
  console.log(`[overwrite] ${label} — current state before write: ${summary || "(empty)"}`);
  if (!isLoopback(base)) {
    const dir = opts.dir || path.join(__dirname, "..", "..", "docs", "prod-write-backups");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${stamp}-${label.replace(/[^a-z0-9_-]+/gi, "_")}.json`);
    fs.writeFileSync(file, JSON.stringify({ base, label, savedAt: new Date().toISOString(), current }, null, 2));
    console.log(`[overwrite] saved pre-write snapshot: ${file}`);
    return file;
  }
  return null;
}

// Same two-layer rule for scripts that write to the DATABASE directly.
function writerDbUrl(opts = {}) {
  const env = opts.env || process.env;
  const argv = opts.argv || process.argv;
  const url = env.DATABASE_URL || "";
  if (!url) {
    console.error("Set DATABASE_URL first (scratch: postgresql://steward@localhost:5544/steward_loadtest).");
    if (opts.noExit) { const e = new Error("db_url_required"); e.code = "db_url_required"; throw e; }
    process.exit(1);
  }
  if (!/localhost|127\.0\.0\.1/.test(url)) {
    if (!argv.includes(CONFIRM_FLAG)) {
      console.error(
        `\nREFUSED: DATABASE_URL points at a remote database.\n` +
        `Writing to a remote DB requires ${CONFIRM_FLAG} in addition to DATABASE_URL.\n`
      );
      if (opts.noExit) { const e = new Error("prod_confirm_required"); e.code = "prod_confirm_required"; throw e; }
      process.exit(1);
    }
    console.error(`\n*** WRITING TO REMOTE DATABASE ***\n`);
  }
  return url;
}

module.exports = { writerBase, writerDbUrl, logOverwrite, isLoopback, isRemote, assertServerIdentity, assertSameDatabase, CONFIRM_FLAG, STAGING_FLAG };
