// server/core/orgRow.js · ATLAS-28. One organization's row and its today, and people's names by id, for a product that may
// not query Core's tables itself (docs/architecture/products.json).
"use strict";
const OT = require("../../shared/numbers/orgTime");
async function orgRow(query, orgId) { const [o] = await query("SELECT * FROM orgs WHERE id = ?", [orgId]); return { org: o || {}, today: OT.orgToday(o || {}) }; }   // ORG_TZ_SEAM_OK
const namesOf = async (query, orgId, ids) => new Map((ids.length ? await query("SELECT id, name FROM donors WHERE org_id = ? AND id = ANY(?::text[])", [orgId, ids]) : []).map(r => [r.id, r.name]));
// FIX-198: which of these timeline notes are still on file.
const notesOnFile = (query, orgId, ids) => query("SELECT id FROM interactions WHERE org_id = ? AND id = ANY(?::text[])", [orgId, ids]);
// FIX-198: is the link one of Steward's lines made still on file: by its id, or for a line older than that, the link its
// author made for that person in the minute before the line.
const linkOnFile = async (query, orgId, { id, by, donorId, at }) => (await query(`SELECT 1 FROM donor_relationships WHERE org_id = ? AND (id = ? OR (?::text IS NULL AND created_by = ? AND ? IN (donor_id_a, donor_id_b)
                                                                                AND created_at BETWEEN ?::timestamptz - INTERVAL '1 minute' AND ?::timestamptz)) LIMIT 1`, [orgId, id || null, id || null, by, donorId, at, at])).length > 0;
// SPEED-7: the orgs with at least `min` live people (not trashed, not erased), for the worker's Room to give store.
const orgsOfSize = async (query, min) => (await query(`SELECT org_id FROM donors WHERE deleted_at IS NULL AND erased_at IS NULL
                                                         GROUP BY org_id HAVING COUNT(*) >= ? ORDER BY org_id`, [min])).map(r => r.org_id);
// FIX-235: whose public page this is, and the Stripe account its donors pay on.
const stripeAt = async (query, slug) => (await query("SELECT id, stripe_account_id FROM orgs WHERE org_slug = ?", [slug]))[0] || null;
// FIX-306: whose public address this is, by the organization's own word in it or by id: { id, name, org_slug, archived_at }.
const orgsAt = (query, { slug = null, ids = [] }) => query("SELECT id, name, org_slug, archived_at FROM orgs WHERE org_slug = ? OR id = ANY(?::text[]) ORDER BY created_at, id", [slug, ids]);
// FIX-199: these organizations' time zones, by id.
const zonesOf = async (query, ids) => new Map((await query("SELECT id, timezone FROM orgs WHERE id = ANY(?::text[])", [ids])).map(o => [o.id, o.timezone]));
// FIX-216: who answers for something today: `userId` while they are staff who have Tasks, else the first admin.
const answersFor = async (query, orgId, userId) => (await query(`SELECT id, name, email FROM users WHERE org_id = ? AND deactivated_at IS NULL
    AND (role = 'admin' OR (id = ? AND COALESCE(role, '') NOT IN ('volunteer_coordinator', 'viewer'))) ORDER BY (id = ?) DESC, created_at LIMIT 1`, [orgId, userId || "", userId || ""]))[0] || null;
module.exports = { answersFor, orgRow, zonesOf, orgsAt, stripeAt, namesOf, notesOnFile, linkOnFile, orgsOfSize };
