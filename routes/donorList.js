// routes/donorList.js · LIST-1. THE DONOR LIST'S COLUMNS, VIEWS AND FILTER.
//
//   GET    /donors/list-setup         every field, this person's layout, their views
//   PUT    /donors/list-layout        save this person's columns, widths, page size
//   DELETE /donors/list-layout        back to the org's default (or Steward's)
//   PUT    /donors/list-layout/org    an admin sets the org's default
//   POST   /donors/list-views         name the current columns, filter and sort
//   PUT    /donors/list-views/:id     LIST-6: Update one of your own views to the list as it stands
//   DELETE /donors/list-views/:id     one of your own views
//   GET    /donors/ids                every id the list's filter matches (select all)
//   POST   /donors/bulk-tag           add one tag to the people picked, or take it off (remove: true)
//
// A layout belongs to one person: another person's list never moves because
// somebody reordered theirs. The rows themselves come from GET /donors with
// `cols=` and `where=` (routes/crm.js), through groups.js buildDonorFilter.
// Declared ahead of crm.js's /donors/:id (Express order).
"use strict";
const express = require("express");
const DL = require("../server/donors/donorList");
const { newId } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const routers = { r0: express.Router() };
const IDS_CAP = 25000;
const IDS_PAGE = 500;    // SECURE-3: ids per answer of /donors/ids

function mount(ctx) {
const { query, run, uuid, requireAuth, requireCrm, checkWriteAccess, wrap, actor } = ctx;
// The Donors list's own filter, as GET /donors runs it (archived people off
// the list unless ?archived=1 asks for only them).
const buildListFilter = async req => {
  const GR = require("../server/groups/groups");
  const q = req.query || {};
  const visible = require("../server/auth/portfolio").visibleSql(req);   // ACCESS-2: their people only
  if (String(q.archived || "") === "1") return GR.buildDonorFilter(req.user.orgId, q, { visible }).then(f => (f.whereSql ? { ...f, whereSql: `${f.whereSql} AND archived_at IS NOT NULL` } : f));
  return GR.buildDonorFilter(req.user.orgId, q, { hideArchived: true, visible });
};
const app = routers.r0;
const isAdmin = req => req.user && req.user.role === "admin";
const knownCols = async orgId => new Set((await DL.fieldsFor(orgId)).filter(f => f.col).map(f => f.key));
const viewOut = (v, userId) => ({ id: v.id, name: v.name, columns: v.columns, widths: v.widths || {}, filters: v.filters || null,
  pageSize: v.page_size, sort: v.sort_by || "", sortDir: v.sort_dir || "", chips: v.chips || {}, mine: v.user_id === userId });
// FLOWS-2: the list's own filters a view keeps beside its condition filter.
// Plain short words only; GET /donors checks each one again when it runs.
const CHIP_KEYS = ["search", "stage", "owner", "designation", "status", "household", "people"];
const cleanChips = b => {
  const c = (b && b.chips && typeof b.chips === "object" && !Array.isArray(b.chips)) ? b.chips : {};
  const out = {};
  for (const k of CHIP_KEYS) { const v = c[k]; if (typeof v === "string" && v.trim() && v.length <= 200) out[k] = v.trim(); }
  return out;
};
// LIST-3: the list's sort as the address carries it (GET /donors checks the key itself).
const cleanSort = b => {
  const sort = String((b && b.sort) || "").trim();
  const dir = String((b && b.sortDir) || "").trim().toLowerCase();
  return { sort: /^(cf:)?[a-z0-9_]{1,60}$/i.test(sort) ? sort : null, dir: sort && (dir === "asc" || dir === "desc") ? dir : null };
};

app.get("/donors/list-setup", requireAuth, requireCrm, wrap(async (req, res) => {
  const { orgId, userId } = req.user;
  const [fields, layout, views, [geo]] = await Promise.all([
    DL.fieldsFor(orgId),
    DL.layoutFor(orgId, userId),
    query(`SELECT * FROM donor_list_views WHERE org_id = ? AND user_id = ? ORDER BY lower(name)`, [orgId, userId]),
    query(`SELECT EXISTS (SELECT 1 FROM donors WHERE org_id = ? AND deleted_at IS NULL AND latitude IS NOT NULL) AS on`, [orgId]),
  ]);
  // Room to give is a column only for someone who may see the word.
  const mayRoom = await require("../server/wealth/prospect").canSee(userId, orgId);
  const mayWealth = await require("../server/wealth/access").maySee(userId, orgId);   // WEALTH-1
  const shown = fields.filter(f => (!f.majorGifts || mayRoom) && (!f.wealth || mayWealth));
  const known = new Set(shown.filter(f => f.col).map(f => f.key));
  // A column whose field has gone (an archived custom field) leaves quietly.
  res.json({
    groups: DL.GROUPS, fields: shown.map(DL.publicField), defaultColumns: DL.DEFAULT_COLUMNS.filter(k => known.has(k)), pageSizes: DL.PAGE_SIZES,   // ACCESS-4: what she may see
    layout: { ...layout, columns: layout.columns.filter(k => known.has(k)) },
    views: views.map(v => viewOut(v, userId)),
    canSetOrgDefault: isAdmin(req),
    // FIX-55 item 6: the miles filter needs a provider AND stored coordinates.
    hasGeocoding: require("../server/donors/geocode").geocodingConfigured() && !!(geo && geo.on),
  });
}));

app.put("/donors/list-layout", requireAuth, requireCrm, wrap(async (req, res) => {
  const { orgId, userId } = req.user;
  const layout = DL.cleanLayout(req.body, await knownCols(orgId));
  await DL.saveLayout(orgId, userId, layout, actor(req));
  res.json({ layout: { ...layout, source: "mine" } });
}));

app.delete("/donors/list-layout", requireAuth, requireCrm, wrap(async (req, res) => {
  const { orgId, userId } = req.user;
  await run(`DELETE FROM donor_list_layouts WHERE org_id = ? AND user_id = ?`, [orgId, userId]);
  res.json({ layout: await DL.layoutFor(orgId, userId) });
}));

app.put("/donors/list-layout/org", requireAuth, requireCrm, wrap(async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: "admin_only", sentence: "Only an admin sets the list everyone starts from." });
  const { orgId } = req.user;
  const layout = DL.cleanLayout(req.body, await knownCols(orgId));
  await DL.saveLayout(orgId, "", layout, actor(req));
  res.json({ layout: { ...layout, source: "org" } });
}));

