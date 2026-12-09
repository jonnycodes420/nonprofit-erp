// server/donors/materialFile.js · HONEST-11 item 4 (fleet: "Profile file names are plain text, not clickable, Delete
// is the only control").
//
// A file uploaded on a person's Files tab is kept as bytes in donor_materials.file_data. The list
// (GET /donors/:id/materials) leaves the bytes out, rightly, so the screen's View button, which opened the bytes it was
// handed, never showed for an upload: a name, a date and Delete. The file now comes from here, fetched with the session
// (client lib/downloadFile.js), so the name opens it:
//   GET /materials/:id/file   the bytes, as an attachment, under the type it was allowed in as (never sniffed)
// The list says which rows hold bytes (`has_file`), so a row with nothing to open (an upload over 1 MB before the
// screen refused those, which kept only its name) says so instead of offering a dead control.
"use strict";

const express = require("express");
const routers = { r1: express.Router() };

// The types an upload may carry (relationships.js MATERIAL_ALLOWED_MIME_TYPES). Anything else is served as bytes.
const SAFE_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/gif", "image/webp", "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/plain", "text/csv"]);
const fileName = n => String(n || "file").replace(/[\r\n"\\]/g, "").slice(0, 180) || "file";

function mount(ctx) {
  const { query, requireAuth, wrap } = ctx;
  routers.r1.get("/materials/:id/file", requireAuth, wrap(async (req, res) => {
    const [m] = await query(`SELECT file_name, file_type, file_data, major_gifts_only FROM donor_materials WHERE id = ? AND org_id = ?`,
      [String(req.params.id), req.user.orgId]);
    if (!m) return res.status(404).json({ error: "Not found" });
    if (m.major_gifts_only && !(await require("../wealth/prospect").canSee(req.user.userId, req.user.orgId))) return res.status(404).json({ error: "Not found" });
    if (!m.file_data) return res.status(404).json({ error: "no_copy", sentence: "Steward kept only this file's name, so there is nothing to open. Upload it again to keep a copy." });
    const bytes = Buffer.from(String(m.file_data), "base64");
    res.setHeader("Content-Type", SAFE_TYPES.has(m.file_type) ? m.file_type : "application/octet-stream");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName(m.file_name)}"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.end(bytes);
  }));
}

module.exports = { routers, mount };
