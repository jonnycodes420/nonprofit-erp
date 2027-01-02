// server/donors/trashList.js · INTEGRITY-2 (W-1107-Finance-35). THE TRASH YOU
// CAN RESTORE FROM.
//
// Fiona Callahan ($35,000) went to the trash in an import undo, and Settings
// offered only "Empty trash" for 267 people: no list, no way to bring one
// person back. The Trash now works the way Bloomerang, Little Green Light and
// Salesforce do:
//   · GET  /trash/people             a searchable list: who, who deleted them,
//                                    when and why ("Import undo, 8 Nov"), and
//                                    the day they leave on their own.
//   · POST /trash/people/restore     Restore one person or a selection, through
//                                    the one door back (personTrash.bringPeopleBack),
//                                    which also puts back the links their delete took.
//   · the trashAutoEmpty job         people leave on their own 30 days after
//                                    they went in (the same purge as Empty trash),
//                                except anybody whose card can still be charged
//                                for a plan (trashHolds.js).
// Someone merged into another record is not in the trash: the merge's own Undo
// holds them. An erased shell is not a person and is never listed.
//
// The 30 days count from the later of the delete and AUTO_EMPTY_FROM, the day
// this build shipped: nobody already in the trash is deleted for good on the
// day it deploys, and everyone gets a full 30 days with Restore on screen.
"use strict";
const express = require("express");

const routers = { r1: express.Router() };
const KEEP_DAYS = 30;
const AUTO_EMPTY_FROM = "2026-11-09T00:00:00Z";

// SQL: d is a person in the trash (not merged away, not an erased shell, not
// a staged import's hidden people). INTEGRITY-3: the one definition, which the
// Everyone breakdown and Empty trash read too (shared/numbers/trash.js).
const { IN_TRASH } = require("../../shared/numbers/trash");
// When they leave on their own.
const LEAVES_ON = d => `(GREATEST(${d}.deleted_at, '${AUTO_EMPTY_FROM}'::timestamptz) + INTERVAL '${KEEP_DAYS} days')`;

const dayOf = (iso, tz) => { try { return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: tz || "UTC" }); } catch { return ""; } };
// Why they are in the trash, in the words the list shows.
function whySentence(row, tz, files) {
  const data = row.row_data ? (typeof row.row_data === "string" ? JSON.parse(row.row_data) : row.row_data) : {};
  const why = data.__why || (data.__importUndo ? { kind: "import_undo", importId: data.__importUndo } : null);
  const day = dayOf(row.deleted_at, tz);
  const file = why && why.importId && files.get(why.importId);
  const ofFile = file ? ` of ${file}` : "";
  if (why && why.kind === "import_undo") return `Import undo${ofFile}, ${day}`;
  if (why && why.kind === "undo_moved_too") return `Moved with an import undo${ofFile}, ${day}`;
  if (why && why.kind === "bulk_delete") return `Moved to trash from the Donors list, ${day}`;
  if (why && why.kind === "delete") return `Deleted from their record, ${day}`;
  return `Deleted, ${day}`;
}

// The people named who are in the trash, with their trash row (what went with them).
async function trashRows(query, orgId, ids) {
  return query(`SELECT d.id, d.name, d.deleted_at, r.row_data FROM donors d
                  LEFT JOIN LATERAL (SELECT row_data FROM deleted_records x WHERE x.org_id = d.org_id AND x.table_name = 'donors' AND x.record_id = d.id
                                      AND x.restored_at IS NULL ORDER BY x.created_at DESC LIMIT 1) r ON true
                 WHERE d.org_id = ? AND d.id = ANY(?) AND ${IN_TRASH("d")}`, [orgId, ids]);
}

