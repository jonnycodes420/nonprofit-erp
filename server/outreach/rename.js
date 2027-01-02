// server/outreach/rename.js · POLISH-8 (W-1109-Fundraising-16X). RENAME IN PLACE.
//
// "General appeal" was two drafts, two templates and two Reports filter entries,
// with nothing to tell them apart. Every list with two rows of one name now
// shows a disambiguator (shared/dupeNames.js) and a Rename beside it. A rename
// is the name only: it never touches a campaign's words, status or approval
// (PUT /campaigns/:id rewrites subject and body and refuses a sent campaign),
// so a sent campaign can be renamed too.
//
//   POST /campaigns/:id/rename        { name }
//   POST /email-templates/:id/rename  { name }
// The audit row is middleware/auditTrail.js's; this names the entity and hands it
// the name before and after ("Renamed the campaign "A" to "B".", FIX-121).
"use strict";
const express = require("express");
const BY_NAME = require("../money/campaignByName");

const routers = { r1: express.Router() };
const MAX = 200;
const TABLES = { "campaigns": { table: "campaigns", entity: "campaign" }, "email-templates": { table: "email_templates", entity: "email_template" } };

function cleanName(v) {
  const s = String(v == null ? "" : v).replace(/\s+/g, " ").trim();
  return s && s.length <= MAX ? s : null;
}

function mount(ctx) {
  const { query, requireAuth, checkWriteAccess, wrap } = ctx;
  const { run, withAmbientTransaction } = require("../../db");
  const app = routers.r1;
  const gate = checkWriteAccess || ((req, res, next) => next());
  for (const [path, t] of Object.entries(TABLES)) {
    app.post(`/${path}/:id/rename`, requireAuth, gate, wrap(async (req, res) => {
      const name = cleanName(req.body && req.body.name);
      if (!name) return res.status(400).json({ error: "bad_name", sentence: `Give it a name of 1 to ${MAX} characters.` });
      // FIX-121: the old name is read, locked, in the statement that replaces it, so two people renaming at once each
      // log the name they really replaced. The same name again changes nothing, and nothing is logged.
      // FIX-124: a campaign's gifts that only say its name are given its ID first, in the same transaction, so none is lost to it.
      const io = { query, run }, org = req.user.orgId;
      const write = () => query(
        `WITH was AS (SELECT id, name FROM ${t.table} WHERE id = ? AND org_id = ? FOR NO KEY UPDATE),
              done AS (UPDATE ${t.table} t SET name = ?, updated_at = NOW() FROM was WHERE t.id = was.id AND was.name IS DISTINCT FROM ? RETURNING t.id)
         SELECT was.id, was.name AS old_name, EXISTS (SELECT 1 FROM done) AS changed FROM was`, [req.params.id, org, name, name]);
      let kept = null;
      const [row] = t.entity !== "campaign" ? await write() : await withAmbientTransaction(async () => {
        kept = await BY_NAME.renamed(io, org, req.params.id, name, write);
        return kept.result;
      });
      if (!row) return res.status(404).json({ error: "not_found" });
      if (!row.changed) return res.json({ id: row.id, name, unchanged: true });
      if (req.audit && req.audit.entity) {
        req.audit.entity(t.entity, row.id, name);
        req.audit.before({ name: row.old_name }); req.audit.after({ name, ...BY_NAME.forLog(kept) });
      }
      res.json({ id: row.id, name, ...(kept && kept.sentence ? { sentence: kept.sentence } : {}) });
    }));
  }
}

module.exports = { routers, mount, cleanName };