// LIST-6: what a view holds, read from a request once for both a new view and an Update.
async function viewBody(req) {
  const { orgId } = req.user;
  const name = String((req.body && req.body.name) || "").trim().slice(0, 80);
  if (!name) return { status: 400, body: { error: "name_required", sentence: "Give the view a name." } };
  const layout = DL.cleanLayout(req.body, await knownCols(orgId));
  let filters = null;
  if (req.body && req.body.filters) {
    const p = DL.parseWhere(req.body.filters);
    if (p.error) return { status: 400, body: { error: "bad_filter", sentence: p.error } };
    filters = p.where;
  }
  const sort = cleanSort(req.body);
  // LIST-4: a custom field sort names one of this org's own fields, never another org's.
  if (sort.sort && sort.sort.startsWith("cf:")) {
    const cf = await require("../server/donors/cfSort").lookup(orgId, sort.sort);
    if (cf.error) return { status: 400, body: { error: "bad_sort", sentence: cf.error } };
  }
  return { name, layout, filters, sort, chips: cleanChips(req.body) };
}

app.post("/donors/list-views", requireAuth, requireCrm, wrap(async (req, res) => {
  const { orgId, userId } = req.user;
  const b = await viewBody(req);
  if (b.status) return res.status(b.status).json(b.body);
  const { name, layout, filters, sort } = b;
  const id = newId("lv");
  const who = actor(req);
  await run(`INSERT INTO donor_list_views (id, org_id, user_id, name, columns, widths, filters, page_size, sort_by, sort_dir, chips, created_by, created_by_name)
             VALUES (?, ?, ?, ?, ?::jsonb, ?::jsonb, ?::jsonb, ?, ?, ?, ?::jsonb, ?, ?)`,
    [id, orgId, userId, name, JSON.stringify(layout.columns), JSON.stringify(layout.widths), filters ? JSON.stringify(filters) : null,
     layout.pageSize, sort.sort, sort.dir, JSON.stringify(b.chips), who.id, who.name]);
  const [v] = await query(`SELECT * FROM donor_list_views WHERE id = ? AND org_id = ?`, [id, orgId]);
  res.json({ view: viewOut(v, userId) });
}));