function mount(ctx) {
const { query, requireAuth, requireAdmin, checkWriteAccess, donorMailDecision, wrap, orgTzName } = ctx;
const app = routers.r1;

app.get("/trash/people", requireAuth, requireAdmin, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const q = String(req.query.q || "").trim().slice(0, 100);
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  // FIX-71 item 1: the Trash is searched by the one person rule (personMatch.js), so whoever the list shows is found by any
  // part of the name, with accents or without, in any order, and by email or phone.
  const PM = require("./personMatch");
  const pm = q ? PM.personMatchSql(PM.foldedPattern(q), orgId) : null;
  const where = `donors.org_id = ? AND ${IN_TRASH("donors")}${q ? ` AND ${PM.PERSON_MATCH_SQL}` : ""}`;   // a constant; what was typed goes in args only
  const args = pm ? [orgId, ...pm.args] : [orgId];
  // The page's people first, then what each one's trash row and gifts say, read once for the page. Both were read person by
  // person through the org's whole trash: 8 seconds for 50 people of 2,300, and 200 ran out of time.
  const [[{ n }], all, page] = await Promise.all([
    query(`SELECT COUNT(*)::int AS n FROM donors WHERE ${where}`, args),
    require("../../shared/numbers/trash").trashCount(query, orgId),   // INTEGRITY-3: the breakdown reads this too
    query(`SELECT donors.id, donors.name, donors.email, donors.deleted_at, GREATEST(${LEAVES_ON("donors")}, NOW()) AS leaves_on FROM donors
            WHERE ${where} ORDER BY donors.deleted_at DESC, donors.name, donors.id LIMIT ? OFFSET ?`, [...args, limit, offset])]);
  const ids = page.map(d => d.id);
  const [held, stones] = ids.length ? await Promise.all([
    query("SELECT donor_id, COUNT(*)::int AS gifts FROM gifts WHERE org_id = ? AND donor_id = ANY(?::text[]) GROUP BY donor_id", [orgId, ids]),
    query(`SELECT DISTINCT ON (record_id) record_id, id AS trash_id, created_by, created_by_name, row_data FROM deleted_records
            WHERE org_id = ? AND table_name = 'donors' AND record_id = ANY(?::text[])
            ORDER BY record_id, (restored_at IS NULL) DESC, created_at DESC`, [orgId, ids])]) : [[], []];
  const giftsOf = new Map(held.map(h => [h.donor_id, h.gifts])), stoneOf = new Map(stones.map(x => [x.record_id, x]));
  const rows = page.map(d => ({ ...d, gifts: giftsOf.get(d.id) || 0, ...(stoneOf.get(d.id) || { trash_id: null, created_by: null, created_by_name: null, row_data: null }) }));
  const tz = await orgTzName(orgId);
  const stay = await require("./trashHolds").whoStays(query, orgId);   // FIX-161: whoever's card can still be charged, in the whole Trash
  const settle = await require("./cancelHeld").forCancel(orgId, new Map([...stay].filter(([id]) => ids.includes(id))), donorMailDecision);
  const back = await require("./restoreWords").comesBack(query, orgId, rows, tz);   // IMPORT-14
  const importIds = [...new Set(rows.map(r => { const x = r.row_data ? (typeof r.row_data === "string" ? JSON.parse(r.row_data) : r.row_data) : {}; return (x.__why && x.__why.importId) || x.__importUndo; }).filter(Boolean))];
  const files = new Map(importIds.length ? (await query(`SELECT id, COALESCE(NULLIF(source_filename, ''), name) AS file_name FROM imports WHERE org_id = ? AND id = ANY(?)`, [orgId, importIds])).filter(f => f.file_name).map(f => [f.id, f.file_name]) : []);
  // who deleted them: the user's name now, by id (a renamed user reads by their new name)
  const userIds = [...new Set(rows.map(r => r.created_by).filter(x => x && !String(x).startsWith("system:")))];
  const users = new Map(userIds.length ? (await query(`SELECT id, name FROM users WHERE org_id = ? AND id = ANY(?)`, [orgId, userIds])).map(u => [u.id, u.name]) : []);
  // SAFE-EDIT-1 item 6: the sentence states the rule the rows' dates follow. (It also named the day everybody who was already here
  // when the trash began emptying itself would leave. That day, 9 Dec 2026, has gone by: whoever is still here stays for a plan.)
  res.json({
    total: n, inTrash: all, limit, offset, keepDays: KEEP_DAYS,
    sentence: `${all.toLocaleString("en-US")} ${all === 1 ? "person is" : "people are"} in the trash. Each one leaves on their own ${KEEP_DAYS} days after they went in`
      + (stay.size ? ", except anybody whose card can still be charged" : "")   // FIX-161
      + `; Restore brings each one back with what stayed with them in the trash, and each row says what that is.`,   // IMPORT-14
    people: rows.map((r, i) => ({
      id: r.id, name: r.name, email: r.email || null, gifts: r.gifts, deletedAt: r.deleted_at, 
      stays: stay.has(r.id) ? { sentence: require("./trashHolds").rowSentence(stay.get(r.id)), ...settle.get(r.id) } : null,
      leavesOn: stay.has(r.id) ? null : r.leaves_on,   // FIX-161: no day for somebody who won't leave on it
      deletedBy: users.get(r.created_by) || r.created_by_name || "Steward",
      why: whySentence(r, tz, files),
      comesBack: back[i].sentence, giftsRemoved: back[i].removed ? back[i].removed.n : 0,   // IMPORT-14: what Restore gives back, counted
      plans: back[i].plans || 0,   // HONEST-8 item 5: recurring plans that went to the Trash with them
    })),
  });
}));

// INTEGRITY-2 (W-1107-Prod-04): "Where does 1,218 come from?" A read.
app.get("/people/everyone-breakdown", requireAuth, wrap(async (req, res) => {
  res.json(await require("../../shared/numbers/everyoneBreakdown").everyoneBreakdown(query, req.user.orgId));
}));

