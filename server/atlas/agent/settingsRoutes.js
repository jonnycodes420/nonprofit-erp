// server/atlas/agent/settingsRoutes.js · AGENT-6 items 1, 3 and 6. SETTINGS > ATLAS: WHAT ITS WORDS MEAN, AND WHETHER IT LOOKS THINGS UP.
"use strict";
const express = require("express");
const { agentSetting, setAgent } = require("../../org/atlasAgent");

const routers = { r0: express.Router() };

function mount({ query, run, wrap, requireAuth, checkWriteAccess, agentGate }) {
  // The setting is a write: with no write gate handed over, the server does not boot.
  if (typeof checkWriteAccess !== "function") throw new Error("server/atlas/agent/settingsRoutes.js mount() needs checkWriteAccess");
  const app = routers.r0;
  app.get("/atlas/agent/terms", requireAuth, wrap(async (req, res) => {
    const [{ ATLAS_TERMS }, s, gate] = await Promise.all([import("../../../shared/atlasTerms.js"), agentSetting(query, req.user.orgId), agentGate(req.user.orgId)]);
    res.json({ terms: ATLAS_TERMS.map(t => ({ key: t.key, term: t.term, means: t.means })), agent: { on: s.on, ai: gate.ok, mayChange: s.mayTurnOn && req.user.role === "admin" } });
  }));
  // FIX-63 item 3: what is left of the day's AI budget, shown in the Atlas panel before anything is asked.
  app.get("/atlas/agent/budget", requireAuth, wrap(async (req, res) => {
    const [gate, b] = await Promise.all([agentGate(req.user.orgId), require("../../org/aiBudget").budget(query, req.user.orgId)]);
    res.json(gate.ok ? { on: true, spent: b.spent, low: b.low, pct: b.pct, sentence: b.sentence } : { on: false });
  }));
  // The one switch, for an organization Steward has opened it to. Turning it on anywhere else is Steward's to do first.
  app.post("/atlas/agent/setting", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    if (req.user.role !== "admin") return res.status(403).json({ error: "admin_only", sentence: "Only an admin can change this." });
    const on = req.body && req.body.on === true;
    const s = await agentSetting(query, req.user.orgId);
    if (on && !s.mayTurnOn) return res.status(403).json({ error: "not_open_yet", sentence: "Looking things up isn't open to your organization yet." });
    await setAgent(run, req.user.orgId, on);
    if (req.audit) req.audit.summary(on ? "Atlas looks things up in your records" : "Atlas stopped looking things up in your records");
    res.json({ on });
  }));
}
module.exports = { routers, mount };
