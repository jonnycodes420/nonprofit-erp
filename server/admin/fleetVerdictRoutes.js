// SHIP-2 · THE FLEET'S DOOR, AND THE FULL REPORT BEHIND THE SHIP CARD.
//
//   POST /ops/walk-results         { commit, report, fileName? }  the fleet posts a walk report for
//                                  the commit it walked. Authorization: Bearer <fleet key>. The key's
//                                  SHA-256 is FLEET_WALK_KEY_SHA256; a wrong, missing or unset key is a
//                                  plain 401 and writes nothing. The key opens this route and no other:
//                                  it is not a session, an API key or a token any other door reads.
//                                  Lands through fleetVerdicts.record, the same function as /ops's
//                                  "Import a walk report", stamped system:fleet.
//   GET  /ops/walk-results/:id     the full report behind a verdict (super-admins only, 404 to anyone else)
//   GET  /fleet/staging-commit     { commit, env } the commit staging serves, for /fleet/report's prefill. Prod's
//                                  /ops is where Ship is pressed, so the fleet posts to prod's API about staging's
//                                  commit; staging's /health already says this publicly. Where STAGING_API_URL is
//                                  unset (staging itself, a laptop) it answers this server's own commit.
//
// Rate-limited per IP before the key is read. Nothing here sends, and nothing here reads donor data.
"use strict";
const FV = require("./fleetVerdicts");
const SHIP = require("./shipSources");
const { rateLimit } = require("../auth/rateLimitStore");

// A walk posts a handful of times a night; a guesser gets 20 tries in 15 minutes.
const fleetLimiter = rateLimit("fleetWalkLimiter", {
  windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false,
  skip: () => process.env.TEST_MODE === "1" || process.env.DISABLE_RATE_LIMIT === "1",
});

// A date for a pasted report that names none: today in New York (the walk's own clock).
const todayET = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

// The date a report names in its first heading, ISO or written out ("Dec 17, 2026"), or null.
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function dateIn(text) {
  const head = (String(text).split(/\r?\n/).find(l => /^\s*#/.test(l)) || "");
  const iso = /(\d{4}-\d{2}-\d{2})/.exec(head);
  if (iso) return iso[1];
  const m = /\b([A-Z][a-z]{2,8})\.? (\d{1,2}),? (\d{4})\b/.exec(head);
  const mo = m ? MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) : -1;
  return mo >= 0 && Number(m[2]) <= 31 ? `${m[3]}-${String(mo + 1).padStart(2, "0")}-${String(m[2]).padStart(2, "0")}` : null;
}

let warned = false;
let stagingSeen = null;   // { at, body }: one read of staging a minute is plenty for a prefill
function mount(app, { query, run, wrap, opsOnly, opsLimiter, buildSha }) {
  const ownSha = () => (typeof buildSha === "function" ? buildSha() : buildSha) || null;
  app.get("/fleet/staging-commit", opsLimiter, wrap(async (req, res) => {
    if (!process.env.STAGING_API_URL) return res.json({ commit: ownSha(), env: process.env.STEWARD_ENV === "staging" ? "staging" : "here" });
    if (!stagingSeen || Date.now() - stagingSeen.at > 60000) {
      const st = await SHIP.readStaging().catch(() => ({}));
      stagingSeen = { at: Date.now(), body: { commit: st.web || null, env: st.env === "staging" ? "staging" : null } };
    }
    res.json(stagingSeen.body);
  }));

  app.post("/ops/walk-results", fleetLimiter, wrap(async (req, res) => {
    // Kept in fleet_verdicts (append-only, created_by system:fleet); there is no org to file an audit row under.
    if (req.audit) req.audit.skip("a fleet verdict is kept in fleet_verdicts");
    if (!FV.keyOk(req.headers.authorization, process.env[FV.KEY_ENV])) {
      if (!process.env[FV.KEY_ENV] && !warned) { warned = true; console.warn(`[fleet] ${FV.KEY_ENV} is not set, so every walk report is refused (docs/needs-jonathan/SHIP-2.md).`); }
      return res.status(401).json({ error: "unauthorized", message: "The fleet key is wrong or missing." });
    }
    const b = req.body || {};
    const text = typeof b.report === "string" ? b.report : "";
    let fileName = String(b.fileName || "").split(/[\\/]/).pop().slice(0, 120);
    if (!fileName) fileName = `fleet-report-${dateIn(text) || todayET()}.md`;
    const r = await FV.record({ query, run, text, fileName, commit: b.commit, by: FV.FLEET_ACTOR });
    res.status(r.status).json(r.body);
  }));

  app.get("/ops/walk-results/:id", opsLimiter, opsOnly, wrap(async (req, res) => {
    const r = await FV.reportOf(query, req.params.id);
    if (!r) return res.status(404).json({ error: "not_found" });
    res.json({ id: r.id, commit: r.commit_sha, file: r.file_name, postedAt: new Date(r.posted_at).toISOString(), by: r.created_by_name, report: r.report });
  }));
}

module.exports = { mount, fleetLimiter, dateIn };
