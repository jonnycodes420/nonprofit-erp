// LEAD-IMPORT-1 · "Import a walk report" on /ops (super-admins only).
//
//   POST /ops/imports/preview   { fileName, text }  what the file would add, verify
//                               or reopen, and every line it could not read.
//                               Writes nothing.
//   POST /ops/imports           { fileName, text, commit }  the confirm, through fleetVerdicts.record
//                               (SHIP-2): one ops_imports row and one fleet_verdicts row for the
//                               commit, stamped with who uploaded it. The same file on the same
//                               commit again writes nothing and answers { unchanged: true }.
//
// Behind GET /ops's door: 404 to anyone who is not a live super-admin. The
// file is a walk report or the QA fleet lead's summary; it names checks of the
// demo, never a customer's data.
"use strict";
const BOARD = require("./board");
const IMPORTS = require("./opsImports");
const FV = require("./fleetVerdicts");
const SHIP = require("./shipSources");

function mount(app, { query, run, wrap, opsOnly, opsLimiter }) {
  setImmediate(() => IMPORTS.ensureTable(run).catch(e => console.warn(`[ops] ops_imports could not be made yet: ${e.message}`)));

  const read = async req => {
    const b = req.body || {};
    let base;
    try { base = BOARD.readBoard(); } catch (e) { return { status: 500, body: { error: "board", message: `The board file could not be read: ${e.message}` } }; }
    const imports = await IMPORTS.readImports(query);
    const p = IMPORTS.preview(base, imports, { text: b.text, fileName: b.fileName });
    return p.error ? { status: 400, body: p } : { status: 200, body: p, imports };
  };

  app.post("/ops/imports/preview", opsLimiter, opsOnly, wrap(async (req, res) => {
    const r = await read(req);
    // SHIP-2: the commit staging serves, to prefill the confirm's commit (null when staging can't be read).
    const st = await SHIP.readStaging().catch(() => ({}));
    res.status(r.status).json({ ...r.body, stagingCommit: (st && st.web) || null });
  }));

  // SHIP-2 item 5: the confirm lands through fleetVerdicts.record, the one function the fleet's
  // POST /ops/walk-results also calls: one ops_imports row for the board (the same text twice adds
  // none) and one fleet_verdicts row for the commit it walked, stamped with who uploaded it.
  app.post("/ops/imports", opsLimiter, opsOnly, wrap(async (req, res) => {
    const b = req.body || {};
    const r = await FV.record({ query, run, text: b.text, fileName: b.fileName, commit: b.commit,
      by: { id: req.user.userId, name: req.user.name || req.user.email || "super-admin" } });
    if (r.status === 201 && req.audit) { req.audit.entity("fleet_verdict", r.body.id, r.body.file); req.audit.label(`/ops import ${r.body.file} for ${r.body.commit.slice(0, 7)}: ${r.body.verdict}`); }
    res.status(r.status).json(r.body);
  }));
}

module.exports = { mount };
