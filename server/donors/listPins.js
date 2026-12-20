// server/donors/listPins.js · DATA-1 item 5. THE DONORS LIST OPENS ON PINNED VIEWS.
//
//   GET /donors/list-pins   her tabs in her order, and the org's today (for the Last gift chip)
//   PUT /donors/list-pins   { pins: ["all", "mine", "lv_…", …] }: which tabs, in which order
//
// Pins are per person: one row per (org, person) in donor_list_pins. A person
// with no row sees the three built-in tabs, All, Mine and No owner. A saved
// view is pinned by its id, and only one of her own (donor_list_views.user_id);
// a view she deletes falls off her tabs on the next read. Each tab's filters are
// shared/listQuery.js's, the Directory's own, and its count is GET /donors's total
// for them (listTotal), so a tab's count is the number of rows the tab opens. The
// counts come in this one read, which Donors' first reads carry (lib/pageReads.js).
"use strict";
const express = require("express");

const routers = { r1: express.Router() };
const BUILT_IN = ["all", "mine", "no_owner"];
const DEFAULT_PINS = BUILT_IN.slice();
const MAX_PINS = 12;

// The total GET /donors gives for these filters (server/donors/routes.js: the role counts, else a COUNT
// over the same filter), so a tab's count is the list it opens. Null when the filter can't run.
const listTotalWith = ctx => async function listTotal(req, f) {
  const { query, buildDonorListFilter } = ctx;
  const GR = require("../groups/groups");
  const { listQuery } = await import("../../shared/listQuery.js");
  const q = { ...Object.fromEntries(listQuery(f)), roleCounts: "1" };
  const r = { ...req, query: q };
  const { roleCounts, role, everyoneFilter } = await GR.directoryRoles(req.user.orgId, q, rq => buildDonorListFilter({ ...r, query: rq }));
  const counted = GR.totalFromRoleCounts(roleCounts, role);
  if (counted != null) return Number(counted);
  const filter = everyoneFilter && String(role || "") === "" ? everyoneFilter : await buildDonorListFilter(role === q.role ? r : { ...r, query: { ...q, role } });
  if (filter.badFilter || filter.badRole || filter.badStatus) return null;
  const [c] = await query(`SELECT COUNT(*) AS c FROM donors WHERE ${filter.whereSql}`, filter.params);
  return Number(c.c);
};
// FIX-72 item 2: how many donors are this person's, for anything that says so: the Mine tab's own count.
// Home reads it, whose own context has no donor filter, so it counts with the one this file was mounted with.
let mounted = null;
const mineTotal = async req => listTotalWith(mounted)(req, (await import("../../shared/listQuery.js")).builtInFilters("mine", req.user.userId));
// SCOPE-1 item 5: the Mine tab's people themselves (their ids), for Home's five, which starts with them. The same filter
// the tab's count reads, so "your people" on the five is the Mine tab, person for person. Null when it can't be read.
const mineIds = async req => {
  if (!mounted) return null;
  const { listQuery, builtInFilters } = await import("../../shared/listQuery.js");
  const q = Object.fromEntries(listQuery(builtInFilters("mine", req.user.userId)));
  const f = await mounted.buildDonorListFilter({ ...req, query: q });
  if (!f || f.badFilter || f.badRole || f.badStatus) return null;
  return new Set((await mounted.query(`SELECT id FROM donors WHERE ${f.whereSql}`, f.params)).map(r => r.id));
};
const MINE_SENTENCE = "Your donors are the people on your Mine tab in Donors: everyone there assigned to you.";

function mount(ctx) {
  mounted = ctx;
  const { query, run, requireAuth, requireCrm, wrap, actor, orgToday, orgTz } = ctx;
  const LQ = () => import("../../shared/listQuery.js");
  const listTotal = listTotalWith(ctx);
  // Each pinned tab's count, side by side.
  async function countsFor(req, pins) {
    const { builtInFilters, viewFilters, BUILT_IN_TABS } = await LQ();
    const views = new Map((await query(`SELECT id, filters, chips FROM donor_list_views WHERE org_id = ? AND user_id = ?`, [req.user.orgId, req.user.userId])).map(v => [v.id, v]));
    const out = await Promise.all(pins.map(async k => {
      const f = BUILT_IN_TABS.includes(k) ? builtInFilters(k, req.user.userId) : views.has(k) ? viewFilters({ id: k, filters: views.get(k).filters, chips: views.get(k).chips || {} }) : null;
      return [k, f ? await listTotal(req, f).catch(() => null) : null];
    }));
    return Object.fromEntries(out);
  }
  const own = async (orgId, userId) => new Set((await query(`SELECT id FROM donor_list_views WHERE org_id = ? AND user_id = ?`, [orgId, userId])).map(v => v.id));
  const pinsOf = async (orgId, userId) => {
    const [row] = await query(`SELECT pins FROM donor_list_pins WHERE org_id = ? AND user_id = ?`, [orgId, userId]);
    const saved = row && Array.isArray(row.pins) ? row.pins : DEFAULT_PINS;
    const mine = await own(orgId, userId);
    return saved.filter(k => BUILT_IN.includes(k) || mine.has(k));
  };
  routers.r1.get("/donors/list-pins", requireAuth, requireCrm, wrap(async (req, res) => {
    const { orgId, userId } = req.user;
    const pins = await pinsOf(orgId, userId);
    res.json({ pins, builtIn: BUILT_IN, today: orgToday(await orgTz(orgId)), counts: await countsFor(req, pins) });   // ORG_TZ_SEAM_OK
  }));
  routers.r1.put("/donors/list-pins", requireAuth, requireCrm, wrap(async (req, res) => {
    const { orgId, userId } = req.user;
    const asked = Array.isArray(req.body && req.body.pins) ? req.body.pins.map(String) : null;
    if (!asked) return res.status(400).json({ error: "bad_pins", sentence: "Send the tabs as a list." });
    const mine = await own(orgId, userId);
    const pins = [...new Set(asked)].filter(k => BUILT_IN.includes(k) || mine.has(k)).slice(0, MAX_PINS);
    if (pins.length !== new Set(asked).size) return res.status(400).json({ error: "bad_pins", sentence: "Only All, Mine, No owner and your own saved views can be pinned." });
    if (!pins.length) return res.status(400).json({ error: "bad_pins", sentence: "Keep at least one tab." });
    const who = actor(req);
    await run(`INSERT INTO donor_list_pins (org_id, user_id, pins, created_by, created_by_name, updated_at) VALUES (?, ?, ?::jsonb, ?, ?, NOW())
               ON CONFLICT (org_id, user_id) DO UPDATE SET pins = EXCLUDED.pins, updated_at = NOW()`,
      [orgId, userId, JSON.stringify(pins), who.id, who.name]);
    res.json({ pins, counts: await countsFor(req, pins) });
  }));
}

module.exports = { routers, mount, BUILT_IN, DEFAULT_PINS, mineTotal, mineIds, MINE_SENTENCE };
