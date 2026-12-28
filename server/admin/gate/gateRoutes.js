// GATE-1 items 3 and 4 · /ops's "Invariant changes" and "Fleet verdicts" (super-admins only).
//
//   GET  /ops/fleet-verdicts     each build the uploaded reports name, newest verdict first: its own
//                                verdict (PASS, PARTLY, FAIL), its <BRIEF>-F<n> checks and their states,
//                                and whether it is done (every check verified). A report uploaded at
//                                any hour shows here at once (verification.recentBuilds).
//   GET  /ops/invariants         every open PR that edits docs/INVARIANTS.md: the sentences it changes
//                                (the old words and the new), its `invariants/approved` status, and
//                                whether the person looking may decide (canDecide, and why not)
//   POST /ops/invariants/decide  { pr, sha, decision: "approve" | "decline" } sets `invariants/approved`
//                                on that exact commit: success on approve, failure on decline
//
// Behind GET /ops's door (opsOnly: 404 to anyone who is not a live super-admin). Deciding takes one
// more thing: the person's own sign-in email is the approver's, read live from the users row. That is
// OPS_APPROVER_EMAIL, or FOUNDER_EMAIL when it isn't set (FOUNDER_EMAIL is also the sending address, so
// it can't follow the account Jonathan signs in with). No build sets the status itself: this route is the one writer of `success`, the workflow
// (.github/workflows/invariants.yml) only ever sets pending, and a new push to the PR is a new commit,
// so it waits for a new decision. Each decision is one row in invariant_decisions (append-only to this
// code, actor stamped) and, through the audit middleware, one audit row.
"use strict";
const crypto = require("crypto");
const SHIP = require("../shipSources");
const INV = require("./invariants");
const VERIFY = require("./verification");

const FILE = "docs/INVARIANTS.md";
const CONTEXT = "invariants/approved";
const decisionToken = () => process.env.OPS_INVARIANTS_TOKEN || process.env.OPS_SHIP_TOKEN || "";
const approverEmail = (env = process.env) => [env.OPS_APPROVER_EMAIL, env.FOUNDER_EMAIL].map(v => String(v || "").trim().toLowerCase()).find(Boolean) || "";

// FIX-128 item 4: which setting to change, by name. Never its value, whole or in part.
const notApprover = (env = process.env) => String(env.OPS_APPROVER_EMAIL || "").trim()
  ? "Your sign-in email doesn't match OPS_APPROVER_EMAIL, the Railway setting that says who approves. Sign in with that account, or change the setting to the email you use here."
  : "OPS_APPROVER_EMAIL isn't set, so FOUNDER_EMAIL decides who approves, and your sign-in email doesn't match it. Set OPS_APPROVER_EMAIL in Railway to the email you use here.";

let _table = null;
function ensureTable(run) {
  if (!_table) _table = run(`CREATE TABLE IF NOT EXISTS invariant_decisions (id TEXT PRIMARY KEY, pr INTEGER NOT NULL, sha TEXT NOT NULL,
      decision TEXT NOT NULL CHECK (decision IN ('approve','decline')), changes JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), created_by TEXT NOT NULL, created_by_name TEXT NOT NULL)`, [])
    .catch(e => { _table = null; throw e; });
  return _table;
}

async function fileAt(ref) {
  try {
    const f = await SHIP.gh(`/repos/${SHIP.REPO()}/contents/${FILE}?ref=${encodeURIComponent(ref)}`);
    return f && f.content ? Buffer.from(f.content, "base64").toString("utf8") : "";
  } catch (e) { if (e.status === 404) return ""; throw e; }
}

// One open PR that edits the list, read now: its sentences before and after, and its status.
async function readPr(pr) {
  const files = await SHIP.gh(`/repos/${SHIP.REPO()}/pulls/${pr.number}/files?per_page=100`);
  if (!(files || []).some(f => f.filename === FILE)) return null;
  const [before, after] = await Promise.all([fileAt(pr.base.sha), fileAt(pr.head.sha)]);
  const s = await SHIP.gh(`/repos/${SHIP.REPO()}/commits/${pr.head.sha}/status`).catch(() => ({ statuses: [] }));
  const st = (s.statuses || []).find(x => x.context === CONTEXT) || null;
  return { number: pr.number, title: pr.title, url: pr.html_url, sha: pr.head.sha, author: (pr.user && pr.user.login) || null,
    newList: !before, changes: INV.diffDocs(before, after),
    status: st ? { state: st.state, says: st.description || null } : { state: null, says: null } };
}

