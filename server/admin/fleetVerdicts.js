// SHIP-2 · THE FLEET'S VERDICT ON A COMMIT, KEPT BY COMMIT, AND THE ONE WAY A REPORT LANDS.
//
// A walk report reaches Steward two ways: posted by the fleet to POST /ops/walk-results
// (fleetVerdictRoutes.js, with the fleet key) or pasted into "Import a walk report" on /ops
// (opsImportRoutes.js, a super-admin). Both call record() here, so the two land identically:
//   1. the report feeds the board exactly as the import always has (one ops_imports row,
//      opsImports.preview's reading, the same text twice adds nothing to the board), and
//   2. one append-only fleet_verdicts row for the commit it walked: its verdict, its counts,
//      its fails, the report text and who posted it. A second report on the same commit adds a
//      row; the newest wins on the Ship card. The same text on the same commit again adds nothing.
//
// The report's verdict is read from its own lines, one verdict per line:
//   a build's verdict ("LANES-1 verdict: PASS — …"), a check's ("SHIP-2-F1 · PASS"), a walk
//   line ("| 4 | FAIL | …"), or the lead summary's fails and passes. SKIP is not counted.
//   FAIL if any line fails, else PARTLY if any line is partly, else PASS.
//
// The fleet key: FLEET_WALK_KEY_SHA256 holds the hex SHA-256 of the key, never the key. The
// key presented is hashed and the two digests compared in constant time. An unset, empty or
// malformed variable refuses every key. The key itself is never stored, logged or returned.
"use strict";
const crypto = require("crypto");
const BOARD = require("./board");
const LEAD = require("./leadImport");
const FC = require("./gate/fleetChecks");
const IMPORTS = require("./opsImports");

const KEY_ENV = "FLEET_WALK_KEY_SHA256";
const SHA = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const FLEET_ACTOR = { id: "system:fleet", name: "The fleet" };
const TOP_KEPT = 20;   // fails kept on the row; the card shows five

// ── The key ──────────────────────────────────────────────────────────────────
function keyOk(authorization, envHash) {
  const want = String(envHash || "").trim().toLowerCase();
  if (!HEX64.test(want)) return false;                     // unset or malformed: no key works
  const m = /^Bearer\s+(\S{16,512})\s*$/.exec(String(authorization || ""));
  if (!m) return false;
  const got = crypto.createHash("sha256").update(m[1], "utf8").digest();
  return crypto.timingSafeEqual(got, Buffer.from(want, "hex"));   // both 32 bytes
}

// ── What a report says ───────────────────────────────────────────────────────
const RANK = { FAIL: 3, PARTLY: 2, PASS: 1 };
function summarize(text, fileName = "") {
  const report = LEAD.readReport(text, fileName);
  const byLine = new Map();
  if (report.shape === "lead") {
    for (const it of [...report.lead.items].sort(LEAD.leadOrder)) byLine.set(it.line, { id: it.id, verdict: "FAIL", words: it.words || "", tier: it.tier });
    for (const p of report.lead.passes) byLine.set(p.line, { id: p.id, verdict: "PASS", words: "" });
  }
  const lines = String(text).split(/\r?\n/);
  lines.forEach((raw, i) => {
    if (byLine.has(i + 1) || !raw.trim()) return;
    const one = [{ body: raw, report_date: "", seq: 0 }];
    const b = [...FC.buildVerdictsIn(one)][0];
    if (b) return byLine.set(i + 1, { id: b[0], verdict: b[1].verdict, words: b[1].words });
    const c = [...FC.verdictsIn(one)][0];
    if (c) return byLine.set(i + 1, { id: c[0], verdict: c[1].verdict, words: c[1].words });
    if (report.shape !== "lead") {
      const w = BOARD.parseWalk(raw)[0];
      if (w) byLine.set(i + 1, { id: w.check, verdict: w.verdict, words: w.words });
    }
  });
  const rows = [...byLine.entries()].sort((a, b) => a[0] - b[0]).map(([line, r]) => ({ line, ...r })).filter(r => RANK[r.verdict]);
  const counts = { pass: 0, partly: 0, fail: 0 };
  for (const r of rows) counts[r.verdict.toLowerCase()]++;
  const verdict = counts.fail ? "FAIL" : counts.partly ? "PARTLY" : counts.pass ? "PASS" : null;
  // Lead fails keep the lead's order (tier, repeats first); everything else keeps the report's.
  const fails = rows.filter(r => r.verdict === "FAIL").sort((a, b) => (a.tier || 9) - (b.tier || 9) || a.line - b.line)
    .concat(rows.filter(r => r.verdict === "PARTLY"))
    .map(r => ({ id: r.id, verdict: r.verdict, words: String(r.words || "").slice(0, 300) }));
  return { date: report.date, shape: report.shape, verdict, counts, fails };
}