// LIST-6 item 4: Update. One of her own views takes the list as it stands now
// (name, columns, filters, sort, chips); the id stays, so a link to it still opens it.
app.put("/donors/list-views/:id", requireAuth, requireCrm, wrap(async (req, res) => {
  const { orgId, userId } = req.user;
  const b = await viewBody(req);
  if (b.status) return res.status(b.status).json(b.body);
  const { name, layout, filters, sort } = b;
  const r = await run(`UPDATE donor_list_views SET name = ?, columns = ?::jsonb, widths = ?::jsonb, filters = ?::jsonb, page_size = ?, sort_by = ?, sort_dir = ?, chips = ?::jsonb
                        WHERE id = ? AND org_id = ? AND user_id = ?`,
    [name, JSON.stringify(layout.columns), JSON.stringify(layout.widths), filters ? JSON.stringify(filters) : null,
     layout.pageSize, sort.sort, sort.dir, JSON.stringify(b.chips), req.params.id, orgId, userId]);
  if (!r.changes) return res.status(404).json({ error: "not_found", sentence: "That view isn't one of yours." });
  const [v] = await query(`SELECT * FROM donor_list_views WHERE id = ? AND org_id = ?`, [req.params.id, orgId]);
  res.json({ view: viewOut(v, userId) });
}));

app.delete("/donors/list-views/:id", requireAuth, requireCrm, wrap(async (req, res) => {
  const { orgId, userId } = req.user;
  const r = await run(`DELETE FROM donor_list_views WHERE id = ? AND org_id = ? AND user_id = ?`, [req.params.id, orgId, userId]);
  if (!r.changes) return res.status(404).json({ error: "not_found", sentence: "That view isn't one of yours." });
  res.json({ deleted: true });
}));

// Every id the list's filter matches, in the list's order: "select all N".
// SECURE-3 item 6: one page at a time (IDS_PAGE ids, `offset` for the next),
// so no single answer carries a whole org's ids. The selection is still capped
// at IDS_CAP; `next` is the offset to ask for, or null on the last page.
app.get("/donors/ids", requireAuth, requireCrm, wrap(async (req, res) => {
  const f = await buildListFilter(req);
  if (f.badFilter) return res.status(400).json({ error: "bad_filter", sentence: f.badFilter });
  if (f.badRole || f.badStatus) return res.status(400).json({ error: "bad_filter", sentence: "One of those choices isn't one Steward knows." });
  const offset = Math.max(0, Math.min(IDS_CAP, Math.floor(Number(req.query.offset) || 0)));
  const take = Math.max(0, Math.min(IDS_PAGE, IDS_CAP - offset));
  const rows = take ? await query(`SELECT id FROM donors WHERE ${f.whereSql} ORDER BY total_giving DESC, id LIMIT ? OFFSET ?`,
    [...f.params, take + 1, offset]) : [];
  const more = rows.length > take;
  const [{ n }] = offset === 0 ? await query(`SELECT COUNT(*)::int AS n FROM donors WHERE ${f.whereSql}`, f.params) : [{ n: null }];
  res.json({ ids: rows.slice(0, take).map(r => r.id), offset, next: more && offset + take < IDS_CAP ? offset + take : null,
             total: n == null ? null : (n > IDS_CAP ? null : n), capped: n == null ? undefined : n > IDS_CAP });
}));