async function mayDecide(query, req) {
  const approver = approverEmail();
  if (!approver) return { ok: false, why: "OPS_APPROVER_EMAIL is not set on this service (nor FOUNDER_EMAIL), so nobody can approve a sentence (docs/needs-jonathan/GATE-1.md)." };
  const [u] = await query("SELECT email FROM users WHERE id = ?", [req.user.userId]);
  if (!u || String(u.email || "").trim().toLowerCase() !== approver) return { ok: false, why: notApprover() };
  if (!decisionToken()) return { ok: false, why: "OPS_SHIP_TOKEN (or OPS_INVARIANTS_TOKEN) is not set, so the decision can't reach GitHub (docs/needs-jonathan/GATE-1.md)." };
  return { ok: true, why: null };
}

function mount(app, { query, run, wrap, opsOnly, opsLimiter }) {
  app.get("/ops/fleet-verdicts", opsLimiter, opsOnly, wrap(async (req, res) => {
    try { res.json({ ok: true, builds: await VERIFY.recentBuilds({ query }) }); }
    catch (e) { res.json({ ok: false, error: e instanceof SHIP.SourceError ? e.message : "The fleet's verdicts could not be read.", builds: [] }); }
  }));

  app.get("/ops/invariants", opsLimiter, opsOnly, wrap(async (req, res) => {
    const may = await mayDecide(query, req);
    try {
      const prs = await SHIP.gh(`/repos/${SHIP.REPO()}/pulls?state=open&per_page=50`);
      const rows = [];
      for (const pr of prs || []) { const r = await readPr(pr); if (r) rows.push(r); }
      res.json({ ok: true, prs: rows, canDecide: may.ok, cannotDecide: may.why });
    } catch (e) {
      res.json({ ok: false, error: e instanceof SHIP.SourceError ? e.message : "The pull requests could not be read.", prs: [], canDecide: may.ok, cannotDecide: may.why });
    }
  }));

  app.post("/ops/invariants/decide", opsLimiter, opsOnly, wrap(async (req, res) => {
    const b = req.body || {};
    const number = Number(b.pr), sha = String(b.sha || "").trim().toLowerCase(), decision = String(b.decision || "");
    if (!Number.isInteger(number) || number <= 0 || !SHIP.SHA.test(sha) || !["approve", "decline"].includes(decision))
      return res.status(400).json({ error: "bad_request", message: "Name the pull request, its commit, and approve or decline." });
    const may = await mayDecide(query, req);
    if (!may.ok) return res.status(403).json({ error: "not_jonathan", message: may.why });
    let pr;
    try { pr = await SHIP.gh(`/repos/${SHIP.REPO()}/pulls/${number}`); }
    catch (e) { return res.status(502).json({ error: "github", message: e instanceof SHIP.SourceError ? e.message : "GitHub could not be read." }); }
    if (!pr || pr.state !== "open") return res.status(409).json({ error: "closed", message: "That pull request is not open." });
    if (pr.head.sha !== sha) return res.status(409).json({ error: "moved", message: "The pull request has a newer commit since this page loaded. Read its sentences again before deciding." });
    const read = await readPr(pr);
    if (!read) return res.status(409).json({ error: "no_change", message: "That pull request does not edit docs/INVARIANTS.md." });
    const approve = decision === "approve";
    try {
      await SHIP.gh(`/repos/${SHIP.REPO()}/statuses/${sha}`, { method: "POST", token: decisionToken(), body: {
        state: approve ? "success" : "failure", context: CONTEXT,
        description: approve ? "Approved by Jonathan on /ops" : "Declined by Jonathan on /ops: the sentences stay as they are" } });
    } catch (e) { return res.status(502).json({ error: "github", message: e instanceof SHIP.SourceError ? e.message : "GitHub did not take the decision." }); }
    await ensureTable(run);
    const id = "invd_" + crypto.randomBytes(10).toString("hex");
    await run(`INSERT INTO invariant_decisions (id, pr, sha, decision, changes, created_by, created_by_name) VALUES (?, ?, ?, ?, ?::jsonb, ?, ?)`,
      [id, number, sha, decision, JSON.stringify(read.changes), req.user.userId, String(req.user.name || req.user.email || "super-admin").slice(0, 120)]);
    if (req.audit) {
      req.audit.entity("invariant_decision", id, `PR #${number}`);
      req.audit.label(`${approve ? "Approved" : "Declined"} the invariant change in PR #${number} (${read.changes.map(c => `${c.id} ${c.change}`).join(", ") || "no sentence changed"})`.slice(0, 1000));
    }
    res.json({ id, pr: number, sha, decision, message: approve
      ? `Approved. PR #${number} can merge when its checks pass.`
      : `Declined. PR #${number} can't merge with this change; the sentences stay as they are.` });
  }));
}

module.exports = { mount, CONTEXT, FILE, readPr, mayDecide };
