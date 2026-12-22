// server/imports/migrations/routes.js · MIGRATE-1. THE VERIFICATION SHEET'S ROUTES.
//
//   GET   /migrations                              each move, its state and its signed copies; and the imports that look like
//                                                  one move and aren't in one yet (a suggestion: nothing is written)
//   POST  /migrations                              start one from imports she chose
//   GET   /migrations/:id                          the sheet
//   PATCH /migrations/:id                          its imports, its name, the old system
//   PUT   /migrations/:id/reports                  which of her old system's reports stand on it, and what each counts
//   PUT   /migrations/:id/signers                  who may sign besides an admin (an admin names them)
//   POST  /migrations/:id/sign                     typed name and title: the sheet she read becomes a PDF that never changes
//   GET   /migrations/:id/signatures/:sid/pdf      that PDF
"use strict";
const express = require("express");
const { newId } = require("../../shared/newId");
const M = require("./model");
const C = require("../../org/migrationReads");
const G = require("./signed");
const W = require("./words");

const routers = { r1: express.Router() };
const SUGGEST_DAYS = 60;

function mount(ctx) {
  const { query, run, withTransaction, wrap, requireAuth, checkWriteAccess, actor } = ctx;
  const app = routers.r1;
  const no = (res, status, error, message) => res.status(status).json({ error, message, sentence: message });
  const maySign = (req, L) => req.user.role === "admin" || L.signers.some(s => s.user_id === req.user.userId);
  const orgTzName = L => L.org.timezone || "America/New_York";

  // The sheet for a reader: the figures, the signed copies, and whether anything moved since the last one.
  function view(req, L) {
    const sheet = M.buildSheet(L), tz = orgTzName(L), last = L.signatures[0] || null, change = last ? G.changedSince(last, L) : null;
    // FIX-77, FIX-83: signed and frozen while what she signed still reads the same: the files, the reports, what each counts, and
    // the totals. A gift edited since is listed under the sheet and changes none of them.
    const files = !last || G.sameFiles(last, L), changed = !!last && !(files && (L.asBrought === false || G.sameTotals(last, sheet)));
    const gone = last ? L.undone.filter(u => new Date(u.at) > new Date(last.signed_at)).map(u => u.fileName) : [];
    const working = sheet.state, state = last && !changed && working !== "importing" ? "signed" : working, n = change ? change.edited.length + change.removed.length + change.added.length : 0;
    const imp = sheet.sections[0].lines.find(l => l.key === sheet.importLine);
    return { ...sheet, working, state, frozen: state === "signed", stateWords: changed ? `Changed since signed on ${W.day(last.signed_at, tz)}` : W.STATES[state], headline: W.headline(sheet), diffSentence: W.DIFF_SENTENCE, stateKey: G.readKey(L, sheet), changed,
      ...(n ? { changedGifts: n, changedSource: { key: "migration-gifts", params: { migration: sheet.id, line: last.id, part: "changed_since" } } } : {}),
      ...(changed ? { changedSentence: W.changedSentence({ files, gone }) } : {}),
      signatures: L.signatures.map(s => ({ id: s.id, name: s.signer_name, title: s.signer_title, at: s.signed_at, on: W.dayYear(s.signed_at, tz), pdfSha256: s.pdf_sha256 })),
      signedOff: last ? { id: last.id, name: last.signer_name, title: last.signer_title, by: last.created_by_name, at: last.signed_at, on: W.dayYear(last.signed_at, tz), stamp: W.stamp(last.signed_at, tz),
        notSigned: (Array.isArray(last.not_signed) ? last.not_signed : []).map(l => ({ key: l.key, label: l.label })) } : null,
      signers: L.signers.map(s => ({ userId: s.user_id, name: s.name || s.email })),
      canSign: maySign(req, L), canEdit: ["admin", "staff"].includes(req.user.role), canName: req.user.role === "admin",
      signBlocked: sheet.state === "importing" ? (sheet.staged ? "An import in this move isn't live yet. Make it live, then sign." : sheet.runs.length ? "An import is still running. Sign when it has finished." : "Add an import to this move first.")
        : imp && !imp.sign.ok ? W.cantSignImport(imp) : null };
  }
  const short = v => ({ id: v.id, name: v.name, systemLabel: v.systemLabel, state: v.state, stateWords: v.stateWords, headline: v.headline, changed: v.changed, runs: v.runs.map(r => ({ id: r.id, fileName: r.fileName })), signatures: v.signatures });

  // The imports that could be in a move: still in Steward, and a file (never a connected giving source).
  const free = orgId => query(`SELECT i.id, i.name, i.source_filename, i.committed_at, i.gifts_created, i.donors_created, i.migration_source, i.summary_json->>'fromSystem' AS system
      FROM imports i WHERE i.org_id = ? AND i.reversed_at IS NULL AND i.archived_at IS NULL AND COALESCE(i.shape, '') <> 'source'
       AND NOT EXISTS (SELECT 1 FROM migration_runs r WHERE r.org_id = i.org_id AND r.import_id = i.id) ORDER BY i.committed_at, i.id`, [orgId]);
  const systemOf = r => { const t = `${r.system || ""} ${r.migration_source || ""} ${r.source_filename || ""}`.toLowerCase();
    const S = require("../../reports/oldReports").SYSTEMS; return Object.keys(S).find(k => S[k].names.some(re => re.test(t))) || "spreadsheet"; };

  // One suggestion a system: its imports, each within sixty days of the one before. A file no system claims joins the
  // move its neighbours are in (a pledges list beside a DonorPerfect export).
  function suggestions(rows, moves) {
    const out = [];
    for (const r of rows) {
      const system = systemOf(r), at = new Date(r.committed_at).getTime();
      let g = [...out].reverse().find(x => (x.system === system || system === "spreadsheet" || x.system === "spreadsheet") && at - x.last < SUGGEST_DAYS * 864e5);
      if (!g) { g = { system, last: at, imports: [], gifts: 0 }; out.push(g); }
      if (g.system === "spreadsheet") g.system = system;
      g.last = at; g.gifts += Number(r.gifts_created) || 0;
      g.imports.push({ id: r.id, fileName: r.source_filename || r.name, on: r.committed_at });
    }
    return out.filter(g => g.gifts > 0).map(({ last, gifts, ...g }) => { const into = moves.find(m => m.system === g.system);
      return { ...g, systemLabel: M.systemLabel(g.system), ...(into ? { into: { id: into.id, name: into.name } } : {}) }; });
  }

  app.get("/migrations", requireAuth, wrap(async (req, res) => {
    const moves = await query("SELECT id, system, name FROM migrations WHERE org_id = ? ORDER BY created_at DESC, id", [req.user.orgId]);
    const views = [];
    for (const m of moves) { const L = await M.loadMigration(query, req.user.orgId, m.id); if (L) views.push(short(view(req, L))); }
    res.json({ migrations: views, suggestions: suggestions(await free(req.user.orgId), moves) });
  }));

  // the imports she may put in a move, each checked against this org; null names one that isn't hers
  async function cleanImports(orgId, ids, own) {
    const want = [...new Set((Array.isArray(ids) ? ids : []).map(String))].slice(0, 50);
    const rows = want.length ? await query(`SELECT i.id, r.migration_id FROM imports i LEFT JOIN migration_runs r ON r.org_id = i.org_id AND r.import_id = i.id WHERE i.org_id = ? AND i.id = ANY(?::text[])`, [orgId, want]) : [];
    if (rows.length !== want.length) return { error: "That import isn't in Steward any more. Reload the page." };
    if (rows.some(r => r.migration_id && r.migration_id !== own)) return { error: "One of those imports is already in another move. Take it out of that one first." };
    return { ids: want };
  }
  async function setRuns(c, orgId, id, ids, who) {
    await c.query("DELETE FROM migration_runs WHERE org_id = $1 AND migration_id = $2 AND NOT (import_id = ANY($3::text[]))", [orgId, id, ids]);
    await c.query(`INSERT INTO migration_runs (org_id, migration_id, import_id, created_by, created_by_name) SELECT $1, $2, x, $4, $5 FROM unnest($3::text[]) AS x ON CONFLICT DO NOTHING`, [orgId, id, ids, who.id, who.name]);
  }
  const systemIn = v => (require("../../reports/oldReports").SYSTEMS[v] ? v : "spreadsheet");

  app.post("/migrations", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId, b = req.body || {}, who = actor(req), c = await cleanImports(orgId, b.importIds, null);
    if (c.error) return no(res, 409, "import_taken", c.error);
    if (!c.ids.length) return no(res, 400, "no_imports", "Choose the imports that were part of this move.");
    const id = newId("mig"), system = systemIn(b.system), name = String(b.name || "").trim().slice(0, 120) || (system === "spreadsheet" ? "Move to Steward" : `Move from ${M.systemLabel(system)}`);
    await withTransaction(async t => {
      await t.query("INSERT INTO migrations (id, org_id, system, name, created_by, created_by_name) VALUES ($1,$2,$3,$4,$5,$6)", [id, orgId, system, name, who.id, who.name]);
      await setRuns(t, orgId, id, c.ids, who);
    });
    res.status(201).json({ id });
  }));

  // loads the caller's own migration, or answers 404
  const own = async (req, res) => { const L = await M.loadMigration(query, req.user.orgId, req.params.id); if (!L) no(res, 404, "not_found", "That move isn't here. It may belong to another organization."); return L; };
  const answer = async (req, res) => { const L = await own(req, res); if (L) res.json(view(req, L)); };

  app.get("/migrations/:id", requireAuth, wrap(async (req, res) => {
    const L = await own(req, res); if (!L) return;
    const orgId = req.user.orgId, v = view(req, L);
    const [rest, sheets, users] = await Promise.all([free(orgId),
      C.oldReportsOf(query, orgId),
      v.canName ? C.staffOf(query, orgId) : []]);
    res.json({ ...v, otherImports: rest.map(r => ({ id: r.id, fileName: r.source_filename || r.name, on: r.committed_at })),
      otherReports: sheets.filter(s => !L.reports.some(r => r.id === s.id)).map(s => ({ id: s.id, title: s.title || s.file_name, fileName: s.file_name })),
      people: users.filter(u => u.role !== "admin" && u.role !== "volunteer_coordinator" && u.sees !== "assigned").map(u => ({ userId: u.id, name: u.name || u.email })) });
  }));

  app.patch("/migrations/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const L = await own(req, res); if (!L) return;
    const orgId = req.user.orgId, b = req.body || {}, who = actor(req); let ids = null;
    if (b.importIds !== undefined) { const c = await cleanImports(orgId, b.importIds, L.m.id); if (c.error) return no(res, 409, "import_taken", c.error); ids = c.ids; }
    const name = b.name === undefined ? L.m.name : String(b.name || "").trim().slice(0, 120) || L.m.name, system = b.system === undefined ? L.m.system : systemIn(b.system);
    await withTransaction(async t => {
      await t.query("UPDATE migrations SET name=$3, system=$4, updated_at=NOW(), updated_by=$5, updated_by_name=$6 WHERE id=$1 AND org_id=$2", [L.m.id, orgId, name, system, who.id, who.name]);
      if (ids) await setRuns(t, orgId, L.m.id, ids, who);
    });
    await answer(req, res);
  }));

  app.put("/migrations/:id/reports", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const L = await own(req, res); if (!L) return;
    const orgId = req.user.orgId, who = actor(req), { COUNTS } = require("../../../shared/numbers/migrationSheet"), want = new Map();
    for (const r of (Array.isArray((req.body || {}).reports) ? req.body.reports : []).slice(0, 20)) if (r && r.id) want.set(String(r.id), Object.fromEntries(Object.keys(COUNTS).filter(k => r.counts && typeof r.counts[k] === "boolean").map(k => [k, r.counts[k]])));
    const ids = [...want.keys()], found = ids.length ? await C.oldReportsOf(query, orgId, ids) : [];
    if (found.some(u => u.sees === "assigned")) return no(res, 400, "cannot_open", "Someone you named sees only the people assigned to them, so they can't open this sheet.");
    if (found.length !== ids.length) return no(res, 404, "no_report", "That report isn't in Steward any more. Add it again.");
    await withTransaction(async t => {
      await t.query("DELETE FROM migration_reports WHERE org_id=$1 AND migration_id=$2 AND NOT (sheet_id = ANY($3::text[]))", [orgId, L.m.id, ids]);
      await t.query(`INSERT INTO migration_reports (org_id, migration_id, sheet_id, counts, created_by, created_by_name) SELECT $1, $2, x.id, x.counts::jsonb, $5, $6 FROM unnest($3::text[], $4::text[]) AS x(id, counts)
        ON CONFLICT (migration_id, sheet_id) DO UPDATE SET counts = EXCLUDED.counts`, [orgId, L.m.id, ids, ids.map(i => JSON.stringify(want.get(i))), who.id, who.name]);
    });
    await answer(req, res);
  }));

  app.put("/migrations/:id/signers", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    if (req.user.role !== "admin") return no(res, 403, "admin_only", "An admin names who can sign this sheet.");
    const L = await own(req, res); if (!L) return;
    const orgId = req.user.orgId, who = actor(req), ids = [...new Set((Array.isArray((req.body || {}).userIds) ? req.body.userIds : []).map(String))].slice(0, 50);
    const found = ids.length ? await C.staffOf(query, orgId, ids) : [];
    if (found.length !== ids.length) return no(res, 404, "no_user", "That person isn't on your team.");
    await withTransaction(async t => {
      await t.query("DELETE FROM migration_signers WHERE org_id=$1 AND migration_id=$2 AND NOT (user_id = ANY($3::text[]))", [orgId, L.m.id, ids]);
      await t.query("INSERT INTO migration_signers (org_id, migration_id, user_id, created_by, created_by_name) SELECT $1, $2, x, $4, $5 FROM unnest($3::text[]) AS x ON CONFLICT DO NOTHING", [orgId, L.m.id, ids, who.id, who.name]);
    });
    await answer(req, res);
  }));

  app.post("/migrations/:id/sign", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const L = await own(req, res); if (!L) return;
    const b = req.body || {}, name = String(b.name || "").trim().slice(0, 120), title = String(b.title || "").trim().slice(0, 120), v = view(req, L), who = actor(req);
    if (!v.canSign) return no(res, 403, "not_named", "An admin signs this sheet, or names someone who can. Ask an admin to name you.");
    if (v.signBlocked) return no(res, 409, "not_ready", v.signBlocked);
    if (!name || !title) return no(res, 400, "name_and_title", "Type your name and your title to sign.");
    // she signs the sheet she read: one that moved under her is shown again, never signed unseen
    if (b.stateKey !== v.stateKey) return no(res, 409, "sheet_moved", "Something in this move changed while you were reading. Read the sheet again, then sign.");
    const sig = await storeSignature({ run }, { L, sheet: v, name, title, who, buildSha: ctx.buildSha });
    if (req.audit) req.audit.summary(`Signed off the verification sheet for ${L.m.name}${v.notSigned.length ? `, ${v.notSigned.length} ${v.notSigned.length === 1 ? "line" : "lines"} not signed` : ""}`);
    res.status(201).json({ id: sig.id });
  }));

  app.get("/migrations/:id/signatures/:sid/pdf", requireAuth, wrap(async (req, res) => {
    const [s] = await query("SELECT pdf, pdf_sha256, signed_at FROM migration_signatures WHERE id = ? AND migration_id = ? AND org_id = ?", [req.params.sid, req.params.id, req.user.orgId]);
    if (!s) return no(res, 404, "not_found", "That signed sheet isn't here.");
    res.set({ "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="verification-sheet-${new Date(s.signed_at).toISOString().slice(0, 10)}.pdf"`, "X-Content-SHA256": s.pdf_sha256, "Cache-Control": "private, no-store" });
    res.send(s.pdf);
  }));
}

// The signed row: the sheet with no donor's name, its PDF, and each gift's state. The demo seed writes through here too.
async function storeSignature({ run }, { L, sheet, name, title, who, at = new Date(), buildSha = null }) {
  const paper = G.forPaper(sheet), sig = { id: newId("msg"), signer_name: name, signer_title: title, signed_at: at.toISOString(), state_key: G.stateKey(L),
    build_sha: buildSha || "not recorded" };
  const pdf = await require("./sheetPdf").render({ sheet: paper, sig, tz: L.org.timezone || "America/New_York" });
  await run(`INSERT INTO migration_signatures (id, org_id, migration_id, signer_name, signer_title, signed_at, sheet, state_key, gift_state, pdf, pdf_sha256, build_sha, created_by, created_by_name)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [sig.id, L.m.org_id, L.m.id, name, title, sig.signed_at, JSON.stringify({ sections: paper.sections, headline: paper.headline, cantSee: paper.cantSee, notSigned: paper.notSigned, asBrought: paper.asBrought !== false }), sig.state_key, G.stateText(G.giftState(L)), pdf, G.sha(pdf), sig.build_sha, who.id, who.name]);
  return sig;
}

module.exports = { routers, mount, storeSignature };