// One tag, added to the people picked (never duplicated), or with `remove: true`
// taken off them (SAFE-EDIT-1 item 5: bulk tagging had no remove and no undo).
// The answer names exactly who changed (`changedIds`), so the toast's Undo is the
// same call the other way round for those people only: an add is undone by a
// remove from the people it tagged, a remove by putting it back on the people
// it came off. A profile's tag chip × is this call for one person.
app.post("/donors/bulk-tag", requireAuth, requireCrm, checkWriteAccess, wrap(async (req, res) => {
  const { orgId } = req.user;
  const remove = !!(req.body && req.body.remove === true), undo = !!(req.body && req.body.undo === true);   // undo: the toast's Undo, which starts no journey (FIX-265)
  const tag = String((req.body && req.body.tag) || "").trim().slice(0, 60);
  const ids = Array.isArray(req.body && req.body.ids) ? [...new Set(req.body.ids.map(String))].slice(0, IDS_CAP) : [];
  if (!tag) return res.status(400).json({ error: "tag_required", sentence: remove ? "Type the tag to remove." : "Type the tag to add." });
  if (!ids.length) return res.status(400).json({ error: "ids_required", sentence: "Pick at least one person." });
  const rows = await query(`SELECT id, tags FROM donors WHERE org_id = ? AND id = ANY(?) AND deleted_at IS NULL`, [orgId, ids]);
  const same = t => String(t).toLowerCase() === tag.toLowerCase();
  const changed = [];
  for (const r of rows) {
    let tags = [];
    try { tags = Array.isArray(r.tags) ? r.tags : JSON.parse(r.tags || "[]"); } catch { tags = []; }
    if (!Array.isArray(tags)) tags = [];
    if (remove) { if (tags.some(same)) changed.push([r.id, JSON.stringify(tags.filter(t => !same(t)))]); continue; }
    if (tags.some(same)) continue;
    changed.push([r.id, JSON.stringify([...tags, tag])]);
  }
  const had = rows.length - changed.length;
  if (changed.length) {
    // Counted as they are saved: somebody erased since they were read is not one of them (FIX-283).
    const saved = new Set((await require("../server/erasure/refused").inTurn(orgId, changed.map(c => c[0]), held => query(`UPDATE donors SET tags = v.tags FROM (SELECT * FROM UNNEST(?::text[], ?::text[]) AS t(id, tags)) v
                WHERE donors.id = v.id AND donors.id = ANY(?::text[]) AND donors.org_id = ? RETURNING donors.id`,
      [changed.map(c => c[0]), changed.map(c => c[1]), held, orgId]))).map(r => r.id));
    changed.splice(0, changed.length, ...changed.filter(c => saved.has(c[0])));
    require("../server/erasure/refused").saved(req, saved);
    req.audit && req.audit.action && req.audit.action(`${remove ? "removed" : "added"} the tag "${tag}" ${remove ? "from" : "to"} ${changed.length} ${changed.length === 1 ? "person" : "people"}`);
    // A tag can move someone into (or out of) a group by rule.
    await require("../server/effects/afterChange").afterChange(orgId, changed.map(c => c[0]), { door: "list_tag", recalc: false, starts: undo ? false : null }).catch(() => {});
  }
  const n = changed.length, who = k => `${k.toLocaleString("en-US")} ${k === 1 ? "person" : "people"}`;
  res.json({ ...(remove ? { removed: n } : { tagged: n }), already: had, tag, changedIds: changed.map(c => c[0]),
    sentence: remove ? (n ? `Removed "${tag}" from ${who(n)}.` : `Nobody picked had "${tag}".`)
      : (n ? `Tagged ${who(n)} "${tag}".` : `Everyone picked already has "${tag}".`) });
}));
}

module.exports = { routers, mount };