// IMPORT-14: the restore confirm says exactly what comes back, counted, before she presses it. A read.
app.get("/trash/people/restore-preview", requireAuth, requireAdmin, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const ids = [...new Set(String(req.query.ids || "").split(",").map(x => x.trim()).filter(Boolean))].slice(0, 5000);
  const rows = ids.length ? await trashRows(query, orgId, ids) : [];
  const list = await require("./restoreWords").comesBack(query, orgId, rows, await orgTzName(orgId));
  res.json({ people: list.map(x => ({ id: x.id, name: x.name, gifts: x.gifts, cents: x.cents, giftsRemoved: x.removed ? x.removed.n : 0, plans: x.plans || 0, sentence: x.sentence })),
    sentence: require("./restoreWords").restoreSentence(list) });
}));

app.post("/trash/people/restore", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const ids = Array.isArray(req.body && req.body.ids) ? [...new Set(req.body.ids.map(String))].slice(0, 5000) : [];
  if (!ids.length) return res.status(400).json({ error: "ids_required", sentence: "Choose who to restore." });
  const inTrash = await trashRows(query, orgId, ids);
  const said = await require("./restoreWords").comesBack(query, orgId, inTrash, await orgTzName(orgId));   // IMPORT-14: read before they come back
  const back = inTrash.length ? await require("./personTrash").bringPeopleBack(orgId, inTrash.map(d => d.id), { exceptMerged: true, touch: true }) : [];
  if (back.length) {
    await require("../effects/afterChange").afterChange(orgId, back, { door: "trash_restore" }).catch(e => console.error("[trash] restore:", e.message));
    await require("../../routes/dataHealth").recheckSoon(orgId, "restore");
  }
  if (req.audit) { req.audit.entity("donor", back.length === 1 ? back[0] : null); req.audit.after({ restored: back }); }
  const backSet = new Set(back);
  res.json({ restored: back.length, ids: back, sentence: require("./restoreWords").restoreSentence(said.filter(x => backSet.has(x.id)), { done: true }) });
}));
}

// INTEGRITY-3: who left Steward for good, one audit row each (their id, from
// the trash to deleted for good), so a person who is gone can always be traced
// to the Empty trash or the clear-out that took them. The first row is the
// purge itself, with its count.
function purgeRows(ids, summary) {
  return [{ entityType: "donors", entityId: null, label: "Trash", summary, action: "delete", recordCount: ids.length },
    ...ids.map(id => ({ entityType: "donor", entityId: id, action: "deleted for good", before: { state: "trash" }, after: { state: "deleted for good" }, summary }))];
}

// The 30-day clear-out. Every org, the people whose day has come, through the
// same purge as Empty trash; one audit row per org, as a system actor.
async function autoEmpty({ now = null, orgId = null } = {}) {   // orgId: one organization's only (a test's)
  const { query } = require("../../db");
  const at = now ? "?::timestamptz" : "NOW()";
  const due = await query(`SELECT d.org_id, array_agg(d.id) AS ids FROM donors d
                            WHERE ${IN_TRASH("d")} AND ${LEAVES_ON("d")} <= ${at}${orgId ? " AND d.org_id = ?" : ""} GROUP BY d.org_id`, [now, orgId].filter(Boolean));
  const R = require("./records");
  let purged = 0;
  for (const o of due) {
    const out = await R.purgePeople(o.org_id, o.ids);
    if (!out.purged) continue;   // FIX-161: everybody due stays for a plan. Nobody went, so nothing is logged, however often this runs
    purged += out.purged;
    const summary = `The trash cleared ${out.purged} ${out.purged === 1 ? "person" : "people"} deleted more than ${KEEP_DAYS} days ago`;
    // INTEGRITY-3: one row per person, as Empty trash writes
    await require("../../middleware/auditTrail").insertAuditRows(purgeRows(out.ids, summary).map((r, k) => ({
      orgId: o.org_id, actorId: "system:trash/auto-empty", actorName: "Steward (trash)", actorKind: "system",
      action: r.action, entityType: r.entityType, entityId: r.entityId, entityLabel: r.label || null,
      changes: k === 0 ? { count: out.purged } : { state: { before: "trash", after: "deleted for good" } }, before: r.before || null, after: r.after || null,
      summary, recordCount: k === 0 ? out.purged : 1, method: "TICK", path: "trashAutoEmpty", status: 200 }))).catch(e => console.error("[trash] audit:", e.message));
  }
  return { orgs: due.length, purged };
}
if (process.env.DISABLE_BACKGROUND_TICKS !== "1") {
  require("../jobs/jobQueue").define("trashAutoEmpty", { everyMs: 6 * 3600e3, firstMs: 15 * 60e3, run: () => autoEmpty() });
}

module.exports = { routers, mount, autoEmpty, whySentence, purgeRows, KEEP_DAYS, AUTO_EMPTY_FROM, LEAVES_ON, IN_TRASH };
