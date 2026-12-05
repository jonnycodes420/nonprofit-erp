// server/give/p2pSwitch.js · SAFE-4 item 3. PEER-TO-PEER CAN BE TURNED OFF.
//
// Fleet (4 to 5 Dec): "'Turn it on' enables P2P immediately with no confirmation, and no disable
// control exists anywhere afterward." Turn it on now asks once (the client, PeerToPeer.jsx). Turn
// it off is here, on the same card:
//   POST /giving-pages/:id/p2p/off   refuses while any supporter page under this page has a gift
//                                    (409 p2p_has_gifts, saying how many pages and gifts): hiding
//                                    a page people gave through is a decision per page, made on
//                                    its own row. Otherwise the page stops being peer-to-peer and
//                                    every supporter page under it is unpublished (archived, the
//                                    same state the row's Hide sets), each recorded in
//                                    write_effects so Undo puts each back as it was.
//   POST /p2p-off/:op/undo           Undo, from the toast or Recent changes (30 days).
// Admin only, like every other change to a giving page.
"use strict";
const express = require("express");
const WE = require("../effects/writeEffects");
const { newId } = require("../shared/newId");

const routers = { r1: express.Router() };
const plural = (n, one, many) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? one : many}`;

function mount(ctx) {
  const { query, run, requireAuth, requireAdmin, checkWriteAccess, wrap, staffWho, withTransaction, queryTx, runTx } = ctx;
  const app = routers.r1;

  app.post("/giving-pages/:id/p2p/off", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const [pg] = await query("SELECT id, title, p2p_enabled FROM giving_pages WHERE id=? AND org_id=?", [req.params.id, orgId]);
    if (!pg) return res.status(404).json({ error: "not_found", sentence: "That giving page is no longer on file." });
    if (pg.p2p_enabled !== true) return res.json({ ok: true, already: true, sentence: `${pg.title} is not peer-to-peer.` });
    const [g] = await query(
      `SELECT COUNT(DISTINCT pf.id)::int AS pages, COUNT(gf.id)::int AS gifts
         FROM peer_fundraisers pf JOIN gifts gf ON gf.org_id = pf.org_id AND gf.peer_fundraiser_id = pf.id AND gf.amount > 0
        WHERE pf.org_id = ? AND pf.giving_page_id = ?`, [orgId, pg.id]);
    if (g && g.pages > 0) return res.status(409).json({ error: "p2p_has_gifts", pages: g.pages, gifts: g.gifts,
      sentence: `${plural(g.pages, "supporter page has", "supporter pages have")} ${plural(g.gifts, "gift", "gifts")}, so peer-to-peer stays on for ${pg.title}. Turning it off would hide pages people gave through. Hide a page from its own row when you need to.` });
    const who = await staffWho(req);
    const op = newId("p2x");
    const out = await withTransaction(async client => {
      const db = WE.onClient(client, queryTx, runTx);
      const pages = await db.query("SELECT * FROM peer_fundraisers WHERE org_id=? AND giving_page_id=? AND status <> 'archived' FOR UPDATE", [orgId, pg.id]);
      const parent = { orgId, kind: "p2p_off", id: op, who };
      const sentence = `Turned off peer-to-peer for ${pg.title}${pages.length ? ` and unpublished ${plural(pages.length, "supporter page", "supporter pages")}` : ""}.`;
      await WE.begin(db, { ...parent, sentence, undo: { label: "Undo", path: `/p2p-off/${op}/undo`, body: {} } });
      await WE.record(db, parent, { kind: "p2p_turned_off", table: "giving_pages", rowId: pg.id, before: { p2p_enabled: true } });
      for (const p of pages) await WE.record(db, parent, { kind: "fundraiser_hidden", table: "peer_fundraisers", rowId: p.id, before: p });
      await db.run("UPDATE giving_pages SET p2p_enabled = FALSE, updated_at = NOW() WHERE id=? AND org_id=?", [pg.id, orgId]);
      if (pages.length) await db.run("UPDATE peer_fundraisers SET status = 'archived', updated_at = NOW() WHERE org_id=? AND id = ANY(?::text[])", [orgId, pages.map(p => p.id)]);
      return { hidden: pages.length, sentence };
    });
    if (req.audit) req.audit.summary(out.sentence.replace(/^Turned/, "turned").replace(/\.$/, ""));
    res.json({ ok: true, hidden: out.hidden, sentence: `${out.sentence} The public page no longer offers "start your own fundraiser".`,
      undo: { method: "POST", path: `/p2p-off/${op}/undo`, body: {} } });
  }));

  app.post("/p2p-off/:op/undo", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId, op = String(req.params.op || "").slice(0, 64);
    const [h] = await query("SELECT id, undone_at FROM write_effects WHERE org_id=? AND parent_kind='p2p_off' AND parent_id=? AND kind='write'", [orgId, op]);
    if (!h) return res.status(404).json({ error: "not_found", sentence: "That change is no longer on file." });
    if (h.undone_at) return res.status(409).json({ error: "already_undone", sentence: "That was already undone." });
    const who = await staffWho(req);
    const back = await withTransaction(async client => {
      const db = WE.onClient(client, queryTx, runTx);
      const r = await WE.reverse(db, orgId, { parentKind: "p2p_off", parentId: op }, who, { reason: "undone" });
      await WE.finish(db, orgId, "p2p_off", op, who, "undone");
      return r;
    });
    const pages = back.filter(x => x.kind === "fundraiser_hidden" && x.ok).length;
    res.json({ ok: true, sentence: `Peer-to-peer is on again${pages ? `, and ${plural(pages, "supporter page is", "supporter pages are")} published as before` : ""}.` });
  }));
  return {};
}

module.exports = { routers, mount };
