// server/org/pageLook.js · DONOR-2. A MEMBERSHIP OR VOLUNTEER PAGE IN ONE OF THE FOUR LOOKS.
//
// A membership or volunteer page is a giving_pages row, so its look lives where
// a giving page's does: `design.look`, with its words, photos and layers. When
// the look is Evening, Morning, Editorial or Bold, its public read (and the
// editor's preview of its draft) carries `look`, built by the very function a
// giving page's is (server/give/lookPayload.js): the org's colours after the
// contrast check, its mark, its photos (never a stock one) and the truth of
// the tax line. Classic (no look) carries nothing, and the page draws exactly
// as it did before.
//
// deps: { query, gpOrgSql } from boot, so no Core file reaches for another
// product's SQL.
"use strict";

// page: { design, image_url, image_meta }. Returns the look, or null for Classic.
async function blockPageLook({ query, gpOrgSql }, orgId, page) {
  const D = await import("../../shared/givingPageDesign.js");
  const L = await import("../../shared/looks.js");
  const raw = page && page.design && typeof page.design === "object" ? page.design : {};
  const design = L.withLook(D.normalizeDesign(raw), raw);
  if (!L.isNewLook(design.look)) return null;
  const [org] = await query(gpOrgSql("o.id = ?"), [orgId]);
  if (!org) return null;
  org.donor_facing_name = String(org.display_name || "").trim() || org.name;
  const PH = await import("../../shared/placeholderCopy.js");
  // A page with no gift form: no bar, no fee, no donor count. Only the mark,
  // the colours, the photos, the words and the tax line apply.
  const pg = { cover: page.image_url ? { url: page.image_url, ...(page.image_meta || {}) } : null, form: null,
    campaignId: null, raisedAmount: 0, goalAmount: 0, showGoal: false, donorCount: 0 };
  const look = await require("../give/lookPayload").lookPayload(org, pg, design, {
    legalName: org.legal_name || "", ein: PH.publicEin(org.ein), receiptAddress: org.receipt_address || "",
    receiptsEmailed: false, coverFeesEnabled: false, contactEmail: org.give_contact || "",
  });
  return { ...look, layers: design.layers || null };
}

// "Most chosen": the level with the most current members, and only when it
// leads by at least one and holds three or more. A claim the records make,
// never a label somebody typed. Returns its id, or null.
async function mostChosenLevel(query, orgId) {
  const rows = await query(
    `SELECT level_id, COUNT(*)::int AS n FROM memberships
      WHERE org_id = ? AND status IN ('active','grace') AND level_id IS NOT NULL
      GROUP BY level_id ORDER BY n DESC LIMIT 2`, [orgId]);
  if (!rows.length || rows[0].n < 3) return null;
  if (rows[1] && rows[1].n === rows[0].n) return null;
  return rows[0].level_id;
}

module.exports = { blockPageLook, mostChosenLevel };
