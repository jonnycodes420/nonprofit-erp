// server/org/appearance.js · APPEAR-1. HOW STEWARD LOOKS FOR ONE PERSON.
//
// PUT /me/appearance changes only what it names, so two tabs saving two different choices never undo each
// other. The look is read with the sidebar (GET /me/nav-layout) and at sign-in, so it costs no request. Kept on users.appearance, for the signed-in person and nobody
// else: there is no id in the request to get wrong. Donor pages and mail never read it.
const express = require("express");
const look = import("../../shared/appearance.js");

const routers = { r1: express.Router() };

function mount({ query, requireAuth, wrap }) {
  const app = routers.r1;
  app.put("/me/appearance", requireAuth, wrap(async (req, res) => {
    const patch = (await look).lookPatch(req.body);
    if (!patch) return res.status(400).json({ error: "bad_choice", sentence: "That isn't one of the choices on this page." });
    const [u] = await query("UPDATE users SET appearance = COALESCE(appearance, '{}'::jsonb) || ?::jsonb WHERE id = ? RETURNING appearance",
      [JSON.stringify(patch), req.user.userId]);
    if (!u) return res.status(404).json({ error: "Not found" });
    res.json((await look).lookOf(u.appearance));
  }));
}

module.exports = { routers, mount };