// ── The table ────────────────────────────────────────────────────────────────
function ensureTable(run) {
  if (!ensureTable.p) ensureTable.p = (async () => {
    await run(`CREATE TABLE IF NOT EXISTS fleet_verdicts (
      id TEXT PRIMARY KEY, seq BIGSERIAL, commit_sha TEXT NOT NULL CHECK (commit_sha ~ '^[0-9a-f]{40}$'),
      posted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), verdict TEXT NOT NULL CHECK (verdict IN ('PASS','PARTLY','FAIL')),
      pass_count INT NOT NULL, partly_count INT NOT NULL, fail_count INT NOT NULL, top_fails JSONB NOT NULL,
      report_date TEXT, file_name TEXT NOT NULL, report_sha256 TEXT NOT NULL, report TEXT NOT NULL,
      created_by TEXT NOT NULL, created_by_name TEXT NOT NULL, UNIQUE (commit_sha, report_sha256))`, []);
    await run(`CREATE INDEX IF NOT EXISTS fleet_verdicts_commit ON fleet_verdicts (commit_sha, seq DESC)`, []);
    // Append-only: a verdict, once kept, is never edited or removed by anyone.
    await run(`CREATE OR REPLACE FUNCTION fleet_verdicts_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'fleet_verdicts is append-only'; END $$`, []);
    await run(`DROP TRIGGER IF EXISTS fleet_verdicts_append_only ON fleet_verdicts`, []);
    await run(`CREATE TRIGGER fleet_verdicts_append_only BEFORE UPDATE OR DELETE ON fleet_verdicts
      FOR EACH ROW EXECUTE FUNCTION fleet_verdicts_append_only()`, []);
  })().catch(e => { ensureTable.p = null; throw e; });
  return ensureTable.p;
}

const missingTable = e => e && (e.code === "42P01" || /fleet_verdicts.*does not exist/.test(e.message));
const rowOut = r => r && ({ id: r.id, commit: r.commit_sha, postedAt: new Date(r.posted_at).toISOString(), verdict: r.verdict,
  counts: { pass: r.pass_count, partly: r.partly_count, fail: r.fail_count }, topFails: (r.top_fails || []).slice(0, 5),
  failCount: (r.top_fails || []).length, date: r.report_date, file: r.file_name, by: r.created_by_name });

// The newest verdict on one commit, or null. A read never makes the table.
async function latestFor(query, commit) {
  if (!SHA.test(String(commit || ""))) return null;
  const rows = await query(`SELECT * FROM fleet_verdicts WHERE commit_sha = ? ORDER BY seq DESC LIMIT 1`, [commit])
    .catch(e => { if (missingTable(e)) return []; throw e; });
  return rows.length ? rowOut(rows[0]) : null;
}
async function reportOf(query, id) {
  const rows = await query(`SELECT id, commit_sha, file_name, report, posted_at, created_by_name FROM fleet_verdicts WHERE id = ?`, [String(id || "")])
    .catch(e => { if (missingTable(e)) return []; throw e; });
  return rows[0] || null;
}

