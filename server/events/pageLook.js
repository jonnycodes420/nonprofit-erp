// server/events/pageLook.js · DONOR-2. AN EVENT PAGE'S LOOK AND LAYERS, DRAFTED, CHECKED AND PUBLISHED.
//
// The event page editor picks one of the looks and keeps the page's layers
// (shared/pageLayers.js, sections hero, when, about, tickets, footer) in
// events.draft_design until Publish, which writes them to events.look and
// events.design. Until then the public page /e/:slug is unchanged; the editor's
// preview (GET /events/:id/page/preview) draws the draft.
//
// Before you publish: every line the page prints, judged by
// server/events/ticketTruth.js eventPageCheck (the number the page prints is the
// number it checks). A page that wears a look is refused while a line is false,
// with the one sentence (shared/pagePrePublish.js blockedSentence); a warning
// never blocks. An event with no look publishes as it always did.
"use strict";
const express = require("express");
const LH = require("../public/lookHtml");
const TT = require("./ticketTruth");

const routers = { r1: express.Router() };

let LKS = null, PL = null;
async function mods() {
  if (!LKS) LKS = await import("../../shared/looks.js");
  if (!PL) PL = await import("../../shared/pageLayers.js");
  return { LKS, PL };
}

function mount(ctx) {
  const { query, run, requireAuth, checkWriteAccess, wrap } = ctx;
  const app = routers.r1;

  const eventOf = async (req) => {
    const [e] = await query("SELECT id, org_id, look, design, draft_design FROM events WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
    return e || null;
  };
  // What the editor works on: the draft when there is one, else what is live.
  const working = e => {
    const d = e.draft_design && typeof e.draft_design === "object" ? e.draft_design : null;
    return { look: d && d.look !== undefined ? d.look : (e.look || "classic"),
      layers: d && d.layers !== undefined ? d.layers : ((e.design && e.design.layers) || { order: [], hidden: [] }), drafted: !!d };
  };
  const checkFor = async (e, w) => {
    const org = await LH.lookOrg(query, e.org_id);
    const kit = await LH.lookKit(org, w.look);
    const levels = await query(
      `SELECT id, kind, name, price, member_price, fmv
         FROM event_levels WHERE org_id=? AND event_id=? AND retired_at IS NULL ORDER BY kind DESC, position, price`, [e.org_id, e.id]);
    return TT.eventPageCheck(levels, { taxReady: kit.taxReady, layers: w.layers });
  };
  const answer = async (e) => {
    const { LKS, PL } = await mods();
    const w = working(e);
    return { look: w.look, layers: w.layers, drafted: w.drafted, live: { look: e.look || "classic", layers: (e.design && e.design.layers) || null },
      looks: LKS.LOOK_KEYS.map(k => ({ key: k, label: LKS.LOOKS[k].label, blurb: LKS.LOOKS[k].blurb })),
      tree: PL.layerTree("event", { layers: w.layers }), check: await checkFor(e, w) };
  };

  // The page's look and layers as the editor shows them, with the check.
  app.get("/events/:id/page/look", requireAuth, wrap(async (req, res) => {
    const e = await eventOf(req);
    if (!e) return res.status(404).json({ error: "Event not found" });
    res.json(await answer(e));
  }));

  // Before you publish, on its own (the list the editor's right pane ends with).
  app.get("/events/:id/page/check", requireAuth, wrap(async (req, res) => {
    const e = await eventOf(req);
    if (!e) return res.status(404).json({ error: "Event not found" });
    res.json(await checkFor(e, working(e)));
  }));

  // Draft a look and the layers. Nothing changes on the public page until Publish.
  app.put("/events/:id/page/look", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const e = await eventOf(req);
    if (!e) return res.status(404).json({ error: "Event not found" });
    const { LKS, PL } = await mods();
    const b = req.body || {};
    const w = working(e);
    if (b.look !== undefined && !LKS.LOOK_KEYS.includes(b.look)) return res.status(400).json({ error: "Choose Classic, Evening, Morning, Editorial or Bold." });
    const next = { look: b.look !== undefined ? b.look : w.look, layers: PL.normalizeLayers(b.layers !== undefined ? b.layers : w.layers) };
    await run("UPDATE events SET draft_design=?::jsonb WHERE id=? AND org_id=?", [JSON.stringify(next), e.id, e.org_id]);
    res.json(await answer({ ...e, draft_design: next }));
  }));

  // Publish the drafted look and layers. Refused while a line it prints is false.
  app.post("/events/:id/page/look/publish", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const e = await eventOf(req);
    if (!e) return res.status(404).json({ error: "Event not found" });
    const w = working(e);
    if (!w.drafted) return res.json({ ok: true, nothing: true, ...(await answer(e)) });
    const check = await checkFor(e, w);
    const { LKS } = await mods();
    if (LKS.isNewLook(w.look) && check.blocked) return res.status(400).json({ error: check.sentence, check });
    const look = LKS.isNewLook(w.look) ? w.look : null;
    await run("UPDATE events SET look=?, design=?::jsonb, draft_design=NULL WHERE id=? AND org_id=?",
      [look, JSON.stringify({ layers: w.layers }), e.id, e.org_id]);
    res.json({ ok: true, ...(await answer({ ...e, look, design: { layers: w.layers }, draft_design: null })) });
  }));

  // Throw the draft away: the page goes back to what is live.
  app.post("/events/:id/page/look/revert", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const e = await eventOf(req);
    if (!e) return res.status(404).json({ error: "Event not found" });
    await run("UPDATE events SET draft_design=NULL WHERE id=? AND org_id=?", [e.id, e.org_id]);
    res.json({ ok: true, ...(await answer({ ...e, draft_design: null })) });
  }));
}

module.exports = { routers, mount };
