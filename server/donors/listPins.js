// server/donors/listPins.js · DATA-1 item 5. THE DONORS LIST OPENS ON PINNED VIEWS.
//
//   GET /donors/list-pins   her tabs in her order, and the org's today (for the Last gift chip)
//   PUT /donors/list-pins   { pins: ["all", "mine", "lv_…", …] }: which tabs, in which order
//
// Pins are per person: one row per (org, person) in donor_list_pins. A person
// with no row sees the three built-in tabs, All, Mine and No owner. A saved
// view is pinned by its id, and only one of her own (donor_list_views.user_id);
// a view she deletes falls off her tabs on the next read. What each tab shows,
// and its count, is the list's own read (GET /donors) with that tab's filter, so
// a tab's count is the number of rows the tab opens.
"use strict";
const express = require("express");

const routers = { r1: express.Router() };
const BUILT_IN = ["all", "mine", "no_owner"];
const DEFAULT_PINS = BUILT_IN.slice();
const MAX_PINS = 12;

function mount(ctx) {
  const { query, run, requireAuth, requireCrm, wrap, actor, orgToday, orgTz } = ctx;
  const own = async (orgId, userId) => new Set((await query(`SELECT id FROM donor_list_views WHERE org_id = ? AND user_id = ?`, [orgId, userId])).map(v => v.id));
  const pinsOf = async (orgId, userId) => {
    const [row] = await query(`SELECT pins FROM donor_list_pins WHERE org_id = ? AND user_id = ?`, [orgId, userId]);
    const saved = row && Array.isArray(row.pins) ? row.pins : DEFAULT_PINS;
    const mine = await own(orgId, userId);
    return saved.filter(k => BUILT_IN.includes(k) || mine.has(k));
  };
  routers.r1.get("/donors/list-pins", requireAuth, requireCrm, wrap(async (req, res) => {
    const { orgId, userId } = req.user;
    res.json({ pins: await pinsOf(orgId, userId), builtIn: BUILT_IN, today: orgToday(await orgTz(orgId)) });   // ORG_TZ_SEAM_OK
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
    res.json({ pins });
  }));
}

module.exports = { routers, mount, BUILT_IN, DEFAULT_PINS };