// ── The one way a report lands ───────────────────────────────────────────────
// by: { id, name } (a user, or FLEET_ACTOR). Answers { status, body }.
async function record({ query, run, text, fileName, commit, by }) {
  const sha = String(commit || "").trim().toLowerCase();
  if (!SHA.test(sha)) return { status: 400, body: { error: "bad_commit", message: "Name the full 40-character commit this report walked." } };
  let base;
  try { base = BOARD.readBoard(); } catch (e) { return { status: 500, body: { error: "board", message: `The board file could not be read: ${e.message}` } }; }
  const imports = await IMPORTS.readImports(query);
  const p = IMPORTS.preview(base, imports, { text, fileName });
  if (p.error) return { status: 400, body: p };
  const s = summarize(text, p.file);
  if (!s.verdict) return { status: 400, body: { error: "no_verdict", message: "No PASS, PARTLY or FAIL line was found in that report.", unread: p.unread } };
  const actorId = String(by && by.id || "").slice(0, 120), actorName = String(by && by.name || "").slice(0, 120);
  if (!actorId || !actorName) throw new Error("record() needs who posted the report");
  await IMPORTS.ensureTable(run);
  await ensureTable(run);
  const importId = "opi_" + crypto.randomBytes(9).toString("hex");
  // ON CONFLICT: the same text again (or two at once) feeds the board once.
  if (!p.duplicate) await run(`INSERT INTO ops_imports (id, shape, report_date, file_name, sha256, body, created_at, created_by, created_by_name)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (sha256) DO NOTHING`,
    [importId, p.shape, p.date, p.file, p.sha, String(text), new Date().toISOString(), actorId, actorName]);
  const id = "fvd_" + crypto.randomBytes(10).toString("hex");
  const added = await run(`INSERT INTO fleet_verdicts (id, commit_sha, verdict, pass_count, partly_count, fail_count, top_fails, report_date, file_name,
             report_sha256, report, created_by, created_by_name) VALUES (?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (commit_sha, report_sha256) DO NOTHING`,
    [id, sha, s.verdict, s.counts.pass, s.counts.partly, s.counts.fail, JSON.stringify(s.fails.slice(0, TOP_KEPT)), p.date, p.file, p.sha, String(text), actorId, actorName]);
  const unchanged = !!added && added.changes === 0;
  return { status: unchanged ? 200 : 201, body: { id: unchanged ? null : id, unchanged, commit: sha, date: p.date, file: p.file, shape: p.shape,
    verdict: s.verdict, counts: s.counts, fails: s.fails, unread: p.unread, changes: p.changes, duplicate: p.duplicate, items: p.items, gate: p.gate } };
}

// ── The Ship rule: a ship on a commit with no verdict, or a FAIL, takes a typed reason ──
const REASON_MIN = 10, REASON_MAX = 300;
function reasonNeeded(verdict, commit) {
  const c = String(commit || "").slice(0, 7);
  if (!verdict) return { kind: "not_walked", says: `Not walked yet: the fleet has posted no verdict on ${c}.`, fails: [] };
  if (verdict.verdict === "FAIL") return { kind: "fail", says: `The fleet's verdict on ${c} is FAIL (${verdict.counts.fail} fail${verdict.counts.fail === 1 ? "" : "s"}).`, fails: verdict.topFails || [] };
  return null;
}
// null when the press may go, else the refusal. The reason is one line, 10 to 300 characters.
function reasonRefusal(need, reason) {
  if (!need) return null;
  const r = String(reason == null ? "" : reason);
  if (/[\r\n]/.test(r) || r.trim().length < REASON_MIN || r.trim().length > REASON_MAX)
    return { error: "needs_reason", need, message: `${need.says} Say in one line (${REASON_MIN} to ${REASON_MAX} characters) why it ships anyway.` };
  return null;
}

module.exports = { KEY_ENV, FLEET_ACTOR, keyOk, summarize, ensureTable, latestFor, reportOf, record, reasonNeeded, reasonRefusal, REASON_MIN, REASON_MAX };
